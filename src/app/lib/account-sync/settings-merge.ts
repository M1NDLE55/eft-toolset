import { GAME_MODES, type GameMode } from "@/components/game-mode/mode";
import type { QuestProgress } from "@/app/lib/quests/types";
import { isFaction } from "@/app/lib/quests/types";
import type { QuestProgressSettings } from "@/app/lib/quests/progress-store";
import { USER_LIMITS } from "@/app/lib/durable/limits";

/**
 * How quest progress and preferences map onto the account's synced settings (§6.1), and how a
 * browser's copy merges with the account's. Pure, so it can be tested on its own.
 *
 * Quest progress is far too big for one setting (each is at most USER_LIMITS.settingBytes), so each
 * game mode's ticks are spread over QUEST_BUCKETS settings by the last character of the id (tarkov.dev
 * ids end in a counter, so they spread evenly), `quest-progress:<mode>-<bucket>`, holding
 * `{ c: completed quest ids, o: done objective ids }`, sorted. The level and faction live in
 * `quest-progress:<mode>`. Two devices that change the same bucket while apart clash on the server;
 * the browser settles that by keeping every tick from both (settings-sync.ts).
 */
export const QUEST_BUCKETS = 16;
const MODES: readonly GameMode[] = GAME_MODES;

export interface QuestBucket {
  c: string[];
  o: string[];
}

export interface QuestMeta {
  level: number | null;
  faction: QuestProgress["faction"];
}

function eachMode(progress: (mode: GameMode) => QuestProgress): QuestProgressSettings {
  return Object.fromEntries(MODES.map((mode) => [mode, progress(mode)])) as QuestProgressSettings;
}

export function questBucketOf(id: string): number {
  const last = id.charAt(id.length - 1).toLowerCase();
  const hex = Number.parseInt(last, 16);
  return Number.isNaN(hex) ? last.charCodeAt(0) % QUEST_BUCKETS : hex;
}

export const questBucketKey = (mode: GameMode, bucket: number) => `quest-progress:${mode}-${bucket.toString(16)}`;
export const questMetaKey = (mode: GameMode) => `quest-progress:${mode}`;

export function isQuestSettingKey(key: string) {
  return key.startsWith("quest-progress:");
}

/** Encode only the mode being edited, including its empty buckets. */
export function questSettingsForMode(mode: GameMode, progress: QuestProgress, settings = new Map<string, QuestBucket | QuestMeta>()) {
  const buckets = Array.from({ length: QUEST_BUCKETS }, (): QuestBucket => ({ c: [], o: [] }));
  for (const id of progress.completed) buckets[questBucketOf(id)].c.push(id);
  for (const id of progress.objectives) buckets[questBucketOf(id)].o.push(id);
  buckets.forEach((bucket, index) => settings.set(questBucketKey(mode, index), { c: bucket.c.sort(), o: bucket.o.sort() }));
  settings.set(questMetaKey(mode), { level: progress.level, faction: progress.faction });
  return settings;
}

export function questSettings(progress: QuestProgressSettings) {
  const settings = new Map<string, QuestBucket | QuestMeta>();
  for (const mode of MODES) questSettingsForMode(mode, progress[mode], settings);
  return settings;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.every((id) => typeof id === "string" && ID.test(id));

export function isQuestBucket(value: unknown): value is QuestBucket {
  return Boolean(value) && typeof value === "object" && isIds((value as QuestBucket).c) && isIds((value as QuestBucket).o);
}

export function isQuestMeta(value: unknown): value is QuestMeta {
  if (!value || typeof value !== "object") return false;
  const { level, faction } = value as QuestMeta;
  return (level === null || (Number.isInteger(level) && level >= 1 && level <= 100)) && (faction === null || isFaction(faction));
}

/**
 * Progress from the account's quest settings. Settings the account doesn't have count as empty; a
 * value that doesn't look right is left out.
 */
export function progressFromSettings(values: ReadonlyMap<string, unknown>): QuestProgressSettings {
  return eachMode((mode) => progressForMode(mode, values));
}

export function progressForMode(mode: GameMode, values: ReadonlyMap<string, unknown>): QuestProgress {
  const completed: string[] = [];
  const objectives: string[] = [];
  for (let bucket = 0; bucket < QUEST_BUCKETS; bucket += 1) {
    const value = values.get(questBucketKey(mode, bucket));
    if (!isQuestBucket(value)) continue;
    completed.push(...value.c);
    objectives.push(...value.o);
  }
  const meta = values.get(questMetaKey(mode));
  return {
    completed: [...new Set(completed)],
    objectives: [...new Set(objectives)],
    level: isQuestMeta(meta) ? meta.level : null,
    faction: isQuestMeta(meta) ? meta.faction : null,
  };
}

/** Progress with each list in one order, so two copies compare equal when they hold the same ticks. */
export function normalizeProgress(progress: QuestProgressSettings): QuestProgressSettings {
  const one = (entry: QuestProgress): QuestProgress => ({ ...entry, completed: [...entry.completed].sort(), objectives: [...entry.objectives].sort() });
  return eachMode((mode) => one(progress[mode]));
}

export function sameProgress(a: QuestProgressSettings, b: QuestProgressSettings) {
  return JSON.stringify(normalizeProgress(a)) === JSON.stringify(normalizeProgress(b));
}

/**
 * Two copies of quest progress as one: every quest and objective ticked in either (keeping `a`'s
 * order first), the higher level, and `a`'s faction unless it has none.
 */
export function mergeQuestProgress(a: QuestProgressSettings, b: QuestProgressSettings): QuestProgressSettings {
  const one = (left: QuestProgress, right: QuestProgress): QuestProgress => ({
    completed: [...new Set([...left.completed, ...right.completed])],
    objectives: [...new Set([...left.objectives, ...right.objectives])],
    level: left.level === null ? right.level : right.level === null ? left.level : Math.max(left.level, right.level),
    faction: left.faction ?? right.faction,
  });
  return eachMode((mode) => one(a[mode], b[mode]));
}

export function mergeQuestBuckets(a: QuestBucket, b: QuestBucket): QuestBucket {
  return { c: [...new Set([...a.c, ...b.c])].sort(), o: [...new Set([...a.o, ...b.o])].sort() };
}

export function progressIsEmpty(progress: QuestProgressSettings) {
  return MODES.every((mode) => {
    const entry = progress[mode];
    return entry.completed.length === 0 && entry.objectives.length === 0 && entry.level === null && entry.faction === null;
  });
}

export interface TimedValue {
  value: unknown;
  /** Unix ms of the change; 0 when unknown (a browser value from before changes were timed). */
  changedAt: number;
}

/**
 * A preference's value after a merge: the newest change wins. A browser value that was never
 * changed from the default, or whose time isn't known, gives way to the account's.
 */
export function mergePreference(local: TimedValue & { isDefault: boolean }, account: TimedValue | undefined): "local" | "account" | "same" {
  if (account && JSON.stringify(account.value) === JSON.stringify(local.value)) return "same";
  if (!account) return local.isDefault ? "same" : "local";
  if (local.isDefault) return "account";
  return local.changedAt > account.changedAt ? "local" : "account";
}

/** Whether a value fits in one synced setting. Bigger ones stay in this browser rather than fail to sync. */
export function fitsInSetting(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value ?? null)).byteLength <= USER_LIMITS.settingBytes;
}
