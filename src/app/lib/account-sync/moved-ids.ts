"use client";

import { useSyncExternalStore } from "react";

/**
 * Where builds and plans moved to: the "Move to your account" step gives each one a new id in the
 * account and removes the browser's copy, so an old page (`/gun-builder/<old id>`,
 * `/raid-planner/<old id>`) would find nothing. The step records old → new ids here, and those
 * pages send the visitor on to the account's copy while signed in.
 */
export const MOVED_IDS_KEY = "eft-toolset:moved-ids";
/** The most recent moves kept per kind; older ones are forgotten. */
export const MAX_MOVED_IDS = 500;

export type MovedKind = "build" | "plan";
export type MovedIds = Record<MovedKind, Record<string, string>>;

const listeners = new Set<() => void>();

function empty(): MovedIds {
  return { build: {}, plan: {} };
}

const NONE: MovedIds = empty();

function isIdMap(value: unknown): value is Record<string, string> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((id) => typeof id === "string");
}

export function readMovedIds(storage: Pick<Storage, "getItem"> | null = safeStorage()): MovedIds {
  try {
    const value = JSON.parse(storage?.getItem(MOVED_IDS_KEY) ?? "null") as Partial<MovedIds> | null;
    return value && isIdMap(value.build) && isIdMap(value.plan) ? { build: value.build, plan: value.plan } : empty();
  } catch {
    return empty();
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Adds moves to the map (newest last), keeping at most MAX_MOVED_IDS per kind. */
export function withMoves(current: MovedIds, moves: readonly { kind: MovedKind; from: string; to: string }[]): MovedIds {
  const next: MovedIds = { build: { ...current.build }, plan: { ...current.plan } };
  for (const { kind, from, to } of moves) {
    delete next[kind][from];
    next[kind][from] = to;
  }
  for (const kind of ["build", "plan"] as const) {
    const entries = Object.entries(next[kind]);
    if (entries.length > MAX_MOVED_IDS) next[kind] = Object.fromEntries(entries.slice(-MAX_MOVED_IDS));
  }
  return next;
}

export function recordMoves(moves: readonly { kind: MovedKind; from: string; to: string }[], storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()) {
  if (moves.length === 0 || !storage) return;
  try {
    storage.setItem(MOVED_IDS_KEY, JSON.stringify(withMoves(readMovedIds(storage), moves)));
  } catch {
    // Storage full or unavailable: the old page just shows "not found".
  }
  for (const listener of listeners) listener();
}

/** The account page an old browser id moved to, or null. */
export function movedPath(ids: MovedIds, kind: MovedKind, id: string): string | null {
  const to = Object.hasOwn(ids[kind], id) ? ids[kind][id] : undefined;
  if (!to) return null;
  return kind === "build" ? `/gun-builder/${encodeURIComponent(to)}` : `/raid-planner/p/${encodeURIComponent(to)}`;
}

let snapshot: { raw: string | null; ids: MovedIds } | null = null;

function current(): MovedIds {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(MOVED_IDS_KEY);
  } catch {
    raw = null;
  }
  if (!snapshot || snapshot.raw !== raw) snapshot = { raw, ids: readMovedIds() };
  return snapshot.ids;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const remote = (event: StorageEvent) => {
    if (event.key === MOVED_IDS_KEY) listener();
  };
  window.addEventListener("storage", remote);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", remote);
  };
}

/** Where this old build or plan id moved to, kept up to date as moves happen. */
export function useMovedPath(kind: MovedKind, id: string): string | null {
  const ids = useSyncExternalStore(subscribe, current, () => NONE);
  return movedPath(ids, kind, id);
}
