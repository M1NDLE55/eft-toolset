// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "@/app/lib/account/cookies";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { knightFeedbackObject, userObject } from "@/app/lib/durable/access";
import {
  KNIGHT_FEEDBACK_GLOBAL_CAP,
  KNIGHT_FEEDBACK_OWNER_CAP,
  KNIGHT_FEEDBACK_RETENTION_MS,
  KnightFeedbackStore,
  type KnightFeedbackSubmit,
} from "@/app/lib/durable/knight-feedback-store";
import { UserStore } from "@/app/lib/durable/user-store";
import type { KnightDisplayMessage, KnightFeedbackResponse, KnightSseEvent, KnightStateResponse, KnightVisual } from "@/app/lib/knight/api-types";
import { OPENROUTER_URL } from "@/app/lib/knight/engine";
import { resetKnightFeedbackReviewers } from "@/app/lib/knight/feedback-admin-routes";
import { redactText, redactValue } from "@/app/lib/knight/feedback-redact";
import {
  buildFeedbackSnapshot,
  buildTurnTrace,
  byteLength,
  feedbackSession,
  KNIGHT_SNAPSHOT_MAX_BYTES,
  KNIGHT_TRACE_MAX_BYTES,
  KNIGHT_TRACE_RETENTION_MS,
  type FeedbackSnapshot,
  type TraceSource,
} from "@/app/lib/knight/feedback-snapshot";
import { endpointFor } from "@/app/lib/server/endpoints";
import { setPlatform } from "@/app/lib/server/platform";
import { runAccountDeletion } from "@/app/lib/sharing/server/account-deletion";
import { durableEnv } from "./helpers/durable-env";
import { sqlite, testClock } from "./helpers/sqlite";

const recorded = vi.hoisted(() => [] as string[]);
vi.mock("@/app/lib/usage/record", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/usage/record")>();
  return { ...actual, recordRequestUsage: (_request: Request, event: { name: string }) => void recorded.push(event.name) };
});

vi.mock("@/app/lib/account/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/account/server")>();
  return {
    ...actual,
    accountConfig: () => (process.env.TEST_ACCOUNTS === "1" ? { apiKey: "sk_test", clientId: "client_test", cookiePassword: "x".repeat(32) } : null),
    readSession: async (value: string | undefined) => (value ? { kind: "signed_in", userId: value, sessionId: "s", user: { id: value } } : { kind: "signed_out" }),
  };
});

