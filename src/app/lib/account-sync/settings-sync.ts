"use client";

import { useSyncExternalStore } from "react";
import { readStore, writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { SCOUTED_STORE } from "@/app/lib/scouted-items/store";
import { PRICE_SOURCE_STORE, VIEW_STORE } from "@/app/lib/builds/store";
import { LAYER_STORE } from "@/app/lib/raid-planner/layer-store";
import { TOOLBAR_STORE } from "@/app/lib/raid-planner/toolbar-store";
import { HOME_LAYOUT_STORE } from "@/app/lib/settings/store";
import { BACKGROUND, COMFORT, PALETTE, STYLE, WIDTH } from "@/app/lib/settings/appearance";
import { ITEM_VIEWS_STORE } from "@/app/lib/item-views/store";
import { QUEST_PROGRESS_STORE, type QuestProgressSettings } from "@/app/lib/quests/progress-store";
import { SYNCED_PREFERENCES } from "@/app/lib/sharing/settings-keys";
import type { SettingRecord } from "@/app/lib/sharing/types";
import type { AccountLibrary } from "./account-library";
import { activeLibrary, useAccountView } from "./account-session";
import {
  fitsInSetting,
  isQuestBucket,
  isQuestSettingKey,
  mergePreference,
  mergeQuestBuckets,
  mergeQuestProgress,
  progressFromSettings,
  progressIsEmpty,
  questSettings,
  sameProgress,
  type QuestBucket,
} from "./settings-merge";

/**
 * Quest progress and preferences, synced through the account's settings while signed in (§6.1).
 *
 * The browser's own stores stay the working copy: pages read and write them as before, whether
 * signed in or not. While an account's settings are synced here, every change to one of those stores
 * is sent with `AccountLibrary.setSetting`, and every change the account brings (another device) is
 * written back into the store. The first time an account is used in a browser that already holds
 * progress or changed preferences, nothing syncs until the "Move to your account" step merges them
 * (every quest ticked in either, and the newest change for each preference). A browser with nothing
 * of its own starts syncing at once. Signing out leaves the browser's copy as it is.
 */

type SyncedPreference = (typeof SYNCED_PREFERENCES)[number];

export const PREFERENCE_STORES: Record<SyncedPreference, StoreDefinition<unknown>> = {
  "settings:home-layout": HOME_LAYOUT_STORE as StoreDefinition<unknown>,
  "settings:item-views": ITEM_VIEWS_STORE as StoreDefinition<unknown>,
  "settings:style": STYLE.store as StoreDefinition<unknown>,
  "settings:palette": PALETTE.store as StoreDefinition<unknown>,
  "settings:comfort": COMFORT.store as StoreDefinition<unknown>,
  "settings:background": BACKGROUND.store as StoreDefinition<unknown>,
  "settings:width": WIDTH.store as StoreDefinition<unknown>,
  "gun-builder:price-sources": PRICE_SOURCE_STORE as StoreDefinition<unknown>,
  "gun-builder:view": VIEW_STORE as StoreDefinition<unknown>,
  "raid-planner:toolbar": TOOLBAR_STORE as StoreDefinition<unknown>,
  "raid-planner:layers": LAYER_STORE as StoreDefinition<unknown>,
  "scouted-items": SCOUTED_STORE as StoreDefinition<unknown>,
};

const PREFERENCES = Object.entries(PREFERENCE_STORES) as [SyncedPreference, StoreDefinition<unknown>][];
const PREFERENCE_BY_STORE = new Map(PREFERENCES.map(([key, store]) => [store.key, key]));
const QUEST_STORE = QUEST_PROGRESS_STORE as StoreDefinition<unknown>;

/** When each synced store last changed in this browser, by store key, so the newest change can win. */
const CHANGED_KEY = "eft-toolset:settings-changed";
/** Per account: "merged" once its settings sync here, "declined" when the person kept them apart. */
const DECISION_PREFIX = "eft-toolset:settings-sync:";

export type SettingsDecision = "merged" | "declined";

// ---- Small storage helpers; every one fails quietly ----

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable
  }
}

