// @vitest-environment node
import { describe, expect, it } from "vitest";
import { KNIGHT_ACTION_TTL_MS, UserStore, USER_MIGRATIONS, type KnightActionRow } from "@/app/lib/durable/user-store";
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
    expect(migrate(db.sql, USER_MIGRATIONS, transaction)).toBe(3);
    const tables = db.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((row) => row.name);
    expect(tables).toEqual(expect.arrayContaining(["knight_usage", "knight_thread", "knight_actions"]));
    // Earlier data is untouched.
    expect(db.sql.exec("SELECT tokens FROM budgets WHERE key = 'mcp'").toArray()).toEqual([{ tokens: 5 }]);
    const columns = (table: string) => db.sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray().map((row) => row.name);
    expect(columns("knight_thread")).toEqual(["id", "messages", "display", "links", "flags", "lock_until", "updated_at"]);
    expect(columns("knight_actions")).toEqual(["action_id", "tool_name", "args", "card", "status", "owner", "created_at"]);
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
    user.saveKnightThread({ messages: [{ role: "user", content: "hi" }], display: [{ id: "u1" }], links: {}, flags: {} });
    user.knightActionPut(action());
    user.clearKnight();
    expect(user.knightThread()).toBeNull();
    expect(user.knightActionGet("act_1")).toBeNull();
    expect(user.knightQuota(LIMITS).remainingDaily).toBe(3);
  });
});

describe("Knight thread and turn lock", () => {
  it("saves and reads the thread", () => {
    const { user, clock } = setup();
    expect(user.knightThread()).toBeNull();
    const data = { messages: [{ role: "user", content: "price a salewa" }], display: [{ id: "u1", role: "user" }], links: { placeholders: [["{{build_link_1}}", "https://www.eft-toolset.com/gun-builder/share/x#b=1"]], trusted: [] }, flags: { buildReturned: true } };
    expect(user.saveKnightThread(data)).toBe(true);
    clock.advance(1000);
    expect(user.knightThread()).toEqual({ ...data, updatedAt: NOON });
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
    expect(user.saveKnightThread({ messages: [], display: [], links: {}, flags: {} }, second.lockToken)).toBe(false);
    expect(user.saveKnightThread({ messages: [{ role: "user", content: "x" }], display: [], links: {}, flags: {} }, third.lockToken)).toBe(true);
    // Saving keeps the lock until it is released.
    expect(user.acquireKnightLock().acquired).toBe(false);
    user.releaseKnightLock(third.lockToken!);
    expect(user.acquireKnightLock().acquired).toBe(true);
  });

  it("a turn whose chat was cleared meanwhile doesn't save it back", () => {
    const { user } = setup();
    const lock = user.acquireKnightLock();
    user.clearKnight();
    expect(user.saveKnightThread({ messages: [{ role: "user", content: "old" }], display: [], links: {}, flags: {} }, lock.lockToken)).toBe(false);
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
  it("deleteLibraryContent clears every Knight table", () => {
    const { user } = setup();
    user.chargeKnight(LIMITS);
    user.saveKnightThread({ messages: [], display: [], links: {}, flags: {} });
    user.knightActionPut(action());
    user.deleteLibraryContent();
    const count = (table: string) => user["sql"].exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
    expect(count("knight_usage")).toBe(0);
    expect(count("knight_thread")).toBe(0);
    expect(count("knight_actions")).toBe(0);
  });
});