const NOON = Date.UTC(2027, 0, 15, 12, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CODE = "1aB3dE5fG7hI9jK1lM3nO";
const OTHER_CODE = "2Zy_9x-8WvU7tS6rQ5pO4";
const ITEM: KnightVisual = { kind: "item", name: "LEDX Skin Transilluminator", shortName: "LEDX", url: "/item/ledx", fleaPriceRUB: 1_200_000 };

const parse = (json: string) => JSON.parse(json) as FeedbackSnapshot;
const msg = (id: string, role: KnightDisplayMessage["role"], createdAt: number, extra: Partial<KnightDisplayMessage> = {}): KnightDisplayMessage => ({
  id,
  role,
  content: `text ${id}`,
  createdAt,
  ...extra,
});

// ---------- Redaction, traces and snapshots ----------

describe("Knight feedback redaction, traces and snapshots", () => {
  it("redacts share links, invites, plan payloads, stray codes and third-party names", () => {
    expect(redactText(`Open https://www.eft-toolset.com/s/${CODE} now`)).toBe("Open https://www.eft-toolset.com/s/[share_link] now");
    expect(redactText(`Join at /join#${CODE}.`)).toBe("Join at /join#[invite].");
    expect(redactText(`/join?code=${CODE}&x=1`)).toBe("/join?code=[invite]&x=1");
    expect(redactText(`[Plan](https://www.eft-toolset.com/maps/share/customs#p=eyJhIjoxfQ.abc-_)`)).toBe("[Plan](https://www.eft-toolset.com/maps/share/customs#p=[plan_payload])");
    expect(redactText(`the code is ${OTHER_CODE}, ok`)).toBe("the code is [share_link], ok");
    // Ordinary long words, item ids and non-random tokens stay untouched.
    expect(redactText("internationalizations 5447a9cd4bdc2dbd208b4567 AbCdEfGhIjKlMnOpQrStUv")).toBe("internationalizations 5447a9cd4bdc2dbd208b4567 AbCdEfGhIjKlMnOpQrStUv");

    const structured = {
      id: "a_lq2k3_abcdef12",
      args: { action: "manage", member: "Sniper Steve", link: CODE, invite: OTHER_CODE },
      output: JSON.stringify({
        members: [
          { key: "k1", name: "Me Myself", role: "owner", you: true },
          { key: "k2", name: "Sniper Steve", role: "editor", you: false },
        ],
        owner: "Sniper Steve",
        url: `https://www.eft-toolset.com/s/${CODE}`,
      }),
    };
    const redacted = redactValue(structured);
    expect(redacted.id).toBe("a_lq2k3_abcdef12");
    expect(redacted.args).toEqual({ action: "manage", member: "[member]", link: "[share_link]", invite: "[invite]" });
    expect(JSON.parse(redacted.output)).toEqual({
      members: [
        { key: "k1", name: "Me Myself", role: "owner", you: true },
        { key: "k2", name: "[member]", role: "editor", you: false },
      ],
      owner: "[owner]",
      url: "https://www.eft-toolset.com/s/[share_link]",
    });
    expect(structured.args.member).toBe("Sniper Steve");
  });

  it("builds per-turn traces with redacted tool outputs and stays under 32 KB", () => {
    const source: TraceSource = {
      toolCalls: [
        { name: "links", args: { action: "share", name: "M4" }, status: "ok", ms: 120 },
        { name: "get_item", args: { name: "ledx" }, status: "ok", ms: 80, repaired: ["name"] },
      ],
      messages: [
        { role: "user", content: "share my M4 and price a ledx" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "c1", function: { name: "get_item", arguments: '{"name":"ledx"}' } },
            { id: "c2", function: { name: "links", arguments: '{"action":"share","name":"M4"}' } },
          ],
        },
        { role: "tool", tool_call_id: "c1", content: JSON.stringify({ name: "LEDX", filler: "x".repeat(5000) }) },
        { role: "tool", tool_call_id: "c2", content: JSON.stringify({ url: `https://www.eft-toolset.com/s/${CODE}` }) },
        { role: "assistant", content: "Done." },
      ],
      metrics: { providers: ["Cohere"], latencyMs: 900 } as TraceSource["metrics"],
      finalize: { swapped: 0, stripped: [], appended: [] },
    };
    const trace = JSON.parse(buildTurnTrace(source, { model: "test/model", buildId: "build1", player: { gameMode: "pve", level: 42, faction: "USEC" } }));
    expect(trace).toMatchObject({ model: "test/model", buildId: "build1", providers: ["Cohere"], playerContext: { gameMode: "pve", level: 42, faction: "USEC" } });
    expect(trace.toolCalls[0]).toMatchObject({ name: "links", output: '{"url":"https://www.eft-toolset.com/s/[share_link]"}' });
    expect(trace.toolCalls[1].repaired).toEqual(["name"]);
    expect(trace.toolCalls[1].output).toMatch(/…\(truncated\)$/);

    const huge: TraceSource = {
      ...source,
      toolCalls: Array.from({ length: 50 }, (_, index) => ({ name: "get_item", args: { name: `item ${index}`, pad: "y".repeat(2000) }, status: "ok", ms: 1 })),
      messages: [
        { role: "user", content: "lots" },
        {
          role: "assistant",
          content: null,
          tool_calls: Array.from({ length: 50 }, (_, index) => ({ id: `c${index}`, function: { name: "get_item", arguments: JSON.stringify({ name: `item ${index}`, pad: "y".repeat(2000) }) } })),
        },
        ...Array.from({ length: 50 }, (_, index) => ({ role: "tool", tool_call_id: `c${index}`, content: "z".repeat(10_000) })),
      ],
    };
    const json = buildTurnTrace(huge, { model: "m", player: { gameMode: "regular" } });
    expect(byteLength(json)).toBeLessThanOrEqual(KNIGHT_TRACE_MAX_BYTES);
    expect(JSON.parse(json).toolCalls.length).toBeGreaterThan(0);
  });

  it("snapshots the 8h session (ignoring system rows), keeps visuals on the rated reply, and expires traces after 24h", () => {
    // A system row inside an >8h idle gap never bridges the two sessions.
    const rated = { id: "a3", role: "assistant" as const, createdAt: NOON };
    const bridged = [
      { id: "u3", role: "user" as const, createdAt: NOON - MINUTE },
      { id: "s1", role: "system" as const, createdAt: NOON - 2 * HOUR },
      { id: "a2", role: "assistant" as const, createdAt: NOON - 11 * HOUR },
      { id: "u2", role: "user" as const, createdAt: NOON - 11 * HOUR - MINUTE },
    ];
    expect(feedbackSession(rated, bridged).map((row) => row.id)).toEqual(["u3", "a3"]);

    const clock = testClock(NOON);
    const db = sqlite();
    const user = new UserStore(db.sql, db.transaction, clock.now);
    user.migrate();
    user.ensureProfile("user_1", () => 0.5);

    const t0 = NOON - 10 * HOUR;
    const mkTrace = (id: string) =>
      JSON.stringify({ model: "m", providers: [], metrics: {}, finalize: {}, playerContext: { gameMode: "regular", level: null, faction: null }, toolCalls: [{ name: "get_item", args: { name: id }, status: "ok", ms: 5, output: "big result" }] });
    user.knightAppendMessages([msg("u_0", "user", t0 - MINUTE), msg("a_0", "assistant", t0)]);
    user.knightAppendMessages(
      [msg("u_1", "user", t0 + 9 * HOUR), msg("a_1", "assistant", t0 + 9 * HOUR + 1000, { visuals: [ITEM], toolsUsed: ["get_item"] })],
      undefined,
      { messageId: "a_1", json: mkTrace("a_1") }
    );
    user.knightAppendMessages(
      [
        msg("s_1", "system", t0 + 9 * HOUR + 2000, { content: "Done: saved." }),
        msg("u_2", "user", t0 + 9 * HOUR + 3000, { content: `share it: /s/${CODE}` }),
        msg("a_2", "assistant", t0 + 9 * HOUR + 4000, { visuals: [ITEM], content: `Here: https://www.eft-toolset.com/join#${OTHER_CODE}` }),
        msg("u_3", "user", t0 + 9 * HOUR + 5000, { content: "after the rated one" }),
        msg("a_3", "assistant", t0 + 9 * HOUR + 6000),
      ],
      undefined,
      { messageId: "a_2", json: mkTrace("a_2") }
    );
    clock.set(t0 + 9 * HOUR + 10_000);

    const fresh = user.knightFeedbackSnapshot("a_2")!;
    expect(fresh.hasTrace).toBe(true);
    const snapshot = parse(fresh.snapshot);
    expect(snapshot.messages.map((m) => m.id)).toEqual(["u_1", "a_1", "s_1", "u_2", "a_2"]);
    expect(snapshot.messages[1]).not.toHaveProperty("visuals");
    expect(snapshot.messages[4].visuals).toEqual([ITEM]);
    expect(snapshot.messages[3].content).toBe("share it: /s/[share_link]");
    expect(snapshot.messages[4].content).toBe("Here: https://www.eft-toolset.com/join#[invite]");
    expect(snapshot.trace?.toolCalls[0]).toMatchObject({ args: { name: "a_2" }, output: "big result" });
    expect(snapshot.earlierTraces?.a_1.toolCalls[0]).toEqual({ name: "get_item", args: { name: "a_1" }, status: "ok", ms: 5 });

    // Past 24h: excluded on read even before sweep, and nextDue + sweep prune knight_traces.
    expect(user.nextDue()).toBe(t0 + 9 * HOUR + 1000 + KNIGHT_TRACE_RETENTION_MS);
    clock.set(t0 + 9 * HOUR + 4000 + KNIGHT_TRACE_RETENTION_MS + 1);
    const expired = user.knightFeedbackSnapshot("a_2")!;
    expect(expired.hasTrace).toBe(false);
    expect(parse(expired.snapshot).trace).toBeNull();
    expect(parse(expired.snapshot).earlierTraces).toBeUndefined();
    user.sweep();
    expect(db.sql.exec("SELECT message_id FROM knight_traces").toArray()).toEqual([]);
  });

  it("degrades large sessions and oversized replies under 64 KB without refusing a rating", () => {
    const clock = testClock(NOON);
    const db = sqlite();
    const user = new UserStore(db.sql, db.transaction, clock.now);
    user.migrate();
    user.ensureProfile("user_1", () => 0.5);
    const messages: KnightDisplayMessage[] = [];
    for (let index = 0; index < 40; index += 1) {
      messages.push(msg(`u_${String(index).padStart(2, "0")}`, "user", NOON + index * 2000, { content: "q".repeat(1500) }));
      messages.push(msg(`a_${String(index).padStart(2, "0")}`, "assistant", NOON + index * 2000 + 1000, { content: "a".repeat(1500), visuals: [ITEM] }));
    }
    const bigTrace = JSON.stringify({ model: "m", providers: [], metrics: {}, finalize: {}, playerContext: { gameMode: "regular", level: null, faction: null }, toolCalls: [{ name: "get_item", args: {}, status: "ok", ms: 1, output: "o".repeat(20_000) }] });
    user.knightAppendMessages(messages, undefined, { messageId: "a_39", json: bigTrace });
    clock.set(NOON + 100_000);

    const result = user.knightFeedbackSnapshot("a_39")!;
    expect(byteLength(result.snapshot)).toBeLessThanOrEqual(KNIGHT_SNAPSHOT_MAX_BYTES);
    const snapshot = parse(result.snapshot);
    expect(snapshot.messages.at(-1)!.id).toBe("a_39");
    expect(snapshot.contextTrimmed).toBeGreaterThan(0);
    expect(snapshot.messages.length + snapshot.contextTrimmed).toBe(80);
    expect(snapshot.trace!.toolCalls[0].output).toBeUndefined();

    const huge = buildFeedbackSnapshot([{ id: "a_x", role: "assistant", content: "h".repeat(200_000), createdAt: NOON, visuals: [ITEM] }], new Map(), NOON);
    expect(byteLength(huge.json)).toBeLessThanOrEqual(KNIGHT_SNAPSHOT_MAX_BYTES);
    expect(parse(huge.json).messages[0].content.length).toBeLessThan(20_000);
  });
});