function changedAt(storeKey: string): number {
  const times = readJson<Record<string, number>>(CHANGED_KEY);
  const value = times?.[storeKey];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function noteChanged(storeKey: string, now = Date.now()) {
  writeJson(CHANGED_KEY, { ...(readJson<Record<string, number>>(CHANGED_KEY) ?? {}), [storeKey]: now });
}

const decisionListeners = new Set<() => void>();

export function settingsDecision(cacheKey: string): SettingsDecision | null {
  try {
    const value = window.localStorage.getItem(`${DECISION_PREFIX}${cacheKey}`);
    return value === "merged" || value === "declined" ? value : null;
  } catch {
    return null;
  }
}

export function setSettingsDecision(cacheKey: string, decision: SettingsDecision) {
  try {
    window.localStorage.setItem(`${DECISION_PREFIX}${cacheKey}`, decision);
  } catch {
    // Without storage the step is offered again next time.
  }
  for (const listener of decisionListeners) listener();
}

// ---- Writing into the browser's stores without echoing back ----

let applying = false;

function apply(definition: StoreDefinition<unknown>, value: unknown) {
  if (!definition.validate(value)) return;
  applying = true;
  try {
    writeStore(definition, value);
  } catch {
    // Storage full or unavailable: the account still has it.
  } finally {
    applying = false;
  }
}

// ---- What the browser has, and what would move ----

const EMPTY_BUCKET: QuestBucket = { c: [], o: [] };
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function accountValues(records: Iterable<Pick<SettingRecord, "id" | "value">>) {
  return new Map([...records].map((record) => [record.id, record.value] as const));
}

/** What a quest setting the account doesn't have yet stands for: an empty bucket, or no level or faction. */
function emptyValueFor(key: string): unknown {
  return /-[0-9a-f]$/.test(key) ? EMPTY_BUCKET : { level: null, faction: null };
}

function isPreferenceDefault(definition: StoreDefinition<unknown>) {
  return same(readStore(definition), definition.defaultValue());
}

export interface SettingsToMove {
  /** Whether this browser's quest progress has anything the account's lacks. */
  quests: boolean;
  /** Quests ticked in this browser, PVP and PVE together. */
  questsTicked: number;
  /** Preferences changed here more recently than the account's. */
  preferences: number;
}

/** What the move step would bring from this browser into the account's settings, or null for nothing. */
export function settingsToMove(records: readonly SettingRecord[]): SettingsToMove | null {
  const values = accountValues(records);
  const times = new Map(records.map((record) => [record.id, record.changedAt]));
  const local = readStore(QUEST_PROGRESS_STORE);
  const account = progressFromSettings(values);
  const quests = !progressIsEmpty(local) && !sameProgress(mergeQuestProgress(account, local), account);
  const preferences = PREFERENCES.filter(([key, definition]) => {
    const record = values.has(key) ? { value: values.get(key), changedAt: times.get(key) ?? 0 } : undefined;
    return mergePreference({ value: readStore(definition), changedAt: changedAt(definition.key), isDefault: isPreferenceDefault(definition) }, record) === "local";
  }).length;
  if (!quests && preferences === 0) return null;
  return { quests, questsTicked: local.regular.completed.length + local.pve.completed.length, preferences };
}

/**
 * The move step for settings: every quest ticked here or in the account, and the newest of each
 * preference, written to both. Then the account's settings sync in this browser.
 */
export function mergeSettingsIntoAccount(library: AccountLibrary, records: readonly SettingRecord[]) {
  const values = accountValues(records);
  const times = new Map(records.map((record) => [record.id, record.changedAt]));
  const merged = mergeQuestProgress(readStore(QUEST_PROGRESS_STORE), progressFromSettings(values));
  apply(QUEST_STORE, merged);
  for (const [key, value] of questSettings(merged)) {
    if (!same(values.get(key) ?? emptyValueFor(key), value) && fitsInSetting(value)) library.setSetting(key, value);
  }
  for (const [key, definition] of PREFERENCES) {
    const local = readStore(definition);
    const record = values.has(key) ? { value: values.get(key), changedAt: times.get(key) ?? 0 } : undefined;
    const winner = mergePreference({ value: local, changedAt: changedAt(definition.key), isDefault: isPreferenceDefault(definition) }, record);
    if (winner === "local" && fitsInSetting(local)) library.setSetting(key, local);
    else if (winner === "account") apply(definition, record!.value);
  }
  setSettingsDecision(library.cacheKey, "merged");
}

// ---- Keeping them in step while synced ----

function synced(library: AccountLibrary | null): library is AccountLibrary {
  return Boolean(library?.ready) && settingsDecision(library!.cacheKey) === "merged";
}

function settingValue(library: AccountLibrary, key: string): { value: unknown; changedAt: number } | undefined {
  const record = library.get("setting", key);
  return record?.kind === "setting" && !record.deleted ? { value: record.value, changedAt: record.changedAt } : undefined;
}

/** Sends what changed in one of the browser's synced stores. */
function push(library: AccountLibrary, storeKey: string) {
  if (storeKey === QUEST_STORE.key) {
    for (const [key, value] of questSettings(readStore(QUEST_PROGRESS_STORE))) {
      if (!same(settingValue(library, key)?.value ?? emptyValueFor(key), value) && fitsInSetting(value)) library.setSetting(key, value);
    }
    return;
  }
  const key = PREFERENCE_BY_STORE.get(storeKey);
  if (!key) return;
  const value = readStore(PREFERENCE_STORES[key]);
  if (!same(settingValue(library, key)?.value, value) && fitsInSetting(value)) library.setSetting(key, value);
}

function questValues(library: AccountLibrary) {
  return accountValues([...library.view().settings.values()].filter((record) => isQuestSettingKey(record.id)));
}

/**
 * Brings the account's settings into the browser's stores. `newerWins` (once, when a library opens)
 * keeps a browser change made since the account's last one and sends it instead.
 */
function pull(library: AccountLibrary, newerWins: boolean) {
  for (const [key, definition] of PREFERENCES) {
    const account = settingValue(library, key);
    if (!account || same(account.value, readStore(definition))) continue;
    if (newerWins && changedAt(definition.key) > account.changedAt) push(library, definition.key);
    else apply(definition, account.value);
  }
  const values = questValues(library);
  if (values.size === 0) return;
  const local = readStore(QUEST_PROGRESS_STORE);
  const account = progressFromSettings(values);
  if (sameProgress(local, account)) return;
  if (newerWins) {
    // Each bucket the browser changed since the account last did is kept and sent; the rest come from the account.
    const localChanged = changedAt(QUEST_STORE.key);
    const chosen = new Map<string, unknown>();
    const localSettings = questSettings(local);
    for (const [key, value] of localSettings) {
      const record = settingValue(library, key);
      chosen.set(key, record && record.changedAt >= localChanged ? record.value : value);
    }
    const next = progressFromSettings(chosen);
    apply(QUEST_STORE, keepOrder(local, next));
    push(library, QUEST_STORE.key);
    return;
  }
  apply(QUEST_STORE, keepOrder(local, account));
}

/** `next`, with the ticks the browser already had first in their order, so lists don't reshuffle. */
function keepOrder(local: QuestProgressSettings, next: QuestProgressSettings): QuestProgressSettings {
  const order = (before: string[], after: string[]) => {
    const keep = new Set(after);
    const kept = before.filter((id) => keep.has(id));
    const seen = new Set(kept);
    return [...kept, ...after.filter((id) => !seen.has(id))];
  };
  return {
    regular: { ...next.regular, completed: order(local.regular.completed, next.regular.completed), objectives: order(local.regular.objectives, next.regular.objectives) },
    pve: { ...next.pve, completed: order(local.pve.completed, next.pve.completed), objectives: order(local.pve.objectives, next.pve.objectives) },
  };
}

const resolving = new Set<string>();

/**
 * Two devices changed the same quest bucket while apart: keep every tick from both, without asking.
 * For the level and faction, this device's change stands.
 */
function settleQuestClashes(library: AccountLibrary) {
  for (const record of library.view().issues) {
    const conflict = record.conflict;
    if (record.kind !== "setting" || conflict?.type !== "fields" || !isQuestSettingKey(record.id) || resolving.has(record.key)) continue;
    const mine = (conflict.mine as { value?: unknown }).value;
    const theirs = conflict.theirs.record.kind === "setting" ? conflict.theirs.record.value : undefined;
    resolving.add(record.key);
    if (isQuestBucket(mine) && isQuestBucket(theirs)) {
      void library
        .keepTheirs(record.key)
        .then(() => library.setSetting(record.id, mergeQuestBuckets(mine, theirs)))
        .finally(() => resolving.delete(record.key));
    } else {
      library.keepMine(record.key);
      resolving.delete(record.key);
    }
  }
}

let started = false;
let opened: AccountLibrary | null = null;
let unsubscribeLibrary: (() => void) | null = null;

function follow(library: AccountLibrary | null) {
  if (library === opened && unsubscribeLibrary) return;
  unsubscribeLibrary?.();
  unsubscribeLibrary = null;
  opened = library;
  if (!library) return;
  let first = true;
  const onChange = () => {
    if (!synced(library)) return;
    settleQuestClashes(library);
    pull(library, first);
    first = false;
  };
  unsubscribeLibrary = library.subscribe(onChange);
  onChange();
}

/**
 * Starts once in the browser (the root layout's SettingsSync): times every change to a synced store,
 * sends it while synced, and follows the open account library.
 */
export function startSettingsSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("eft-toolset:storage", (event) => {
    const storeKey = (event as CustomEvent<string>).detail;
    if (applying || (storeKey !== QUEST_STORE.key && !PREFERENCE_BY_STORE.has(storeKey))) return;
    noteChanged(storeKey);
    const library = activeLibrary();
    if (synced(library)) push(library, storeKey);
  });
  decisionListeners.add(() => {
    unsubscribeLibrary?.();
    unsubscribeLibrary = null;
    follow(activeLibrary());
  });
}

/** Call whenever the account library may have changed (opened, closed, became ready). */
export function followAccountLibrary() {
  follow(activeLibrary());
}

function subscribeDecision(listener: () => void) {
  decisionListeners.add(listener);
  return () => {
    decisionListeners.delete(listener);
  };
}

/** Whether quest progress and preferences sync with a signed-in account in this browser now. */
export function useSettingsSynced(): boolean {
  const view = useAccountView();
  const decided = useSyncExternalStore(
    subscribeDecision,
    () => {
      const library = activeLibrary();
      return library ? settingsDecision(library.cacheKey) : null;
    },
    () => null
  );
  return Boolean(view?.ready) && decided === "merged";
}
