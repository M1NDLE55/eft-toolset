import { beforeEach, describe, expect, it } from "vitest";
import {
  FIRST_SESSION_MS,
  NUDGE_STORAGE_KEY,
  countShown,
  dismissNudge,
  inFirstSession,
  loadNudgeState,
  type NudgeStorage,
} from "@/app/lib/nudges/store";
import { NudgeSlot, PLAN_SHARE_FULL_SHOWS, ShownOncePerView, nudgeLook, type NudgeInputs } from "@/app/lib/nudges/rules";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { safeReturnPath } from "@/app/lib/sharing/return-path";
import { NUDGE_PLACEMENTS } from "@/app/lib/usage/catalog";

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => void entries.delete(key),
    setItem: (key, value) => void entries.set(key, String(value)),
  };
}

const throwing: Storage = {
  length: 0,
  clear: () => undefined,
  getItem: () => {
    throw new Error("SecurityError");
  },
  key: () => null,
  removeItem: () => undefined,
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

let storage: NudgeStorage;
const NOW = Date.parse("2026-12-02T12:00:00Z");

beforeEach(() => {
  storage = { local: memoryStorage(), session: memoryStorage() };
});

describe("the nudge store", () => {
  it("is made on first use, under one key, and remembers the first visit", () => {
    const state = loadNudgeState({ returning: false, now: NOW }, storage)!;
    expect(state).toMatchObject({ firstSeen: NOW, shown: {}, dismissed: {} });
    expect(JSON.parse(storage.local!.getItem(NUDGE_STORAGE_KEY)!)).toEqual(state);
    // Read back as it was, not made again.
    expect(loadNudgeState({ returning: true, now: NOW + 1 }, storage)).toEqual(state);
  });

  it("treats a visitor who already had data saved as returning, not new", () => {
    const state = loadNudgeState({ returning: true, now: NOW }, storage)!;
    expect(state.firstSeen).toBe(0);
    expect(inFirstSession(state, NOW, storage)).toBe(false);
  });

  it("counts the first visit's session as first: for a while, and in the same tab after that", () => {
    const state = loadNudgeState({ returning: false, now: NOW }, storage)!;
    expect(inFirstSession(state, NOW + 1_000, storage)).toBe(true);
    expect(inFirstSession(state, NOW + FIRST_SESSION_MS + 1, storage)).toBe(true);
    // A new tab session after that is a later visit.
    const later = { local: storage.local, session: memoryStorage() };
    expect(inFirstSession(state, NOW + FIRST_SESSION_MS + 1, later)).toBe(false);
  });

  it("counts shows and remembers dismissals per placement", () => {
    loadNudgeState({ returning: true }, storage);
    expect(countShown("plan-share", storage)).toBe(1);
    expect(countShown("plan-share", storage)).toBe(2);
    expect(countShown("builds-list", storage)).toBe(1);
    dismissNudge("quests", NOW, storage);
    expect(loadNudgeState({ returning: true }, storage)).toMatchObject({ shown: { "plan-share": 2, "builds-list": 1 }, dismissed: { quests: NOW } });
  });

  it("fails quietly when storage throws or holds something else", () => {
    const broken = { local: throwing, session: throwing };
    expect(loadNudgeState({ returning: false }, broken)).toBeNull();
    expect(countShown("plan-share", broken)).toBeNull();
    expect(() => dismissNudge("quests", NOW, broken)).not.toThrow();
    expect(loadNudgeState({ returning: false }, { local: null, session: null })).toBeNull();

    storage.local!.setItem(NUDGE_STORAGE_KEY, "{not json");
    expect(loadNudgeState({ returning: true, now: NOW }, storage)).toMatchObject({ firstSeen: 0, shown: {} });
    storage.local!.setItem(NUDGE_STORAGE_KEY, JSON.stringify({ firstSeen: 1, firstSession: "", shown: { x: "lots" }, dismissed: {} }));
    expect(loadNudgeState({ returning: true, now: NOW }, storage)!.shown).toEqual({});
  });
});

describe("nudge rules", () => {
  const state = { firstSeen: 0, firstSession: "", shown: {}, dismissed: {} };
  const base: NudgeInputs = { placement: "builds-list", kind: "line", signedIn: false, accountsConfigured: true, state, firstSession: false };

  it("shows only to signed-out visitors on a server with accounts", () => {
    expect(nudgeLook(base)).toBe("full");
    expect(nudgeLook({ ...base, signedIn: true })).toBe("hidden");
    expect(nudgeLook({ ...base, accountsConfigured: false })).toBe("hidden");
    // Not known yet: no nudge on a guess.
    expect(nudgeLook({ ...base, accountsConfigured: null })).toBe("hidden");
  });

  it("never shows in the first session, or once hidden", () => {
    expect(nudgeLook({ ...base, firstSession: true })).toBe("hidden");
    expect(nudgeLook({ ...base, placement: "quests", state: { ...state, dismissed: { quests: NOW } } })).toBe("hidden");
  });

  it("shrinks the plan Share box to a line after a few showings", () => {
    const box: NudgeInputs = { ...base, placement: "plan-share", kind: "box" };
    expect(nudgeLook({ ...box, state: { ...state, shown: { "plan-share": PLAN_SHARE_FULL_SHOWS - 1 } } })).toBe("full");
    expect(nudgeLook({ ...box, state: { ...state, shown: { "plan-share": PLAN_SHARE_FULL_SHOWS } } })).toBe("compact");
  });

  it("without storage, shows only what is ordinary page text", () => {
    expect(nudgeLook({ ...base, state: null })).toBe("full");
    expect(nudgeLook({ ...base, placement: "plan-share", kind: "box", state: null })).toBe("compact");
  });

  it("always offers a gate's sign-in to signed-out visitors", () => {
    const gate: NudgeInputs = { ...base, placement: "group-share", kind: "gate", accountsConfigured: null, firstSession: true, state: null };
    expect(nudgeLook(gate)).toBe("full");
    expect(nudgeLook({ ...gate, signedIn: true })).toBe("hidden");
  });

  it("lets one nudge per page hold the slot, and the next take it when the first goes", () => {
    const slot = new NudgeSlot();
    const releaseFirst = slot.claim("builds-list");
    const releaseSecond = slot.claim("quests");
    expect(slot.holder()).toBe("builds-list");
    releaseFirst();
    expect(slot.holder()).toBe("quests");
    releaseSecond();
    expect(slot.holder()).toBeNull();
  });

  it("records a placement shown once per page view", () => {
    const once = new ShownOncePerView();
    expect(once.first("view-1", "plan-share")).toBe(true);
    // The dialog opened again on the same page.
    expect(once.first("view-1", "plan-share")).toBe(false);
    expect(once.first("view-1", "builds-list")).toBe(true);
    expect(once.first("view-2", "plan-share")).toBe(true);
  });
});

describe("nudge sign-in links", () => {
  it("return to the same page, with the placement, and pass the server's return check", () => {
    for (const placement of NUDGE_PLACEMENTS) {
      const href = signInHref(placement, "/raid-planner/abc?x=1&account=signed-in");
      const params = new URL(href, "https://example.test").searchParams;
      expect(params.get("placement")).toBe(placement);
      expect(params.get("return")).toBe("/raid-planner/abc?x=1");
      expect(safeReturnPath(params.get("return"))).toBe("/raid-planner/abc?x=1");
    }
    for (const page of ["/gun-builder", "/item-groups", "/quests", "/data", "/settings"]) {
      expect(safeReturnPath(new URL(signInHref("builds-list", page), "https://example.test").searchParams.get("return"))).toBe(page);
    }
  });
});