// ---------- KnightFeedbackStore caps, retention and pagination ----------

describe("KnightFeedbackStore", () => {
  function setupStore() {
    const clock = testClock(NOON);
    const db = sqlite();
    let n = 0;
    const store = new KnightFeedbackStore(db.sql, db.transaction, clock.now, () => String(++n).padStart(6, "0"));
    store.migrate();
    return { store, clock, db };
  }

  function submission(overrides: Partial<KnightFeedbackSubmit> = {}): KnightFeedbackSubmit {
    return {
      ownerToken: "owner-a",
      messageId: "a_1",
      rating: "down",
      reason: "wrong_stats",
      comment: null,
      snapshot: JSON.stringify({ v: 1, contextTrimmed: 0, messages: [msg("u_1", "user", NOON - 1000), msg("a_1", "assistant", NOON - 500)], trace: null }),
      messageCreatedAt: NOON - 500,
      hasTrace: true,
      ...overrides,
    };
  }

  it("enforces per-owner (oldest thumbs-up first) and global (oldest reviewed first) caps", () => {
    const { store, clock, db } = setupStore();
    for (let index = 0; index < KNIGHT_FEEDBACK_OWNER_CAP; index += 1) {
      store.submit(submission({ messageId: `a_${index}`, rating: index === 5 ? "up" : "down" }));
      clock.advance(1000);
    }
    store.submit(submission({ ownerToken: "owner-b", messageId: "a_other" }));
    store.submit(submission({ messageId: "a_new1" }));
    const has = (messageId: string, owner = "owner-a") => store.update(owner, messageId, {}) !== null;
    expect(has("a_5")).toBe(false);
    expect(has("a_0")).toBe(true);
    // No thumbs-up left: oldest row goes; other owner untouched.
    store.submit(submission({ messageId: "a_new2" }));
    expect(has("a_0")).toBe(false);
    expect(has("a_other", "owner-b")).toBe(true);
    expect(store.count()).toBe(KNIGHT_FEEDBACK_OWNER_CAP + 1);

    // Global cap: reviewed row evicted first, then oldest overall.
    db.sql.exec("DELETE FROM knight_feedback");
    db.transaction(() => {
      for (let index = 0; index < KNIGHT_FEEDBACK_GLOBAL_CAP; index += 1) {
        db.sql.exec(
          "INSERT INTO knight_feedback (id, owner_token, message_id, rating, snapshot, message_created_at, rated_at, updated_at, reviewed_at, has_trace) VALUES (?, ?, 'a_1', 'down', '{}', 0, ?, ?, ?, 0)",
          `fb_${String(index).padStart(5, "0")}`,
          `owner-${index}`,
          NOON + index,
          NOON + index,
          index === 10 ? NOON : null
        );
      }
    });
    clock.set(NOON + KNIGHT_FEEDBACK_GLOBAL_CAP + 10);
    store.submit(submission({ ownerToken: "fresh-1" }));
    expect(store.get("fb_00010")).toBeNull();
    expect(store.get("fb_00000")).not.toBeNull();
    store.submit(submission({ ownerToken: "fresh-2" }));
    expect(store.get("fb_00000")).toBeNull();
    expect(store.count()).toBe(KNIGHT_FEEDBACK_GLOBAL_CAP);
  });

  it("sweeps rows after 90 days and paginates with filters", () => {
    const { store, clock } = setupStore();
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      ids.push(store.submit(submission({ messageId: `a_${index}`, rating: index % 2 ? "up" : "down", reason: index === 2 ? "other" : "wrong_stats", hasTrace: index !== 4 })).id);
      clock.advance(DAY);
    }
    const page1 = store.list({ limit: 2 });
    expect(page1.items.map((item) => item.id)).toEqual([ids[4], ids[3]]);
    expect(page1.items[0]).not.toHaveProperty("snapshot");
    const page2 = store.list({ limit: 2, cursor: page1.nextCursor! });
    expect(page2.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    expect(store.list({ rating: "down", reason: "other" }).items.map((item) => item.id)).toEqual([ids[2]]);
    expect(store.list({ hasTrace: true }).items.map((item) => item.id)).not.toContain(ids[4]);
    store.setReviewed(ids[4], true);
    expect(store.list({ unreviewed: true }).items.map((item) => item.id)).not.toContain(ids[4]);

    expect(store.sweep()).toBe(NOON + KNIGHT_FEEDBACK_RETENTION_MS);
    clock.set(NOON + KNIGHT_FEEDBACK_RETENTION_MS);
    expect(store.sweep()).toBe(NOON + DAY + KNIGHT_FEEDBACK_RETENTION_MS);
    expect(store.count()).toBe(4);
    clock.set(NOON + 5 * DAY + KNIGHT_FEEDBACK_RETENTION_MS);
    expect(store.sweep()).toBeNull();
    expect(store.count()).toBe(0);
  });
});

