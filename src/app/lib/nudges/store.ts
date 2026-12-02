import type { NudgePlacement } from "@/app/lib/usage/catalog";

/**
 * What the sign-in nudges remember in this browser, under one localStorage key: how many page views
 * each nudge has been shown on, which ones the visitor hid, and when the visitor first came, so no
 * nudge shows in their first session. Every read and write fails quietly: without storage the state
 * is simply unknown (`null`), and only the nudges that are ordinary page text show.
 */
export const NUDGE_STORAGE_KEY = "eft-toolset:nudges";
const SESSION_KEY = "eft-toolset:nudges-session";
/** A first visit counts as one session for this long, across tabs, unless the visitor already had data saved. */
export const FIRST_SESSION_MS = 30 * 60_000;

export interface NudgeState {
  /** Unix ms of the first visit with this state; 0 for a visitor who already had data saved when it was made. */
  firstSeen: number;
  /** The tab session that made the state, so that session stays "first" even past FIRST_SESSION_MS. */
  firstSession: string;
  shown: Partial<Record<NudgePlacement, number>>;
  dismissed: Partial<Record<NudgePlacement, number>>;
}

export interface NudgeStorage {
  local: Pick<Storage, "getItem" | "setItem"> | null;
  session: Pick<Storage, "getItem" | "setItem"> | null;
}

function browserStorage(): NudgeStorage {
  const pick = (name: "localStorage" | "sessionStorage") => {
    try {
      return typeof window === "undefined" ? null : window[name];
    } catch {
      return null;
    }
  };
  return { local: pick("localStorage"), session: pick("sessionStorage") };
}

function isCountMap(value: unknown): value is Partial<Record<NudgePlacement, number>> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((entry) => Number.isFinite(entry));
}

function parse(raw: string | null): NudgeState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<NudgeState>;
    if (typeof value.firstSeen !== "number" || typeof value.firstSession !== "string" || !isCountMap(value.shown) || !isCountMap(value.dismissed)) return null;
    return { firstSeen: value.firstSeen, firstSession: value.firstSession, shown: value.shown, dismissed: value.dismissed };
  } catch {
    return null;
  }
}

function sessionId(storage: NudgeStorage): string | null {
  try {
    let id = storage.session?.getItem(SESSION_KEY) ?? null;
    if (!id && storage.session) {
      id = Math.random().toString(36).slice(2, 12);
      storage.session.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function write(state: NudgeState, storage: NudgeStorage) {
  try {
    storage.local?.setItem(NUDGE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * The state, made on first use. `returning` says the visitor already has something saved here (from
 * before nudges existed), so they aren't treated as new. Null when storage can't be read or written.
 */
export function loadNudgeState(options: { returning: boolean; now?: number }, storage: NudgeStorage = browserStorage()): NudgeState | null {
  let raw: string | null;
  try {
    if (!storage.local) return null;
    raw = storage.local.getItem(NUDGE_STORAGE_KEY);
  } catch {
    return null;
  }
  const existing = parse(raw);
  if (existing) return existing;
  const session = sessionId(storage);
  const state: NudgeState = { firstSeen: options.returning ? 0 : (options.now ?? Date.now()), firstSession: session ?? "", shown: {}, dismissed: {} };
  return write(state, storage) ? state : null;
}

/** Whether this is the visitor's first session: within FIRST_SESSION_MS of their first visit, or the same tab session. */
export function inFirstSession(state: NudgeState, now = Date.now(), storage: NudgeStorage = browserStorage()): boolean {
  if (state.firstSeen === 0) return false;
  if (now - state.firstSeen < FIRST_SESSION_MS) return true;
  return state.firstSession !== "" && sessionId(storage) === state.firstSession;
}

/** Counts one more page view showing this nudge; returns the new count, or null when it couldn't be saved. */
export function countShown(placement: NudgePlacement, storage: NudgeStorage = browserStorage()): number | null {
  const state = loadNudgeState({ returning: true }, storage);
  if (!state) return null;
  const count = (state.shown[placement] ?? 0) + 1;
  return write({ ...state, shown: { ...state.shown, [placement]: count } }, storage) ? count : null;
}

/** Hides this nudge for good in this browser. */
export function dismissNudge(placement: NudgePlacement, now = Date.now(), storage: NudgeStorage = browserStorage()) {
  const state = loadNudgeState({ returning: true }, storage);
  if (state) write({ ...state, dismissed: { ...state.dismissed, [placement]: now } }, storage);
}
