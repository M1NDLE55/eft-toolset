import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUEST_BUCKETS,
  fitsInSetting,
  mergePreference,
  mergeQuestBuckets,
  mergeQuestProgress,
  progressFromSettings,
  questBucketKey,
  questBucketOf,
  questMetaKey,
  questSettings,
  sameProgress,
} from "@/app/lib/account-sync/settings-merge";
import { QUEST_PROGRESS_STORE, type QuestProgressSettings } from "@/app/lib/quests/progress-store";
import { GAME_MODES } from "@/components/game-mode/mode";
import { HOME_LAYOUT_STORE } from "@/app/lib/settings/store";
import { readStore, writeStore } from "@/app/lib/storage/versioned-store";
import { isSettingKey } from "@/app/lib/sharing/settings-keys";
import type { SettingRecord } from "@/app/lib/sharing/types";

/** A stand-in for AccountLibrary's settings: setSetting applies at once, as its optimistic cache does. */
class FakeLibrary {
  ready = true;
  readonly cacheKey = "cache-1";
  settings = new Map<string, SettingRecord>();
  issues: unknown[] = [];
  sent: { key: string; value: unknown }[] = [];
  private listeners = new Set<() => void>();
  setSetting(key: string, value: unknown) {
    this.sent.push({ key, value });
    this.put(key, value, Date.now());
  }
  put(key: string, value: unknown, changedAt: number) {
    const version = (this.settings.get(key)?.version ?? 0) + 1;
    this.settings.set(key, { kind: "setting", id: key, version, value, changedAt, updatedAt: changedAt });
    for (const listener of this.listeners) listener();
  }
  get(_kind: string, id: string) {
    return this.settings.get(id) ?? null;
  }
  view() {
    return { settings: this.settings, issues: this.issues };
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  keepTheirs = vi.fn(async () => undefined);
  keepMine = vi.fn();
}

let library: FakeLibrary | null = null;
vi.mock("@/app/lib/account-sync/account-session", () => ({
  activeLibrary: () => library,
  useAccountView: () => null,
}));

const sync = await import("@/app/lib/account-sync/settings-sync");

const Q1 = "5936d90786f7742b1420ba5b";
const Q2 = "5ac23c6186f7741247042bad";
const Q3 = "59674cd986f7744ab26e32f2";
const O1 = "5967530a86f77462ba22226b";

function progress(regular: Partial<QuestProgressSettings["regular"]> = {}, pve: Partial<QuestProgressSettings["pve"]> = {}): QuestProgressSettings {
  const empty = { completed: [], objectives: [], level: null, faction: null };
  return { regular: { ...empty, ...regular }, pve: { ...empty, ...pve }, "pvp-season": { ...empty } };
}

function records(values: Map<string, unknown>, changedAt = 1): SettingRecord[] {
  return [...values].map(([id, value]) => ({ kind: "setting", id, version: 1, value, changedAt, updatedAt: changedAt }));
}

describe("quest progress as account settings", () => {
  it("spreads ticks over buckets the server accepts, each small enough to sync", () => {
    const settings = questSettings(progress({ completed: [Q1, Q2], objectives: [O1], level: 30, faction: "USEC" }));
    expect(settings.size).toBe(GAME_MODES.length * (QUEST_BUCKETS + 1));
    for (const [key, value] of settings) {
      expect(isSettingKey(key)).toBe(true);
      expect(fitsInSetting(value)).toBe(true);
    }
    // Q1 and O1 both end in "b", so they share a bucket.
    expect(settings.get(questBucketKey("regular", questBucketOf(Q1)))).toEqual({ c: [Q1], o: [O1] });
    expect(settings.get(questMetaKey("regular"))).toEqual({ level: 30, faction: "USEC" });
    expect(settings.get(questMetaKey("pve"))).toEqual({ level: null, faction: null });
  });

  it("round-trips through the account's settings", () => {
    const original = progress({ completed: [Q1, Q2, Q3], objectives: [O1], level: 12, faction: "BEAR" }, { completed: [Q2] });
    expect(sameProgress(progressFromSettings(questSettings(original)), original)).toBe(true);
  });

  it("keeps even a heavy player's progress within each setting", () => {
    const hex = (index: number) => index.toString(16).padStart(24, "0");
    const heavy = progress({ completed: Array.from({ length: 2_000 }, (_, index) => hex(index)), objectives: Array.from({ length: 4_000 }, (_, index) => hex(100_000 + index)) });
    for (const value of questSettings(heavy).values()) expect(fitsInSetting(value)).toBe(true);
  });

  it("merges by keeping every tick from both, the higher level, and this browser's faction", () => {
    const local = progress({ completed: [Q1], objectives: [O1], level: 10, faction: "USEC" });
    const account = progress({ completed: [Q2], level: 20, faction: "BEAR" }, { completed: [Q3] });
    expect(mergeQuestProgress(local, account)).toEqual(progress({ completed: [Q1, Q2], objectives: [O1], level: 20, faction: "USEC" }, { completed: [Q3] }));
    expect(mergeQuestBuckets({ c: [Q2], o: [] }, { c: [Q1, Q2], o: [O1] })).toEqual({ c: [Q1, Q2].sort(), o: [O1] });
  });

  it("lets the newest preference win, and a default or untimed browser value give way", () => {
    expect(mergePreference({ value: "maps", changedAt: 50, isDefault: false }, { value: "search", changedAt: 10 })).toBe("local");
    expect(mergePreference({ value: "maps", changedAt: 5, isDefault: false }, { value: "search", changedAt: 10 })).toBe("account");
    expect(mergePreference({ value: "maps", changedAt: 0, isDefault: false }, { value: "search", changedAt: 10 })).toBe("account");
    expect(mergePreference({ value: "bento", changedAt: 99, isDefault: true }, { value: "search", changedAt: 10 })).toBe("account");
    expect(mergePreference({ value: "maps", changedAt: 1, isDefault: false }, undefined)).toBe("local");
    expect(mergePreference({ value: "bento", changedAt: 1, isDefault: true }, undefined)).toBe("same");
    expect(mergePreference({ value: "maps", changedAt: 1, isDefault: false }, { value: "maps", changedAt: 1 })).toBe("same");
  });
});

describe("the first sign-in's merge", () => {
  beforeEach(() => {
    localStorage.clear();
    library = new FakeLibrary();
  });

  it("has nothing to move for an empty browser", () => {
    expect(sync.settingsToMove([])).toBeNull();
    const account = new Map<string, unknown>(questSettings(progress({ completed: [Q1] })));
    expect(sync.settingsToMove(records(account))).toBeNull();
  });

  it("offers this browser's ticks and changed preferences", () => {
    writeStore(QUEST_PROGRESS_STORE, progress({ completed: [Q1, Q2] }));
    writeStore(HOME_LAYOUT_STORE, "maps");
    expect(sync.settingsToMove([])).toEqual({ quests: true, questsTicked: 2, preferences: 1 });
    // Already all in the account: nothing to move for quests.
    const account = new Map<string, unknown>(questSettings(progress({ completed: [Q1, Q2, Q3] })));
    expect(sync.settingsToMove(records(account))?.quests).toBe(false);
  });

  it("writes the union to both sides, sends only what changed, and starts syncing", () => {
    writeStore(QUEST_PROGRESS_STORE, progress({ completed: [Q1], level: 5 }));
    writeStore(HOME_LAYOUT_STORE, "maps");
    const account = new Map<string, unknown>(questSettings(progress({ completed: [Q2] }, { completed: [Q3] })));
    account.set("settings:home-layout", "search");
    sync.mergeSettingsIntoAccount(library as never, records(account, 1));

    expect(sameProgress(readStore(QUEST_PROGRESS_STORE), progress({ completed: [Q1, Q2], level: 5 }, { completed: [Q3] }))).toBe(true);
    const sentKeys = library!.sent.map((entry) => entry.key).sort();
    expect(sentKeys).toContain(questBucketKey("regular", questBucketOf(Q1)));
    expect(sentKeys).toContain(questMetaKey("regular"));
    expect(sentKeys).not.toContain(questBucketKey("pve", questBucketOf(Q3)));
    // The browser's layout was never timed, so the account's newer one wins.
    expect(readStore(HOME_LAYOUT_STORE)).toBe("search");
    expect(sentKeys).not.toContain("settings:home-layout");
    expect(sync.settingsDecision("cache-1")).toBe("merged");
  });
});

describe("syncing while signed in", () => {
  beforeEach(() => {
    localStorage.clear();
    library = new FakeLibrary();
    sync.startSettingsSync();
  });

  it("sends a tick, brings in another device's, and doesn't echo", () => {
    sync.setSettingsDecision("cache-1", "merged");
    sync.followAccountLibrary();
    writeStore(QUEST_PROGRESS_STORE, progress({ completed: [Q1] }));
    expect(library!.sent).toEqual([{ key: questBucketKey("regular", questBucketOf(Q1)), value: { c: [Q1], o: [] } }]);

    library!.sent = [];
    const key = questBucketKey("regular", questBucketOf(Q2));
    library!.put(key, { c: [Q2], o: [] }, Date.now() + 1_000);
    expect(readStore(QUEST_PROGRESS_STORE).regular.completed.sort()).toEqual([Q1, Q2].sort());
    expect(library!.sent).toEqual([]);

    library!.put("settings:home-layout", "market", Date.now() + 1_000);
    expect(readStore(HOME_LAYOUT_STORE)).toBe("market");
    expect(library!.sent).toEqual([]);
  });

  it("does nothing for an account whose settings were kept apart", () => {
    sync.setSettingsDecision("cache-1", "declined");
    sync.followAccountLibrary();
    writeStore(QUEST_PROGRESS_STORE, progress({ completed: [Q1] }));
    library!.put(questBucketKey("regular", questBucketOf(Q2)), { c: [Q2], o: [] }, Date.now());
    expect(library!.sent).toEqual([]);
    expect(readStore(QUEST_PROGRESS_STORE).regular.completed).toEqual([Q1]);
  });

  it("settles two devices' clash on a bucket by keeping both sets of ticks", async () => {
    const key = questBucketKey("regular", 0);
    library!.issues = [
      {
        key: `setting:${key}`,
        kind: "setting",
        id: key,
        conflict: { type: "fields", fields: [key], mine: { value: { c: ["aaaaaaaaaaaaaaaaaaaaaaa0"], o: [] }, changedAt: 2 }, theirs: { version: 3, record: { kind: "setting", id: key, version: 3, value: { c: ["bbbbbbbbbbbbbbbbbbbbbbb0"], o: [] }, changedAt: 1, updatedAt: 1 } } },
      },
    ];
    sync.setSettingsDecision("cache-1", "merged");
    await vi.waitFor(() => expect(library!.sent.find((entry) => entry.key === key)).toBeDefined());
    expect(library!.keepTheirs).toHaveBeenCalledWith(`setting:${key}`);
    expect(library!.sent.find((entry) => entry.key === key)?.value).toEqual({ c: ["aaaaaaaaaaaaaaaaaaaaaaa0", "bbbbbbbbbbbbbbbbbbbbbbb0"], o: [] });
  });
});
