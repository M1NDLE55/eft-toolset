// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { userObject } from "@/app/lib/durable/access";
import type { KnightClearResponse, KnightConfirmResponse, KnightSseEvent, KnightStateResponse } from "@/app/lib/knight/api-types";
import { OPENROUTER_URL } from "@/app/lib/knight/engine";
import type { ChatMessage } from "@/app/lib/knight/prompt";
import { CONTEXT_MAX_BYTES, CONTEXT_MAX_MESSAGES, restoreSession, serializeSession, trimContext } from "@/app/lib/knight/worker";
import { endpointFor } from "@/app/lib/server/endpoints";
import { setPlatform } from "@/app/lib/server/platform";
import { newRecordId } from "@/app/lib/sharing/ids";
import type { BuildValue } from "@/app/lib/sharing/types";
import { durableEnv } from "./helpers/durable-env";

const ORIGIN = "http://localhost:3000";
const USER = "knight-tester";
const USER_ID = `user_dev_${USER}`;
const weapon = "5447a9cd4bdc2dbd208b4567";
const BUILD: BuildValue = { name: "Shared M4", weaponId: weapon, root: { itemId: weapon, slots: { mod_stock: { itemId: "stock", slots: {} } } } };

function call(method: string, path: string, init: { user?: string | null; body?: unknown; origin?: string | null; cookie?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const user = init.user === undefined ? USER : init.user;
  const cookies = [user ? `eft_dev_user=${user}` : "", init.cookie ?? ""].filter(Boolean).join("; ");
  if (cookies) headers.cookie = cookies;
  if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
  const request = new Request(`${ORIGIN}${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  const handler = endpointFor(request);
  if (!handler) throw new Error(`No route for ${method} ${path}`);
  return handler(request);
}

const chat = (message: string, extra: Record<string, unknown> = {}) => call("POST", "/api/knight/chat", { body: { message, ...extra } });

async function events(response: Response): Promise<KnightSseEvent[]> {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter((block) => block.trim())
    .map((block) => {
      const data = block.split("\n").find((line) => line.startsWith("data: "));
      return JSON.parse(data!.slice(6)) as KnightSseEvent;
    });
}

// ---------- a scripted OpenRouter ----------

type Reply = { toolCalls?: { name: string; args: Record<string, unknown> }[]; text?: string; status?: number };
let script: Reply[] = [];
let modelRequests: { messages: { role: string; content: string | null }[] }[] = [];

function sse(chunks: unknown[]) {
  const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function modelResponse(reply: Reply) {
  if (reply.status) return new Response(JSON.stringify({ error: { message: "bad request", code: reply.status } }), { status: reply.status, headers: { "Content-Type": "application/json" } });
  const chunks: unknown[] = [];
  if (reply.toolCalls) {
    reply.toolCalls.forEach((tool, index) => {
      chunks.push({ choices: [{ delta: { tool_calls: [{ index, id: `call_${index}`, function: { name: tool.name, arguments: "" } }] } }] });
      chunks.push({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: JSON.stringify(tool.args) } }] } }] });
    });
  }
  if (reply.text) {
    const words = reply.text.split(/(?<= )/);
    for (const word of words) chunks.push({ choices: [{ delta: { content: word } }] });
  }
  chunks.push({ choices: [{ delta: {}, finish_reason: reply.toolCalls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10 }, provider: "Cohere" });
  return sse(chunks);
}

let durable: ReturnType<typeof durableEnv>;

beforeEach(() => {
  vi.stubEnv("DEV_AUTH", "1");
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  resetRequestBudgets();
  script = [];
  modelRequests = [];
  durable = durableEnv();
  setPlatform({ durable: durable.env as never });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== OPENROUTER_URL) return new Response("not mocked", { status: 404 });
    modelRequests.push(JSON.parse(String(init?.body)));
    const reply = script.shift();
    if (!reply) throw new Error("The model was called more often than scripted.");
    return modelResponse(reply);
  });
});

afterEach(() => {
  setPlatform();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function saveBuild() {
  const id = newRecordId();
  const result = await userObject(durable.env, USER_ID).applyMutations([{ mutationId: newRecordId(), kind: "build", op: "create", id, value: BUILD }]);
  expect(result.ok && result.value[0].status).toBe("applied");
  return id;
}

async function state() {
  const response = await call("GET", "/api/knight");
  expect(response.status).toBe(200);
  return (await response.json()) as KnightStateResponse;
}

describe("access", () => {
  it("answers 401 signed out, on every route", async () => {
    for (const [method, path] of [["GET", "/api/knight"], ["POST", "/api/knight/chat"], ["POST", "/api/knight/confirm"], ["DELETE", "/api/knight"]] as const) {
      const response = await call(method, path, { user: null, body: method === "POST" ? { message: "hi" } : undefined });
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });

  it("refuses cross-origin writes", async () => {
    for (const [method, path] of [["POST", "/api/knight/chat"], ["POST", "/api/knight/confirm"], ["DELETE", "/api/knight"]] as const) {
      const response = await call(method, path, { origin: "https://evil.example", body: method === "POST" ? { message: "hi", actionId: "act_1", decision: "accept" } : undefined });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
    expect(modelRequests).toHaveLength(0);
  });

  it("answers 503 for a chat without an OpenRouter key, and says so in the state", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const response = await chat("hello");
    expect(response.status).toBe(503);
    expect((await state()).configured).toBe(false);
    expect(modelRequests).toHaveLength(0);
  });

  it("validates the message", async () => {
    expect((await chat("   ")).status).toBe(400);
    expect((await chat("x".repeat(2001))).status).toBe(400);
    expect((await chat("hi", { gameMode: "arena" })).status).toBe(400);
  });
});

describe("GET /api/knight", () => {
  it("returns an empty chat, the quota and the player's level and faction from the account", async () => {
    const response = await call("GET", "/api/knight", { cookie: "eft-game-mode=pve" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as KnightStateResponse;
    expect(body).toMatchObject({ messages: [], pendingCards: [], configured: true, quota: { dailyLimit: 50, remainingDaily: 50, perMinuteLimit: 10 } });
    expect(body.playerSummary).toMatchObject({ level: null, faction: null });
  });
});

describe("a streamed turn", () => {
  it("streams tool, delta and done events, saves the chat, and carries it into the next turn", async () => {
    await saveBuild();
    script = [{ toolCalls: [{ name: "library", args: { action: "list" } }] }, { text: "One build on file: Shared M4." }];
    const response = await chat("What builds do I have?", { gameMode: "pve" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const stream = await events(response);
    expect(stream[0]).toEqual({ type: "tool", name: "library", label: "Checking library" });
    const text = stream.filter((event) => event.type === "delta").map((event) => (event as { text: string }).text).join("");
    expect(text).toBe("One build on file: Shared M4.");
    const done = stream.at(-1) as Extract<KnightSseEvent, { type: "done" }>;
    expect(done.type).toBe("done");
    expect(done.message).toMatchObject({ role: "assistant", content: "One build on file: Shared M4.", toolsUsed: ["library"] });
    expect(done.quota.remainingDaily).toBe(49);
    expect(done.pendingCards).toEqual([]);
    // The model saw PvE from the request and the account's sign-in.
    expect(modelRequests[0].messages[1].content).toContain("Mode: PvE");
    expect(modelRequests[0].messages[1].content).toContain("Signed-in account active");

    // A reload shows the chat.
    const saved = await state();
    expect(saved.messages.map((message) => [message.role, message.content])).toEqual([
      ["user", "What builds do I have?"],
      ["assistant", "One build on file: Shared M4."],
    ]);
    expect(saved.quota.remainingDaily).toBe(49);

    // The next turn starts from the saved context.
    script = [{ text: "Still one." }];
    await events(await chat("And now?"));
    const context = modelRequests.at(-1)!.messages.filter((message) => message.role !== "system");
    expect(context.map((message) => message.role)).toEqual(["user", "assistant", "tool", "assistant", "user"]);
    expect(context[0].content).toBe("What builds do I have?");
    expect(context.at(-1)!.content).toBe("And now?");
    expect((await state()).messages).toHaveLength(4);
  });

  it("gives the turn back when the model fails before replying, and saves nothing", async () => {
    script = [{ status: 400 }];
    const stream = await events(await chat("hello"));
    expect(stream).toHaveLength(1);
    expect(stream[0]).toMatchObject({ type: "error", code: "upstream_unavailable", quota: { remainingDaily: 50 } });
    const after = await state();
    expect(after.messages).toEqual([]);
    expect(after.quota.remainingDaily).toBe(50);
    // The lock was released: another turn runs.
    script = [{ text: "Copy." }];
    expect((await events(await chat("hello again"))).at(-1)!.type).toBe("done");
  });

  it("answers 429 with Retry-After once the minute's turns are used", async () => {
    vi.stubEnv("KNIGHT_RATE_PER_MIN", "1");
    script = [{ text: "Copy." }];
    expect((await events(await chat("one"))).at(-1)!.type).toBe("done");
    const refused = await chat("two");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await refused.json()) as { error: { code: string }; quota: { remainingDaily: number; retryAfterSec: number } };
    expect(body.error.code).toBe("rate_limited");
    expect(body.quota.remainingDaily).toBe(49);
    expect(body.quota.retryAfterSec).toBeGreaterThan(0);
  });

  it("answers 429 at the daily limit, and New Chat doesn't reset it", async () => {
    vi.stubEnv("KNIGHT_DAILY_LIMIT", "1");
    script = [{ text: "Copy." }];
    await events(await chat("one"));
    const cleared = await call("DELETE", "/api/knight");
    expect(cleared.status).toBe(200);
    expect((await cleared.json()) as KnightClearResponse).toMatchObject({ cleared: true, quota: { remainingDaily: 0 } });
    const refused = await chat("two");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await refused.json()) as { error: { details: { reason: string } } }).error.details.reason).toBe("daily");
  });

  it("answers 409 while another turn holds the lock", async () => {
    const lock = await userObject(durable.env, USER_ID).acquireKnightLock(60_000);
    expect(lock.acquired).toBe(true);
    const response = await chat("hello");
    expect(response.status).toBe(409);
    // Nothing was charged.
    expect((await state()).quota.remainingDaily).toBe(50);
  });
});

describe("confirmation cards", () => {
  async function stageDelete() {
    const id = await saveBuild();
    script = [{ toolCalls: [{ name: "library", args: { action: "delete", name: "Shared M4" } }] }, { text: "Delete is waiting on your card." }];
    const stream = await events(await chat("Delete my Shared M4 build"));
    const done = stream.at(-1) as Extract<KnightSseEvent, { type: "done" }>;
    expect(done.type).toBe("done");
    expect(done.pendingCards).toHaveLength(1);
    const card = done.pendingCards[0];
    expect(card).toMatchObject({ toolName: "delete_from_library", status: "pending", targetLabel: "Shared M4" });
    // The browser never sees the call's arguments.
    expect(card).not.toHaveProperty("args");
    expect(JSON.stringify(stream)).not.toContain(id);
    expect(done.message.cards?.[0].actionId).toBe(card.actionId);
    return { id, card };
  }

  const builds = async () => (await userObject(durable.env, USER_ID).library()).records.filter((record) => record.kind === "build");

  it("Accept runs the staged delete once, and the result is saved", async () => {
    const { card } = await stageDelete();
    expect(await builds()).toHaveLength(1);
    expect((await state()).pendingCards.map((entry) => entry.actionId)).toEqual([card.actionId]);

    const response = await call("POST", "/api/knight/confirm", { body: { actionId: card.actionId, decision: "accept" } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as KnightConfirmResponse;
    expect(body).toMatchObject({ actionId: card.actionId, status: "executed", pendingCards: [] });
    expect(body.systemMessage).toMatchObject({ role: "system" });
    expect(await builds()).toHaveLength(0);

    // A second click (another tab) does nothing.
    const again = (await (await call("POST", "/api/knight/confirm", { body: { actionId: card.actionId, decision: "accept" } })).json()) as KnightConfirmResponse;
    expect(again.status).toBe("already_settled");
    expect(again.systemMessage).toBeUndefined();

    const saved = await state();
    expect(saved.pendingCards).toEqual([]);
    expect(saved.messages.map((message) => message.role)).toEqual(["user", "assistant", "system"]);
    expect(saved.messages[1].cards?.[0]).toMatchObject({ actionId: card.actionId, status: "executed" });
    expect(saved.messages[2].content).toBe(body.summary);
  });

  it("Deny changes nothing and marks the card cancelled", async () => {
    const { card } = await stageDelete();
    const body = (await (await call("POST", "/api/knight/confirm", { body: { actionId: card.actionId, decision: "deny" } })).json()) as KnightConfirmResponse;
    expect(body).toMatchObject({ status: "cancelled", pendingCards: [] });
    expect(await builds()).toHaveLength(1);
    const saved = await state();
    expect(saved.messages[1].cards?.[0].status).toBe("cancelled");
    expect(saved.messages.at(-1)).toMatchObject({ role: "system", content: body.summary });
  });

  it("another user can't resolve the card, and an unknown card is not_found", async () => {
    const { card } = await stageDelete();
    const other = (await (await call("POST", "/api/knight/confirm", { user: "someone-else", body: { actionId: card.actionId, decision: "accept" } })).json()) as KnightConfirmResponse;
    expect(other.status).toBe("not_found");
    expect(await builds()).toHaveLength(1);
    const unknown = (await (await call("POST", "/api/knight/confirm", { body: { actionId: "act_missing", decision: "accept" } })).json()) as KnightConfirmResponse;
    expect(unknown.status).toBe("not_found");
    expect((await call("POST", "/api/knight/confirm", { body: { actionId: card.actionId, decision: "maybe" } })).status).toBe(400);
  });

  it("New Chat clears the chat and its pending cards, keeping the day's count", async () => {
    const { card } = await stageDelete();
    const response = await call("DELETE", "/api/knight");
    expect(response.status).toBe(200);
    expect((await response.json()) as KnightClearResponse).toMatchObject({ cleared: true, quota: { remainingDaily: 49 } });
    const saved = await state();
    expect(saved.messages).toEqual([]);
    expect(saved.pendingCards).toEqual([]);
    expect(saved.quota.remainingDaily).toBe(49);
    const late = (await (await call("POST", "/api/knight/confirm", { body: { actionId: card.actionId, decision: "accept" } })).json()) as KnightConfirmResponse;
    expect(late.status).toBe("not_found");
    expect(await builds()).toHaveLength(1);
  });
});

describe("saved session", () => {
  const site = "https://www.eft-toolset.com";
  const noop = async () => ({});
  const store = { put: async () => undefined, get: async () => undefined, settle: async () => false, list: async () => [] };

  it("restores link placeholders under the same keys, and trusted links", () => {
    const first = restoreSession(null, { gameMode: "regular", mcp: noop, store, owner: USER_ID });
    const build = `${site}/gun-builder/share/m4#b=${"Q".repeat(300)}`;
    const plan = `${site}/maps/share/customs#p=${"P".repeat(300)}`;
    const build2 = `${site}/gun-builder/share/ak#b=${"R".repeat(300)}`;
    first.session.links.placeholder("build", build);
    first.session.links.placeholder("plan", plan);
    first.session.links.placeholder("build", build2);
    first.session.links.trust(`${site}/item/salewa`);
    const saved = serializeSession(first.session, [{ role: "user", content: "hi" }], []);
    const restored = restoreSession(JSON.parse(JSON.stringify(saved)), { gameMode: "regular", mcp: noop, store, owner: USER_ID });
    expect([...restored.session.links.links.entries()]).toEqual([...first.session.links.links.entries()]);
    expect(restored.session.links.trusted.has(`${site}/item/salewa`)).toBe(true);
    // A new link continues the numbering.
    expect(restored.session.links.placeholder("build", `${site}/gun-builder/share/x#b=1`)).toBe("{{build_link_3}}");
  });

  it("drops earlier turns' tool traffic and trims whole turns to the limits", () => {
    const toolTurn = (n: number): ChatMessage[] => [
      { role: "user", content: `q${n}` },
      { role: "assistant", content: null, tool_calls: [{ id: `c${n}`, type: "function", function: { name: "get_item", arguments: "{}" } }] },
      { role: "tool", tool_call_id: `c${n}`, content: "x".repeat(100) },
      { role: "assistant", content: `a${n}` },
    ];
    const two = trimContext([...toolTurn(1), ...toolTurn(2)]);
    expect(two.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant", "tool", "assistant"]);
    const many = trimContext(Array.from({ length: 15 }, (_, index) => toolTurn(index)).flat());
    expect(many.length).toBeLessThanOrEqual(CONTEXT_MAX_MESSAGES);
    expect(many[0].role).toBe("user");
    expect(many.at(-1)).toEqual({ role: "assistant", content: "a14" });
    const big = trimContext(Array.from({ length: 6 }, (_, index) => [{ role: "user" as const, content: "y".repeat(20_000) }, { role: "assistant" as const, content: `a${index}` }]).flat());
    expect(new TextEncoder().encode(JSON.stringify(big)).length).toBeLessThanOrEqual(CONTEXT_MAX_BYTES);
    expect(big.at(-1)).toEqual({ role: "assistant", content: "a5" });
    // Trimmed history stays the same into the next turn (cache-friendly) up to the last turn's
    // question; that turn then keeps only its reply.
    const lastQuestion = many.findIndex((message) => message.role === "user" && message.content === "q14");
    const next = trimContext([...many, { role: "user", content: "again" }, { role: "assistant", content: "ok" }]);
    expect(next.slice(0, lastQuestion + 1)).toEqual(many.slice(0, lastQuestion + 1));
    expect(next[lastQuestion + 1]).toEqual({ role: "assistant", content: "a14" });
  });
});
