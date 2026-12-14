// @vitest-environment node
import { describe, expect, it } from "vitest";
import { KNIGHT_ACTION_TTL_MS, KNIGHT_MESSAGE_RETENTION_MS, localDayStart, UserStore, USER_MIGRATIONS, type KnightActionRow } from "@/app/lib/durable/user-store";
import type { KnightDisplayMessage, KnightPublicCard, KnightVisual } from "@/app/lib/knight/api-types";
import { MAX_VISUALS_BYTES, sanitizeVisuals } from "@/app/lib/knight/visuals";
import { migrate } from "@/app/lib/durable/sql";
import { sqlite, testClock } from "./helpers/sqlite";

// 2027-01-15 12:00 UTC
const NOON = Date.UTC(2027, 0, 15, 12, 0, 0);
const LIMITS = { perMin: 3, daily: 5 };

function setup(start = NOON) {
  const clock = testClock(start);
  const db = sqlite();
  const user = new UserStore(db.sql, db.transaction, clock.now);
  user.migrate();
  user.ensureProfile("user_1", () => 0.5);
  return { user, clock, db };
}

function message(id: string, createdAt: number, extra: Partial<KnightDisplayMessage> = {}): KnightDisplayMessage {
  return { id, role: id.startsWith("u") ? "user" : "assistant", content: `text ${id}`, createdAt, ...extra };
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

function card(actionId: string, overrides: Partial<KnightPublicCard> = {}): KnightPublicCard {
  return { actionId, toolName: "delete_from_library", title: "Delete saved build", summary: "Deletes it.", impact: "Gone.", severity: "danger", status: "pending", ...overrides };
}

function action(overrides: Partial<KnightActionRow> = {}): KnightActionRow {
  return {
    actionId: "act_1",
    toolName: "delete_from_library",
    args: { type: "build", id: "b1" },
    card: { title: "Delete saved build", summary: "Deletes it.", impact: "Gone for good.", severity: "danger" },
    status: "pending",
    owner: "user_1",
    createdAt: NOON,
    ...overrides,
  };
}

describe("migration 3", () => {
  it("adds the Knight tables to an existing version 2 database", () => {
    const db = sqlite();
    const transaction = db.transaction;
    expect(migrate(db.sql, USER_MIGRATIONS.filter((migration) => migration.version <= 2), transaction)).toBe(2);
    db.sql.exec("INSERT INTO budgets (key, tokens, updated_at) VALUES ('mcp', 5, 1)");
    expect(migrate(db.sql, USER_MIGRATIONS.filter((migration) => migration.version <= 3), transaction)).toBe(3);
    const tables = db.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((row) => row.name);
    expect(tables).toEqual(expect.arrayContaining(["knight_usage", "knight_thread", "knight_actions"]));
    // Earlier data is untouched.
    expect(db.sql.exec("SELECT tokens FROM budgets WHERE key = 'mcp'").toArray()).toEqual([{ tokens: 5 }]);
    const columns = (table: string) => db.sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray().map((row) => row.name);
    expect(columns("knight_thread")).toEqual(["id", "messages", "display", "links", "flags", "lock_until", "updated_at"]);
    expect(columns("knight_actions")).toEqual(["action_id", "tool_name", "args", "card", "status", "owner", "created_at"]);
  });
});

describe("migration 4", () => {
  it("moves the thread's display log into knight_messages, losing nothing, and empties the old column", () => {
    const db = sqlite();
    expect(migrate(db.sql, USER_MIGRATIONS.filter((migration) => migration.version <= 3), db.transaction)).toBe(3);
    const display = [
      { id: "u1", role: "user", content: "price a salewa", createdAt: NOON - 2 * DAY },
      { id: "a1", role: "assistant", content: "About 20k.", createdAt: NOON - 2 * DAY + 1000, toolsUsed: ["get_item"], cards: [card("act_9")] },
      { id: "s1", role: "system", content: "Done.", createdAt: NOON - DAY },
      // No createdAt: takes the thread's time.
      { id: "u2", role: "user", content: "and now?" },
      // Not a message: skipped.
      { id: 7, role: "user", content: "bad id" },
      { id: "x1", role: "tool", content: "bad role" },
      "junk",
    ];
    db.sql.exec(
      "INSERT INTO knight_thread (id, messages, display, links, flags, lock_until, updated_at) VALUES (1, '[]', ?, '{}', '{}', NULL, ?)",
      JSON.stringify(display),
      NOON - HOUR
    );
    expect(migrate(db.sql, USER_MIGRATIONS, db.transaction)).toBe(6);
    const user = new UserStore(db.sql, db.transaction, testClock(NOON).now);
    expect(user.migrate()).toBe(6);
    const page = user.knightMessagesSince(0);
    expect(page.hasEarlier).toBe(false);
    expect(page.messages).toEqual([
      { id: "u1", role: "user", content: "price a salewa", createdAt: NOON - 2 * DAY },
      { id: "a1", role: "assistant", content: "About 20k.", createdAt: NOON - 2 * DAY + 1000, toolsUsed: ["get_item"], cards: [card("act_9")] },
      { id: "s1", role: "system", content: "Done.", createdAt: NOON - DAY },
      { id: "u2", role: "user", content: "and now?", createdAt: NOON - HOUR },
    ]);
    expect(db.sql.exec("SELECT display FROM knight_thread").toArray()).toEqual([{ display: "[]" }]);
    const indexes = db.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'knight_messages'").toArray().map((row) => row.name);
    expect(indexes).toContain("idx_knight_messages_created");
  });

  it("migrates a database without a thread, or with a broken display column", () => {
    const db = sqlite();
    migrate(db.sql, USER_MIGRATIONS.filter((migration) => migration.version <= 3), db.transaction);
    db.sql.exec("INSERT INTO knight_thread (id, messages, display, links, flags, lock_until, updated_at) VALUES (1, '[]', 'not json', '{}', '{}', NULL, 1)");
    expect(migrate(db.sql, USER_MIGRATIONS, db.transaction)).toBe(6);
    expect(db.sql.exec("SELECT COUNT(*) AS n FROM knight_messages").toArray()).toEqual([{ n: 0 }]);
    const fresh = sqlite();
    expect(migrate(fresh.sql, USER_MIGRATIONS, fresh.transaction)).toBe(6);
  });
});

describe("migration 5", () => {
  it("adds a visuals column to knight_messages, keeping the rows already there", () => {
    const db = sqlite();
    expect(migrate(db.sql, USER_MIGRATIONS.filter((migration) => migration.version <= 4), db.transaction)).toBe(4);
    db.sql.exec("INSERT INTO knight_messages (id, role, content, cards, tools_used, created_at) VALUES ('a1', 'assistant', 'Old reply.', NULL, '[\"get_item\"]', ?)", NOON);
    expect(migrate(db.sql, USER_MIGRATIONS, db.transaction)).toBe(6);
    const columns = db.sql.exec<{ name: string }>("PRAGMA table_info(knight_messages)").toArray().map((row) => row.name);
    expect(columns).toEqual(["id", "role", "content", "cards", "tools_used", "created_at", "visuals", "feedback"]);
    expect(db.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knight_traces'").toArray()).toHaveLength(1);
    const user = new UserStore(db.sql, db.transaction, testClock(NOON).now);
    expect(user.knightMessagesSince(0).messages).toEqual([{ id: "a1", role: "assistant", content: "Old reply.", createdAt: NOON, toolsUsed: ["get_item"] }]);
  });
});

const ITEM_VISUAL: KnightVisual = {
  kind: "item",
  name: "LEDX Skin Transilluminator",
  shortName: "LEDX",
  url: "https://www.eft-toolset.com/item/ledx",
  image: "https://assets.tarkov.dev/5c0530ee86f774697952d952-grid-image.webp",
  slots: 1,
  fleaPriceRUB: 900000,
  bestSellSource: "Flea Market",
  bestSellRUB: 880000,
  neededTotal: 3,
  neededFir: 3,
};

const QUEST_VISUAL: KnightVisual = { kind: "quest", name: "Debut", trader: "Prapor", url: "/quests/debut", objectives: [{ description: "Eliminate 5 Scavs", done: true }] };

describe("Knight message visuals", () => {
  it("round-trips a reply's cards, and leaves the column empty without them", () => {
    const { user, db } = setup();
    user.knightAppendMessages([message("u1", NOON), message("a1", NOON + 1, { visuals: [ITEM_VISUAL, QUEST_VISUAL] })]);
    expect(user.knightMessagesSince(0).messages).toEqual([message("u1", NOON), message("a1", NOON + 1, { visuals: [ITEM_VISUAL, QUEST_VISUAL] })]);
    expect(user.knightPreviousDay(NOON + DAY, 0).messages[1].visuals).toEqual([ITEM_VISUAL, QUEST_VISUAL]);
    expect(db.sql.exec("SELECT id, visuals IS NULL AS empty FROM knight_messages ORDER BY id").toArray()).toEqual([
      { id: "a1", empty: 0 },
      { id: "u1", empty: 1 },
    ]);
  });

  it("keeps at most 3 cards a message", () => {
    const { user } = setup();
    const many = Array.from({ length: 5 }, (_, index) => ({ ...QUEST_VISUAL, name: `Quest ${index}` }));
    user.knightAppendMessages([message("a1", NOON, { visuals: many })]);
    expect(user.knightMessagesSince(0).messages[0].visuals?.map((visual) => (visual as { name: string }).name)).toEqual(["Quest 0", "Quest 1", "Quest 2"]);
  });

  it("drops cards from the end until they fit in 12 KB", () => {
    const { user } = setup();
    // Two-byte letters: the cap counts UTF-8 bytes, not characters.
    const objectives = Array.from({ length: 15 }, (_, index) => ({ description: `${index} ${"ж".repeat(150)}` }));
    const big: KnightVisual = { kind: "quest", name: "Big", objectives };
    const visuals = [big, { ...big, name: "Big 2" }, { ...big, name: "Big 3" }];
    expect(new TextEncoder().encode(JSON.stringify(visuals)).length).toBeGreaterThan(MAX_VISUALS_BYTES);
    expect(sanitizeVisuals(visuals)).toHaveLength(2);
    user.knightAppendMessages([message("a1", NOON, { visuals })]);
    const stored = user.knightMessagesSince(0).messages[0].visuals!;
    expect(stored.map((visual) => (visual as { name: string }).name)).toEqual(["Big", "Big 2"]);
    expect(new TextEncoder().encode(JSON.stringify(stored)).length).toBeLessThanOrEqual(MAX_VISUALS_BYTES);
  });

  it("keeps pictures from assets.tarkov.dev only, and only safe links", () => {
    const { user } = setup();
    const visuals = [
      { ...ITEM_VISUAL, image: "https://evil.example.com/ledx.webp", url: "javascript:alert(1)" },
      { kind: "build", name: "M4", weaponName: "M4A1", weaponImage: "http://assets.tarkov.dev/m4.webp", shareUrl: "//evil.example.com/x", parts: [{ slot: "Grip", name: "Grip", image: "data:image/png;base64,AAAA" }] },
    ];
    user.knightAppendMessages([message("a1", NOON, { visuals: visuals as KnightVisual[] })]);
    const [item, build] = user.knightMessagesSince(0).messages[0].visuals!;
    expect(item).not.toHaveProperty("image");
    expect(item).not.toHaveProperty("url");
    expect(build).toEqual({ kind: "build", name: "M4", weaponName: "M4A1", parts: [{ slot: "Grip", name: "Grip" }] });
  });

  it("skips unknown kinds and malformed cards, and a broken column reads as none", () => {
    const { user, db } = setup();
    const visuals = [{ kind: "script", html: "<b>hi</b>" }, { kind: "item" }, "junk", QUEST_VISUAL];
    user.knightAppendMessages([message("a1", NOON, { visuals: visuals as KnightVisual[] })]);
    expect(user.knightMessagesSince(0).messages[0].visuals).toEqual([QUEST_VISUAL]);
    db.sql.exec("UPDATE knight_messages SET visuals = 'not json'");
    expect(user.knightMessagesSince(0).messages[0]).not.toHaveProperty("visuals");
  });
});

describe("Knight message log", () => {
  it("appends, and reads from a time on with whether anything is older", () => {
    const { user } = setup();
    expect(user.knightMessagesSince(0)).toEqual({ messages: [], hasEarlier: false });
    user.knightAppendMessages([message("u1", NOON - DAY), message("a1", NOON - DAY + 5)]);
    // Same time: kept in the order appended.
    user.knightAppendMessages([message("u2", NOON), message("a2", NOON, { toolsUsed: ["library"], cards: [card("act_1")] })]);
    // An id already there is left alone.
    user.knightAppendMessages([message("u2", NOON + 1, { content: "changed" })]);
    const midnight = Date.UTC(2027, 0, 15);
    expect(user.knightMessagesSince(midnight)).toEqual({
      messages: [message("u2", NOON), message("a2", NOON, { toolsUsed: ["library"], cards: [card("act_1")] })],
      hasEarlier: true,
    });
    expect(user.knightMessagesSince(0).messages.map((entry) => entry.id)).toEqual(["u1", "a1", "u2", "a2"]);
    expect(user.knightMessagesSince(NOON + 1)).toEqual({ messages: [], hasEarlier: true });
  });

  it("writes with a lock token only while that lock is held", () => {
    const { user, clock } = setup();
    const lock = user.acquireKnightLock(120_000);
    expect(user.knightAppendMessages([message("u1", NOON)], lock.lockToken)).toBe(true);
    clock.advance(120_001);
    const next = user.acquireKnightLock(120_000);
    expect(user.knightAppendMessages([message("u2", NOON)], lock.lockToken)).toBe(false);
    user.clearKnight();
    expect(user.knightAppendMessages([message("u3", NOON)], next.lockToken)).toBe(false);
    expect(user.knightMessagesSince(0).messages).toEqual([]);
  });

  it("previous day: the latest day with messages before a time, skipping empty days", () => {
    const { user, clock } = setup();
    const at = (day: number, hour: number) => Date.UTC(2027, 0, day, hour);
    user.knightAppendMessages([message("u10", at(10, 9)), message("a10", at(10, 9) + 1)]);
    // Nothing on the 11th to the 13th.
    user.knightAppendMessages([message("u14a", at(14, 1)), message("u14b", at(14, 23))]);
    user.knightAppendMessages([message("u15", at(15, 8))]);
    clock.set(at(15, 12));

    const today = Date.UTC(2027, 0, 15);
    expect(user.knightPreviousDay(today, 0)).toEqual({ messages: [message("u14a", at(14, 1)), message("u14b", at(14, 23))], hasEarlier: true });
    // From the first message of a day shown: the day before with messages, past the empty ones.
    expect(user.knightPreviousDay(at(14, 1), 0)).toEqual({ messages: [message("u10", at(10, 9)), message("a10", at(10, 9) + 1)], hasEarlier: false });
    expect(user.knightPreviousDay(at(10, 9), 0)).toEqual({ messages: [], hasEarlier: false });
    // `before` inside a day: only that day's earlier messages.
    expect(user.knightPreviousDay(at(14, 12), 0)).toEqual({ messages: [message("u14a", at(14, 1))], hasEarlier: true });
  });

  it("previous day follows the player's time zone", () => {
    const { user } = setup();
    const at = (day: number, hour: number) => Date.UTC(2027, 0, day, hour);
    // 14th 01:00 UTC is the 13th 20:00 in New York (UTC-5, offset 300); 14th 23:00 UTC is the 15th 09:00 in Sydney (UTC+10, offset -600).
    user.knightAppendMessages([message("u13", at(13, 12)), message("u14a", at(14, 1)), message("u14b", at(14, 23))]);
    const end = at(16, 0);
    // New York: the 14th (local) holds only u14b; u14a and u13 are the 13th (local).
    expect(user.knightPreviousDay(end, 300)).toEqual({ messages: [message("u14b", at(14, 23))], hasEarlier: true });
    expect(user.knightPreviousDay(at(14, 23), 300)).toEqual({ messages: [message("u13", at(13, 12)), message("u14a", at(14, 1))], hasEarlier: false });
    // Sydney: u14b is the 15th (local), u13 and u14a the 13th 22:00 and 14th 11:00 (local).
    expect(user.knightPreviousDay(end, -600)).toEqual({ messages: [message("u14b", at(14, 23))], hasEarlier: true });
    expect(user.knightPreviousDay(at(14, 23), -600)).toEqual({ messages: [message("u14a", at(14, 1))], hasEarlier: true });
    expect(user.knightPreviousDay(at(14, 1), -600)).toEqual({ messages: [message("u13", at(13, 12))], hasEarlier: false });
    // Offsets past any real zone are clamped to ±14 hours.
    expect(localDayStart(at(14, 1), 100_000)).toBe(localDayStart(at(14, 1), 840));
    expect(localDayStart(at(14, 1), -100_000)).toBe(localDayStart(at(14, 1), -840));
    expect(localDayStart(at(14, 1), 0)).toBe(Date.UTC(2027, 0, 14));
    expect(localDayStart(at(14, 1), 300)).toBe(Date.UTC(2027, 0, 13, 5));
  });

  it("deletes messages older than 365 days on append and on the alarm's sweep", () => {
    const { user, clock } = setup();
    user.knightAppendMessages([message("u_old", NOON - KNIGHT_MESSAGE_RETENTION_MS - 1), message("u_keep", NOON - KNIGHT_MESSAGE_RETENTION_MS + DAY)]);
    expect(user.knightMessagesSince(0).messages.map((entry) => entry.id)).toEqual(["u_keep"]);
    clock.advance(2 * DAY);
    const count = () => user["sql"].exec<{ n: number }>("SELECT COUNT(*) AS n FROM knight_messages").one().n;
    expect(count()).toBe(1);
    user.sweep();
    expect(count()).toBe(0);
  });

  it("marks a pending card resolved, once", () => {
    const { user } = setup();
    user.knightAppendMessages([message("a1", NOON, { cards: [card("act_1"), card("act_2")] }), message("a2", NOON + 1, { cards: [card("act_3")] })]);
    expect(user.knightUpdateCardStatus("act_1", "executed", "Done: Delete saved build.")).toBe(true);
    // Already resolved, or unknown: nothing changes.
    expect(user.knightUpdateCardStatus("act_1", "cancelled", "Cancelled.")).toBe(false);
    expect(user.knightUpdateCardStatus("act_missing", "executed")).toBe(false);
    const [first, second] = user.knightMessagesSince(0).messages;
    expect(first.cards).toEqual([card("act_1", { status: "executed", resolutionSummary: "Done: Delete saved build." }), card("act_2")]);
    expect(second.cards).toEqual([card("act_3")]);
    // Without a summary, the status alone.
    expect(user.knightUpdateCardStatus("act_3", "expired")).toBe(true);
    expect(user.knightMessagesSince(0).messages[1].cards).toEqual([card("act_3", { status: "expired" })]);
  });
});

describe("Knight quota", () => {
  it("reports a fresh quota without charging", () => {
    const { user } = setup();
    expect(user.knightQuota(LIMITS)).toEqual({ dailyLimit: 5, remainingDaily: 5, perMinuteLimit: 3, resetAtIso: "2027-01-16T00:00:00.000Z" });
    expect(user.knightQuota(LIMITS).remainingDaily).toBe(5);
  });

  it("stops a burst at the minute limit, and refills over the minute", () => {
    const { user, clock } = setup();
    for (let turn = 0; turn < 3; turn++) expect(user.chargeKnight(LIMITS).allowed).toBe(true);
    const refused = user.chargeKnight(LIMITS);
    expect(refused).toMatchObject({ allowed: false, reason: "minute" });
    expect(refused.quota.retryAfterSec).toBeGreaterThan(0);
    expect(refused.quota.retryAfterSec).toBeLessThanOrEqual(20);
    // A refusal doesn't count toward the day.
    expect(refused.quota.remainingDaily).toBe(2);
    expect(user.knightQuota(LIMITS).retryAfterSec).toBeGreaterThan(0);
    clock.advance(20_000);
    expect(user.knightQuota(LIMITS).retryAfterSec).toBeUndefined();
    expect(user.chargeKnight(LIMITS).allowed).toBe(true);
  });

  it("stops at the daily limit until midnight UTC, without taking from the minute bucket", () => {
    const { user, clock } = setup();
    for (let turn = 0; turn < 5; turn++) {
      expect(user.chargeKnight(LIMITS).allowed).toBe(true);
      clock.advance(60_000);
    }
    const tokens = () => user["sql"].exec<{ tokens: number }>("SELECT tokens FROM budgets WHERE key = 'knight:minute'").one().tokens;
    const before = tokens();
    const refused = user.chargeKnight(LIMITS);
    expect(refused).toMatchObject({ allowed: false, reason: "daily" });
    expect(refused.quota.remainingDaily).toBe(0);
    // Noon plus five minutes, so just under 12 hours to midnight.
    expect(refused.quota.retryAfterSec).toBe(12 * 3600 - 5 * 60);
    expect(tokens()).toBe(before);

    // The next UTC day starts over.
    clock.set(Date.UTC(2027, 0, 16, 0, 0, 1));
    expect(user.knightQuota(LIMITS)).toMatchObject({ remainingDaily: 5, resetAtIso: "2027-01-17T00:00:00.000Z" });
    expect(user.chargeKnight(LIMITS).allowed).toBe(true);
    // Earlier days are cleaned up.
    expect(user["sql"].exec("SELECT day FROM knight_usage").toArray()).toEqual([{ day: "2027-01-16" }]);
  });

  it("gives back a turn the model never answered, never below zero", () => {
    const { user } = setup();
    user.chargeKnight(LIMITS);
    user.chargeKnight(LIMITS);
    expect(user.knightQuota(LIMITS).remainingDaily).toBe(3);
    user.refundKnight();
    expect(user.knightQuota(LIMITS).remainingDaily).toBe(4);
    user.refundKnight();
    user.refundKnight();
    expect(user.knightQuota(LIMITS).remainingDaily).toBe(5);
  });

  it("New Chat clears the thread and staged actions but keeps today's count", () => {
    const { user } = setup();
    user.chargeKnight(LIMITS);
    user.chargeKnight(LIMITS);
    user.saveKnightThread({ messages: [{ role: "user", content: "hi" }], links: {}, flags: {} });
    user.knightActionPut(action());
    user.knightAppendMessages([message("u1", NOON)]);
    user.clearKnight();
    expect(user.knightThread()).toBeNull();
    expect(user.knightMessagesSince(0)).toEqual({ messages: [], hasEarlier: false });
    expect(user.knightActionGet("act_1")).toBeNull();
    expect(user.knightQuota(LIMITS).remainingDaily).toBe(3);
  });
});

describe("Knight thread and turn lock", () => {
  it("saves and reads the thread", () => {
    const { user, clock } = setup();
    expect(user.knightThread()).toBeNull();
    const data = { messages: [{ role: "user", content: "price a salewa" }], links: { placeholders: [["{{build_link_1}}", "https://www.eft-toolset.com/gun-builder/share/x#b=1"]], trusted: [] }, flags: { buildReturned: true } };
    expect(user.saveKnightThread(data)).toBe(true);
    clock.advance(1000);
    expect(user.knightThread()).toEqual({ ...data, updatedAt: NOON });
    // The thread row no longer keeps the page's log.
    expect(user["sql"].exec("SELECT display FROM knight_thread").toArray()).toEqual([{ display: "[]" }]);
  });

  it("keeps the last build's link, weapon and limits with the thread, in the flags column", () => {
    const { user } = setup();
    const link = "https://www.eft-toolset.com/gun-builder/share/m4#b=1";
    const data = { messages: [], links: {}, flags: { buildReturned: true, wikiRan: false }, lastBuildLink: link, lastBuildWeapon: "Colt M4A1", lastBuildConstraints: { flea: false, traderLevel: 2, budgetRUB: 250000 } };
    expect(user.saveKnightThread(data)).toBe(true);
    expect(user.knightThread()).toMatchObject({ ...data });
    expect(JSON.parse(user["sql"].exec<{ flags: string }>("SELECT flags FROM knight_thread").toArray()[0].flags)).toEqual({
      buildReturned: true,
      wikiRan: false,
      lastBuild: { link, weapon: "Colt M4A1", constraints: { flea: false, traderLevel: 2, budgetRUB: 250000 } },
    });
    // Saved without a build, the old one goes; a thread saved before this has none.
    user.saveKnightThread({ messages: [], links: {}, flags: { buildReturned: true } });
    const read = user.knightThread()!;
    expect(read.flags).toEqual({ buildReturned: true });
    expect(read).not.toHaveProperty("lastBuildLink");
    expect(read).not.toHaveProperty("lastBuildConstraints");
  });

  it("allows one turn at a time; the lock lapses after its time", () => {
    const { user, clock } = setup();
    const first = user.acquireKnightLock(120_000);
    expect(first.acquired).toBe(true);
    expect(user.acquireKnightLock(120_000)).toEqual({ acquired: false });
    // A stale token doesn't release it.
    user.releaseKnightLock("123");
    expect(user.acquireKnightLock().acquired).toBe(false);
    user.releaseKnightLock(first.lockToken!);
    const second = user.acquireKnightLock(120_000);
    expect(second.acquired).toBe(true);
    clock.advance(120_001);
    const third = user.acquireKnightLock(120_000);
    expect(third.acquired).toBe(true);
    expect(third.lockToken).not.toBe(second.lockToken);
    // The lapsed holder can't release the new lock, or save over it.
    user.releaseKnightLock(second.lockToken!);
    expect(user.acquireKnightLock().acquired).toBe(false);
    expect(user.saveKnightThread({ messages: [], links: {}, flags: {} }, second.lockToken)).toBe(false);
    expect(user.saveKnightThread({ messages: [{ role: "user", content: "x" }], links: {}, flags: {} }, third.lockToken)).toBe(true);
    // Saving keeps the lock until it is released.
    expect(user.acquireKnightLock().acquired).toBe(false);
    user.releaseKnightLock(third.lockToken!);
    expect(user.acquireKnightLock().acquired).toBe(true);
  });

  it("a turn whose chat was cleared meanwhile doesn't save it back", () => {
    const { user } = setup();
    const lock = user.acquireKnightLock();
    user.clearKnight();
    expect(user.saveKnightThread({ messages: [{ role: "user", content: "old" }], links: {}, flags: {} }, lock.lockToken)).toBe(false);
    expect(user.knightThread()).toBeNull();
  });
});

describe("Knight staged actions", () => {
  it("settles once: a second accept, or another owner, changes nothing", () => {
    const { user } = setup();
    user.knightActionPut(action());
    expect(user.knightActionList("user_1").map((row) => row.actionId)).toEqual(["act_1"]);
    expect(user.knightActionGet("act_1")).toMatchObject({ toolName: "delete_from_library", args: { type: "build", id: "b1" }, status: "pending" });
    expect(user.knightActionSettle("act_1", "accepted", "user_2")).toBe(false);
    expect(user.knightActionList("user_2")).toEqual([]);
    expect(user.knightActionSettle("act_1", "accepted", "user_1")).toBe(true);
    expect(user.knightActionSettle("act_1", "accepted", "user_1")).toBe(false);
    expect(user.knightActionSettle("act_1", "denied", "user_1")).toBe(false);
    expect(user.knightActionGet("act_1")?.status).toBe("accepted");
    expect(user.knightActionList("user_1")).toEqual([]);
    expect(user.knightActionSettle("missing", "accepted", "user_1")).toBe(false);
  });

  it("expires pending actions after 30 minutes", () => {
    const { user, clock } = setup();
    user.knightActionPut(action());
    user.knightActionPut(action({ actionId: "act_2", createdAt: NOON + 10 * 60_000 }));
    clock.advance(KNIGHT_ACTION_TTL_MS + 1);
    expect(user.knightActionList("user_1").map((row) => row.actionId)).toEqual(["act_2"]);
    expect(user.knightActionGet("act_1")?.status).toBe("expired");
    expect(user.knightActionSettle("act_1", "accepted", "user_1")).toBe(false);
    expect(user.knightActionSettle("act_2", "accepted", "user_1")).toBe(true);
  });

  it("staging the same action again makes it pending again; old settled ones are deleted after a day", () => {
    const { user, clock } = setup();
    user.knightActionPut(action());
    user.knightActionSettle("act_1", "denied", "user_1");
    user.knightActionPut(action({ createdAt: NOON + 1000 }));
    expect(user.knightActionGet("act_1")?.status).toBe("pending");
    user.knightActionSettle("act_1", "accepted", "user_1");
    clock.advance(25 * 60 * 60_000);
    expect(user.knightActionGet("act_1")).toBeNull();
  });
});

describe("account deletion", () => {
  it("clearKnight and deleteLibraryContent clear Knight tables while keeping the feedback owner token", () => {
    const { user } = setup();
    const token = user.knightFeedbackOwnerToken();
    const seed = () => {
      user.chargeKnight(LIMITS);
      user.saveKnightThread({ messages: [], links: {}, flags: {} });
      user.knightActionPut(action());
      user.knightAppendMessages([message("u1", NOON), message("a1", NOON + 1, { role: "assistant" })], undefined, { messageId: "a1", json: '{"toolCalls":[]}' });
    };
    const count = (table: string) => user["sql"].exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;

    seed();
    user.clearKnight();
    expect(count("knight_thread")).toBe(0);
    expect(count("knight_actions")).toBe(0);
    expect(count("knight_messages")).toBe(0);
    expect(count("knight_traces")).toBe(0);
    expect(user.readKnightFeedbackOwnerToken()).toBe(token);

    seed();
    user.deleteLibraryContent();
    expect(count("knight_usage")).toBe(0);
    expect(count("knight_thread")).toBe(0);
    expect(count("knight_actions")).toBe(0);
    expect(count("knight_messages")).toBe(0);
    expect(count("knight_traces")).toBe(0);
    expect(user.readKnightFeedbackOwnerToken()).toBe(token);
  });
});