// ---------- End-to-end API, lifecycle, account deletion and admin review ----------

describe("Knight feedback API and admin review", () => {
  const ORIGIN = "http://localhost:3000";
  const USER = "rater";
  const USER_ID = `user_dev_${USER}`;
  const ADMIN_ID = "user_01ADMINADMINADMIN";
  const STATS_ONLY_ID = "user_01STATSSTATSSTATS";

  let durable: ReturnType<typeof durableEnv>;
  const user = () => userObject(durable.env, USER_ID);
  const feedback = () => knightFeedbackObject(durable.env);

  function call(method: string, path: string, init: { user?: string | null; body?: unknown; origin?: string | null; session?: string } = {}) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const u = init.user === undefined ? USER : init.user;
    const cookies = [u ? `eft_dev_user=${u}` : "", init.session ? `${SESSION_COOKIE}=${init.session}` : ""].filter(Boolean).join("; ");
    if (cookies) headers.cookie = cookies;
    if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
    const request = new Request(`${ORIGIN}${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    const handler = endpointFor(request);
    if (!handler) throw new Error(`No route for ${method} ${path}`);
    return handler(request);
  }

  const rate = (body: Record<string, unknown>, init?: Parameters<typeof call>[2]) => call("POST", "/api/knight/feedback", { ...init, body });
  const undo = (messageId: string) => call("DELETE", `/api/knight/feedback?messageId=${messageId}`);
  const admin = (method: string, path: string, init?: Parameters<typeof call>[2]) => call(method, path, { user: null, ...init });

  async function seedChat(count = 1) {
    const now = Date.now();
    const messages: KnightDisplayMessage[] = [];
    for (let index = 0; index < count; index += 1) {
      messages.push({ id: `u_${index}`, role: "user", content: `question ${index}: share /s/${CODE}`, createdAt: now - 10_000 + index * 2 });
      messages.push({ id: `a_${index}`, role: "assistant", content: `answer ${index}`, createdAt: now - 10_000 + index * 2 + 1 });
    }
    await user().knightAppendMessages(messages);
  }

  async function rows() {
    const page = await feedback().list({ limit: 100 });
    if (!page.ok) throw new Error(page.error.message);
    return page.value.items;
  }

  async function savedFeedback(messageId: string) {
    const state = (await (await call("GET", "/api/knight")).json()) as KnightStateResponse;
    return state.messages.find((m) => m.id === messageId)?.feedback;
  }

  beforeEach(() => {
    vi.stubEnv("DEV_AUTH", "1");
    vi.stubEnv("KNIGHT_FEEDBACK_ADMIN_USER_IDS", ADMIN_ID);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    recorded.length = 0;
    resetRequestBudgets();
    resetKnightFeedbackReviewers();
    durable = durableEnv();
    setPlatform({ durable: durable.env as never });
  });

  afterEach(() => {
    setPlatform();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("enforces auth, CSRF origin, strict validation and saved-reply ownership", async () => {
    await seedChat();
    expect((await rate({ messageId: "a_0", rating: "up" }, { user: null })).status).toBe(401);
    expect((await rate({ messageId: "a_0", rating: "up" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("DELETE", "/api/knight/feedback?messageId=a_0", { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("PUT", "/api/knight/feedback")).status).toBe(405);

    for (const body of [
      { messageId: "a_0", rating: "meh" },
      { messageId: "a_0", rating: "down", reason: "boring" },
      { messageId: "a_0", rating: "down", comment: "x".repeat(501) },
      { messageId: "a_0", rating: "up", snapshot: "forged" },
    ]) {
      expect((await rate(body)).status).toBe(400);
    }
    for (const messageId of ["u_0", "a_missing", "local-partial-1"]) {
      const response = await rate({ messageId, rating: "down" });
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe("not_found");
    }
    expect(await rows()).toEqual([]);
  });

  it("captures a real chat turn's trace, snapshots on rating, flips/notes without new events, and undoes cleanly", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const sse = (chunks: unknown[]) => new Response(`${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    const replies = [
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_0", function: { name: "lookup_term", arguments: JSON.stringify({ term: "zzzz-not-a-term" }) } }] } }] },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 10 }, provider: "Cohere" },
      ]),
      sse([{ choices: [{ delta: { content: "Nothing on that." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 5 }, provider: "Cohere" }]),
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input instanceof Request ? input.url : input) !== OPENROUTER_URL) return new Response("not mocked", { status: 404 });
      return replies.shift() ?? new Response("too many calls", { status: 500 });
    });

    const chatText = await (await call("POST", "/api/knight/chat", { body: { message: `what is zzzz? /s/${CODE}`, gameMode: "pve" } })).text();
    const done = chatText
      .split("\n\n")
      .map((block) => block.split("\n").find((line) => line.startsWith("data: ")))
      .filter(Boolean)
      .map((line) => JSON.parse(line!.slice(6)) as KnightSseEvent)
      .find((event) => event.type === "done") as Extract<KnightSseEvent, { type: "done" }>;

    const first = await rate({ messageId: done.message.id, rating: "down", reason: "wrong_quest_map" });
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect((await first.json()) as KnightFeedbackResponse).toEqual({ saved: true, rating: "down", snapshotStored: true, created: true });
    expect(recorded).toEqual(["knight.feedback_down"]);
    expect(await savedFeedback(done.message.id)).toBe("down");

    const [row] = await rows();
    expect(row.hasTrace).toBe(true);
    const detail = (await feedback().get(row.id))!;
    const snapshot = detail.snapshot as FeedbackSnapshot;
    expect(snapshot.messages[0].content).toBe("what is zzzz? /s/[share_link]");
    expect(snapshot.trace).toMatchObject({ providers: ["Cohere"], playerContext: { gameMode: "pve" } });
    expect(snapshot.trace!.toolCalls[0]).toMatchObject({ name: "lookup_term", args: { term: "zzzz-not-a-term" } });
    expect(JSON.stringify(detail)).not.toContain(USER_ID);
    // Traces never leak to the chat page.
    const state = (await (await call("GET", "/api/knight")).json()) as KnightStateResponse;
    expect(JSON.stringify(state)).not.toContain("toolCalls");

    // Note update and flip keep the first snapshot and record no second event.
    expect((await rate({ messageId: done.message.id, rating: "down", reason: "did_not_follow", comment: "  Missed it.  " })).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ reason: "did_not_follow", comment: "Missed it." });
    const flip = await rate({ messageId: done.message.id, rating: "up" });
    expect(((await flip.json()) as KnightFeedbackResponse).created).toBe(false);
    expect((await rows())[0]).toMatchObject({ rating: "up", reason: null });
    expect((await feedback().get(row.id))!.snapshot).toEqual(snapshot);
    expect(recorded).toEqual(["knight.feedback_down"]);

    // Undo deletes snapshot and clears rating.
    expect((await undo(done.message.id)).status).toBe(200);
    expect(await rows()).toEqual([]);
    expect(await savedFeedback(done.message.id)).toBeUndefined();
  });

  it("skips snapshots when reviewers are unset, rate-limits with refund on failure, and exempts flips/undo", async () => {
    vi.stubEnv("KNIGHT_FEEDBACK_ADMIN_USER_IDS", "");
    vi.stubEnv("STATS_ADMIN_USER_IDS", ADMIN_ID);
    await seedChat(12);
    const noAdmin = await rate({ messageId: "a_0", rating: "up" });
    expect((await noAdmin.json()) as KnightFeedbackResponse).toEqual({ saved: true, rating: "up", snapshotStored: false, created: true });
    expect(await rows()).toEqual([]);
    expect(await user().readKnightFeedbackOwnerToken()).toBeNull();
    expect(recorded).toEqual(["knight.feedback_up"]);

    // Enable reviewers: flipping a_0 now captures the snapshot without a second usage event.
    vi.stubEnv("KNIGHT_FEEDBACK_ADMIN_USER_IDS", ADMIN_ID);
    expect(((await (await rate({ messageId: "a_0", rating: "down" })).json()) as KnightFeedbackResponse).snapshotStored).toBe(true);
    expect(await rows()).toHaveLength(1);
    expect(recorded).toEqual(["knight.feedback_up"]);

    // Failed storage refunds the rate token and leaves the reply unrated.
    vi.spyOn(durable.KNIGHT_FEEDBACK.raw("knight-feedback"), "submit").mockRejectedValueOnce(new Error("storage down"));
    expect((await rate({ messageId: "a_1", rating: "down" })).status).toBe(500);
    expect(await savedFeedback("a_1")).toBeUndefined();

    // Remaining 9 tokens in burst of 10 succeed; 11th is rate-limited; flips & undo still work.
    for (let index = 1; index < 10; index += 1) {
      expect((await rate({ messageId: `a_${index}`, rating: "down" })).status).toBe(200);
    }
    const limited = await rate({ messageId: "a_10", rating: "down" });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect((await rate({ messageId: "a_3", rating: "up" })).status).toBe(200);
    expect((await undo("a_4")).status).toBe(200);
  });

  it("keeps snapshots after clearKnight (undo 404) and deletes only that user's rows on account deletion", async () => {
    await seedChat();
    await rate({ messageId: "a_0", rating: "down" });
    const token = await user().readKnightFeedbackOwnerToken();
    expect((await call("DELETE", "/api/knight")).status).toBe(200);
    expect(await rows()).toHaveLength(1);
    expect((await undo("a_0")).status).toBe(404);
    expect(await user().readKnightFeedbackOwnerToken()).toBe(token);

    await userObject(durable.env, "user_dev_other").knightAppendMessages([{ id: "a_9", role: "assistant", content: "hi", createdAt: Date.now() }]);
    await rate({ messageId: "a_9", rating: "up" }, { user: "other" });
    expect(await runAccountDeletion(durable.env, USER_ID)).toBe("done");
    const left = await rows();
    expect(left).toHaveLength(1);
    expect(left[0].rating).toBe("up");
  });

  it("gates /api/admin/knight-feedback on KNIGHT_FEEDBACK_ADMIN_USER_IDS with no stats fallback and no caching", async () => {
    vi.stubEnv("TEST_ACCOUNTS", "1");
    vi.stubEnv("STATS_ADMIN_USER_IDS", STATS_ONLY_ID);

    // Off (404) when unset, even for a stats admin.
    vi.stubEnv("KNIGHT_FEEDBACK_ADMIN_USER_IDS", "");
    expect((await admin("GET", "/api/admin/knight-feedback", { session: STATS_ONLY_ID })).status).toBe(404);

    vi.stubEnv("KNIGHT_FEEDBACK_ADMIN_USER_IDS", ADMIN_ID);
    expect((await admin("GET", "/api/admin/knight-feedback")).status).toBe(401);
    expect((await admin("GET", "/api/admin/knight-feedback", { session: STATS_ONLY_ID })).status).toBe(403);

    await seedChat();
    await rate({ messageId: "a_0", rating: "down", reason: "other", comment: "bad" });
    const [row] = await rows();

    const list = await admin("GET", "/api/admin/knight-feedback?rating=down&reason=other&unreviewed=1", { session: ADMIN_ID });
    expect(list.status).toBe(200);
    expect(list.headers.get("cache-control")).toBe("no-store");
    expect(list.headers.get("x-robots-tag")).toBe("noindex");
    expect(((await list.json()) as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([row.id]);

    const detail = await admin("GET", `/api/admin/knight-feedback/${row.id}`, { session: ADMIN_ID });
    expect(detail.status).toBe(200);
    expect(((await detail.json()) as { snapshot: FeedbackSnapshot }).snapshot.ratedMessageId).toBe("a_0");

    expect((await admin("PATCH", `/api/admin/knight-feedback/${row.id}`, { session: ADMIN_ID, body: { reviewed: true }, origin: "https://evil.example" })).status).toBe(403);
    const reviewed = await admin("PATCH", `/api/admin/knight-feedback/${row.id}`, { session: ADMIN_ID, body: { reviewed: true } });
    expect(reviewed.status).toBe(200);
    expect(((await reviewed.json()) as { reviewedAt: number | null }).reviewedAt).toEqual(expect.any(Number));
    expect(((await (await admin("GET", "/api/admin/knight-feedback?unreviewed=1", { session: ADMIN_ID })).json()) as { items: unknown[] }).items).toEqual([]);

    expect((await admin("DELETE", `/api/admin/knight-feedback/${row.id}`, { session: STATS_ONLY_ID })).status).toBe(403);
    expect((await admin("DELETE", `/api/admin/knight-feedback/${row.id}`, { session: ADMIN_ID })).status).toBe(200);
    expect(await rows()).toEqual([]);
  });
});
