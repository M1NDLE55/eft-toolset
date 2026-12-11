// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpPost as POST } from "./mcp-post";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { setPlatform } from "@/app/lib/server/platform";
import { ERROR_META_KEY, runTool, type ToolContext } from "@/app/lib/mcp/context";
import { questToolHandlers, resolveQuest } from "@/app/lib/mcp/quest-tools";
import type { QuestList, QuestSummary } from "@/app/lib/quests/types";
import { questNameKey } from "@/app/lib/search/quest-name";
import {
  getQuestInput,
  getQuestOutput,
  getQuestProgressInput,
  getQuestProgressOutput,
  listQuestsInput,
  listQuestsOutput,
  QUEST_TOOL_GROUP,
  resetQuestProgressInput,
  resetQuestProgressOutput,
  updateQuestProgressInput,
  updateQuestProgressOutput,
  type QuestToolName,
} from "@/app/lib/mcp/quest-schemas";
import { readAccountQuestProgress, writeQuestProgress } from "@/app/lib/quests/account-progress";
import type { Mutation } from "@/app/lib/sharing/types";
import { createQuestFixtures } from "./fixtures/tarkov";
import { durableEnv } from "./helpers/durable-env";

const USER = "user_dev_knight";

const SPECS: Record<QuestToolName, [z.ZodRawShape, z.ZodType]> = {
  list_quests: [listQuestsInput, listQuestsOutput],
  get_quest: [getQuestInput, getQuestOutput],
  get_quest_progress: [getQuestProgressInput, getQuestProgressOutput],
  update_quest_progress: [updateQuestProgressInput, updateQuestProgressOutput],
  reset_quest_progress: [resetQuestProgressInput, resetQuestProgressOutput],
};

let durable: ReturnType<typeof durableEnv>;

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  const fixtures = createQuestFixtures();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const resource = new URL(String(input)).pathname.split("/").pop()!;
    const fixture = fixtures[resource];
    if (!fixture) return new Response("missing", { status: 404 });
    return new Response(JSON.stringify(fixture), { status: 200 });
  });
  durable = durableEnv();
  setPlatform({ durable: durable.env as never });
});

afterEach(() => {
  setPlatform();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Runs the quest tools as the server does (runTool), checking arguments and results against their schemas. */
function caller(userId?: string) {
  const context: ToolContext = { origin: "http://localhost", signal: new AbortController().signal, requestId: "test", ...(userId ? { userId } : {}) };
  const handlers = questToolHandlers(context) as Record<QuestToolName, (args: unknown, call: { read: <T>(work: () => Promise<T>) => Promise<T> }) => Promise<object>>;
  const run = (name: QuestToolName, args: Record<string, unknown>) => {
    const [input] = SPECS[name];
    const parsed = z.object(input).parse(args);
    return runTool(context, { tool: name }, (read) => handlers[name](parsed, { read }));
  };
  return {
    async call<T = Record<string, unknown>>(name: QuestToolName, args: Record<string, unknown> = {}): Promise<T> {
      const result = await run(name, args);
      if (result.isError) throw new Error((result.content as { text: string }[])[0].text);
      SPECS[name][1].parse(result.structuredContent);
      return result.structuredContent as T;
    },
    async fail(name: QuestToolName, args: Record<string, unknown> = {}) {
      const result = await run(name, args);
      expect(result.isError, `${name} should fail`).toBe(true);
      return { message: (result.content as { text: string }[])[0].text, error: (result._meta as Record<string, { code: string }>)[ERROR_META_KEY] };
    },
  };
}

type QuestRow = { id: string; name: string; state?: string };
const names = (rows: { name: string }[] | undefined) => (rows ?? []).map((row) => row.name).sort();

describe("catalog entries", () => {
  it("lists the five quest tools, the progress tools for signed-in users only", () => {
    expect(QUEST_TOOL_GROUP.tools.map((tool) => tool.name)).toEqual(Object.keys(SPECS));
    expect(QUEST_TOOL_GROUP.tools.filter((tool) => "signIn" in tool).map((tool) => tool.name)).toEqual(["get_quest_progress", "update_quest_progress", "reset_quest_progress"]);
  });
});

describe("list_quests", () => {
  it("lists and filters quests signed out, without state", async () => {
    const anonymous = caller();
    const all = await anonymous.call<{ total: number; quests: QuestRow[]; progressKnown?: boolean }>("list_quests");
    expect(names(all.quests)).toEqual(["Checking", "Debut", "Patrol", "Shootout", "Test Task"]);
    expect(all.quests.every((quest) => quest.state === undefined)).toBe(true);
    expect(all.progressKnown).toBeUndefined();
    expect(all.quests.find((quest) => quest.name === "Debut")).toMatchObject({ id: "qa1", trader: "Tester", minLevel: 1, kappa: true, maps: ["Factory"], url: "http://localhost/quests/debut" });

    expect(names((await anonymous.call<{ quests: QuestRow[] }>("list_quests", { kappa: true })).quests)).toEqual(["Debut", "Shootout"]);
    expect(names((await anonymous.call<{ quests: QuestRow[] }>("list_quests", { query: "test mod" })).quests)).toEqual(["Checking", "Debut"]);
    expect(names((await anonymous.call<{ quests: QuestRow[] }>("list_quests", { map: "factory" })).quests)).toContain("Shootout");
    expect((await anonymous.call<{ total: number }>("list_quests", { trader: "tester" })).total).toBe(5);
    const page = await anonymous.call<{ quests: QuestRow[]; nextOffset: number | null }>("list_quests", { limit: 2 });
    expect(page.quests).toHaveLength(2);
    expect(page.nextOffset).toBe(2);
    expect((await anonymous.fail("list_quests", { trader: "Nobody" })).message).toMatch(/Unknown trader.*Tester/);
    expect((await anonymous.fail("list_quests", { state: "available" })).error.code).toBe("invalid_input");
  });

  it("adds each quest's state for a signed-in user and filters by it", async () => {
    const knight = caller(USER);
    const before = await knight.call<{ quests: QuestRow[]; progressKnown: boolean }>("list_quests");
    expect(before.progressKnown).toBe(false);
    expect(Object.fromEntries(before.quests.map((quest) => [quest.name, quest.state]))).toMatchObject({ Debut: "available", Checking: "locked", Shootout: "locked" });
    await knight.call("update_quest_progress", { ops: [{ op: "complete", quest: "Debut" }] });
    const available = await knight.call<{ quests: QuestRow[]; progressKnown: boolean }>("list_quests", { state: "available" });
    expect(available.progressKnown).toBe(true);
    expect(names(available.quests)).toEqual(["Checking", "Patrol", "Test Task"]);
  });
});

describe("get_quest", () => {
  it("returns objectives with ids, maps, items, keys, locations and rewards", async () => {
    const anonymous = caller();
    const debut = await anonymous.call<Record<string, unknown> & { objectives: Record<string, unknown>[] }>("get_quest", { quest: "debut" });
    expect(debut).toMatchObject({
      id: "qa1",
      name: "Debut",
      url: "http://localhost/quests/debut",
      trader: "Tester",
      kappa: true,
      maps: ["Factory"],
      neededItems: [{ id: "mod", name: "Test Mod", count: 2, foundInRaid: true, objectives: ["oa2", "oa1"] }],
      keys: [{ map: "Factory", keys: ["Test Key"] }],
      rewards: ["1× Reward", "Tester standing +0.01"],
      unlocks: expect.arrayContaining([{ id: "qb2", name: "Checking", status: ["complete"] }]),
    });
    expect(debut.objectives.map((objective) => objective.id)).toEqual(["oa1", "oa2"]);
    expect(debut.objectives[0]).toMatchObject({ description: "Find Test Mod in raid", count: 2, foundInRaid: true, maps: ["Factory"], items: ["Test Mod"] });
    expect(debut.objectives[0].done).toBeUndefined();
    expect(debut.state).toBeUndefined();

    const shootout = await anonymous.call<{ id: string; requires: unknown; objectives: Record<string, unknown>[] }>("get_quest", { quest: "http://localhost/quests/shootout" });
    expect(shootout.id).toBe("qc3");
    expect(shootout.requires).toEqual([{ id: "qb2", name: "Checking", status: ["complete"] }]);
    expect(shootout.objectives[0].locations).toEqual([{ map: "factory", x: 10, z: -20.1, y: 1 }]);
    expect((await anonymous.call<{ id: string }>("get_quest", { quest: "qb2" })).id).toBe("qb2");
    expect((await anonymous.fail("get_quest", { quest: "No Such Quest" })).message).toMatch(/No quest matches/);
  });

  it("adds state and done per objective for a signed-in user", async () => {
    const knight = caller(USER);
    await knight.call("update_quest_progress", { ops: [{ op: "tick_objective", objective: "oa1" }] });
    const debut = await knight.call<{ state: string; progressKnown: boolean; objectives: { id: string; done: boolean }[] }>("get_quest", { quest: "Debut" });
    expect(debut.state).toBe("available");
    expect(debut.progressKnown).toBe(true);
    expect(debut.objectives.map((objective) => [objective.id, objective.done])).toEqual([
      ["oa1", true],
      ["oa2", false],
    ]);
    const shootout = await knight.call<{ state: string; missing: string[] }>("get_quest", { quest: "Shootout" });
    expect(shootout).toMatchObject({ state: "locked", missing: ["Checking"] });
  });
});

describe("get_quest_progress", () => {
  it("summarises progress, Kappa, available quests and items still needed", async () => {
    const knight = caller(USER);
    const empty = await knight.call<Record<string, unknown> & { itemsNeeded: { id: string; foundInRaid: number; other: number; quests: string[] }[] }>("get_quest_progress", { includeItemsNeeded: true });
    expect(empty).toMatchObject({ progressKnown: false, level: null, faction: null, completedCount: 0, objectivesDoneCount: 0, kappa: { completed: 0, total: 2 } });
    expect(names(empty.availableQuests as QuestRow[])).toEqual(["Debut", "Test Task"]);
    expect(empty.itemsNeeded).toEqual([
      expect.objectContaining({ id: "mod", name: "Test Mod", foundInRaid: 5, other: 0, quests: ["Debut", "Checking"] }),
      expect.objectContaining({ id: "weapon", foundInRaid: 0, other: 1, quests: ["Checking"] }),
    ]);

    await knight.call("update_quest_progress", { ops: [{ op: "complete", quest: "Shootout" }, { op: "set_level", level: 20 }] });
    const after = await knight.call<Record<string, unknown>>("get_quest_progress");
    expect(after).toMatchObject({ progressKnown: true, level: 20, completedCount: 3, counts: { completed: 3, available: 2, locked: 0, failed: 0 }, kappa: { completed: 2, total: 2 } });
    expect(after.itemsNeeded).toBeUndefined();
  });

  it("needs a signed-in user", async () => {
    expect((await caller().fail("get_quest_progress")).error.code).toBe("forbidden");
    expect((await caller().fail("update_quest_progress", { ops: [{ op: "complete", quest: "Debut" }] })).error.code).toBe("forbidden");
    expect((await caller().fail("reset_quest_progress", { gameMode: "regular", confirm: true })).error.code).toBe("forbidden");
  });
});

describe("update_quest_progress", () => {
  it("completes a quest with its prerequisites, and uncompletes it listing what depended on it", async () => {
    const knight = caller(USER);
    const completed = await knight.call<{ changed: boolean; added: QuestRow[]; completedCount: number }>("update_quest_progress", { ops: [{ op: "complete", quest: "Shootout" }] });
    expect(completed.changed).toBe(true);
    expect(names(completed.added)).toEqual(["Checking", "Debut", "Shootout"]);
    expect(completed.completedCount).toBe(3);

    const again = await knight.call<{ changed: boolean; added?: unknown }>("update_quest_progress", { ops: [{ op: "complete", quest: "qc3" }] });
    expect(again).toMatchObject({ changed: false });
    expect(again.added).toBeUndefined();

    const undone = await knight.call<{ removed: QuestRow[]; completedDependents: QuestRow[]; note: string; completedCount: number }>("update_quest_progress", { ops: [{ op: "uncomplete", quest: "Debut" }] });
    expect(names(undone.removed)).toEqual(["Debut"]);
    expect(names(undone.completedDependents)).toEqual(["Checking", "Shootout"]);
    expect(undone.completedCount).toBe(2);
    expect((await readAccountQuestProgress(durable.env, USER, "regular")).progress.completed.sort()).toEqual(["qb2", "qc3"]);
  });

  it("leaves out the other faction's prerequisites once a faction is set", async () => {
    const knight = caller(USER);
    const result = await knight.call<{ added: QuestRow[]; faction: string }>("update_quest_progress", { ops: [{ op: "set_faction", faction: "BEAR" }, { op: "complete", quest: "Patrol" }] });
    // Patrol itself is USEC-only but asked for; its prerequisite Debut is for everyone.
    expect(names(result.added)).toEqual(["Debut", "Patrol"]);
    expect(result.faction).toBe("BEAR");
  });

  it("ticks and unticks objectives, and sets level and faction", async () => {
    const knight = caller(USER);
    const ticked = await knight.call<{ objectivesDoneCount: number }>("update_quest_progress", { ops: [{ op: "tick_objective", objective: "oa1" }, { op: "tick_objective", objective: "ob4" }] });
    expect(ticked.objectivesDoneCount).toBe(2);
    const unticked = await knight.call<{ objectivesDoneCount: number; level: number; faction: string }>("update_quest_progress", {
      ops: [{ op: "untick_objective", objective: "oa1" }, { op: "set_level", level: 42 }, { op: "set_faction", faction: "USEC" }],
    });
    expect(unticked).toMatchObject({ objectivesDoneCount: 1, level: 42, faction: "USEC" });
    expect((await readAccountQuestProgress(durable.env, USER, "regular")).progress).toEqual({ completed: [], objectives: ["ob4"], level: 42, faction: "USEC" });
    const cleared = await knight.call<{ level: number | null; faction: string | null }>("update_quest_progress", { ops: [{ op: "set_level", level: null }, { op: "set_faction", faction: null }] });
    expect(cleared).toMatchObject({ level: null, faction: null });

    expect((await knight.fail("update_quest_progress", { ops: [{ op: "tick_objective", objective: "nope" }] })).message).toMatch(/no quest has objective nope/);
    expect((await knight.fail("update_quest_progress", { ops: [{ op: "complete", quest: "Nothing Like It" }] })).message).toMatch(/No quest matches/);
    expect(() => z.object(updateQuestProgressInput).parse({ ops: [{ op: "complete" }] })).toThrow(/complete needs quest/);
  });

  it("writes only the settings that changed, in the browser's bucket layout", async () => {
    const knight = caller(USER);
    const raw = durable.USER.raw(USER);
    const apply = vi.spyOn(raw, "applyMutations");
    await knight.call("update_quest_progress", { ops: [{ op: "complete", quest: "Debut" }] });
    const sent = apply.mock.calls[0][0] as Mutation[];
    expect(sent.map((mutation) => mutation.id)).toEqual(["quest-progress:regular-1"]);
    expect(sent[0]).toMatchObject({ kind: "setting", op: "patch", baseVersion: 0, patch: { value: { c: ["qa1"], o: [] } } });
    await knight.call("update_quest_progress", { ops: [{ op: "set_level", level: 3 }] });
    expect((apply.mock.calls[1][0] as Mutation[]).map((mutation) => mutation.id)).toEqual(["quest-progress:regular"]);
    expect(raw.settingsWithPrefix("quest-progress:regular").map((record) => record.id)).toEqual(["quest-progress:regular", "quest-progress:regular-1"]);
  });

  it("re-reads and re-applies once after a conflicting write from another device", async () => {
    const raw = durable.USER.raw(USER);
    const original = raw.applyMutations.bind(raw);
    let calls = 0;
    vi.spyOn(raw, "applyMutations").mockImplementation(async (mutations, origin) => {
      calls += 1;
      if (calls === 1) {
        // Another device ticks an objective in the same bucket between the tool's read and write.
        await original([{ mutationId: "other-device", kind: "setting", op: "patch", id: "quest-progress:regular-1", baseVersion: 0, patch: { value: { c: [], o: ["oa1"] }, changedAt: 1 } }]);
      }
      return original(mutations, origin);
    });
    const result = await caller(USER).call<{ added: QuestRow[] }>("update_quest_progress", { ops: [{ op: "complete", quest: "Debut" }] });
    expect(names(result.added)).toEqual(["Debut"]);
    // The tool's first write (a conflict) and its retry.
    expect(calls).toBe(2);
    const progress = (await readAccountQuestProgress(durable.env, USER, "regular")).progress;
    expect(progress).toMatchObject({ completed: ["qa1"], objectives: ["oa1"] });
  });

  it("reports a conflict when the retry clashes too", async () => {
    const raw = durable.USER.raw(USER);
    const original = raw.applyMutations.bind(raw);
    let tick = 0;
    vi.spyOn(raw, "applyMutations").mockImplementation(async (mutations, origin) => {
      if (origin === "mcp") {
        tick += 1;
        const record = raw.record("setting", "quest-progress:regular-1");
        await original([{ mutationId: `other-${tick}`, kind: "setting", op: "patch", id: "quest-progress:regular-1", baseVersion: record?.version ?? 0, patch: { value: { c: [], o: [`x${tick}1`] }, changedAt: tick } }]);
      }
      return original(mutations, origin);
    });
    const failed = await caller(USER).fail("update_quest_progress", { ops: [{ op: "complete", quest: "Debut" }] });
    expect(failed.error.code).toBe("conflict");
    expect(tick).toBe(2);
  });

  it("keeps each game mode's progress apart", async () => {
    const knight = caller(USER);
    await knight.call("update_quest_progress", { gameMode: "pve", ops: [{ op: "complete", quest: "Checking" }, { op: "set_level", level: 30 }] });
    await knight.call("update_quest_progress", { gameMode: "pvp-season", ops: [{ op: "tick_objective", objective: "oa1" }] });
    const pve = await knight.call<{ completedCount: number; level: number }>("get_quest_progress", { gameMode: "pve" });
    expect(pve).toMatchObject({ progressKnown: true, completedCount: 2, level: 30 });
    expect(await knight.call("get_quest_progress", { gameMode: "regular" })).toMatchObject({ progressKnown: false, completedCount: 0, level: null });
    expect(await knight.call("get_quest_progress", { gameMode: "pvp-season" })).toMatchObject({ progressKnown: true, completedCount: 0, objectivesDoneCount: 1 });
    // Each mode's prefix reads only its own keys ("pve" isn't a prefix of "pvp-season").
    const raw = durable.USER.raw(USER);
    expect(raw.settingsWithPrefix("quest-progress:pve").every((record) => /^quest-progress:pve(-|$)/.test(record.id))).toBe(true);
    expect(raw.settingsWithPrefix("quest-progress:pvp-season").map((record) => record.id)).toEqual(["quest-progress:pvp-season-1"]);
  });

  it("matches a prefix literally, not as a LIKE pattern", async () => {
    await writeQuestProgress(durable.env, USER, "regular", (progress) => ({ ...progress, completed: ["qa1"] }));
    const raw = durable.USER.raw(USER);
    expect(raw.settingsWithPrefix("quest_progress:")).toEqual([]);
    expect(raw.settingsWithPrefix("quest-progress:%")).toEqual([]);
    expect(raw.settingsWithPrefix("QUEST-PROGRESS:")).toEqual([]);
    expect(raw.settingsWithPrefix("quest-progress:")).toHaveLength(1);
  });
});

describe("reset_quest_progress", () => {
  it("clears one game mode's progress and leaves the others", async () => {
    const knight = caller(USER);
    await knight.call("update_quest_progress", { ops: [{ op: "complete", quest: "Shootout" }, { op: "tick_objective", objective: "oa1" }, { op: "set_level", level: 9 }] });
    await knight.call("update_quest_progress", { gameMode: "pve", ops: [{ op: "complete", quest: "Debut" }] });
    expect(() => z.object(resetQuestProgressInput).parse({ confirm: true })).toThrow();
    expect(() => z.object(resetQuestProgressInput).parse({ gameMode: "regular" })).toThrow();
    const reset = await knight.call("reset_quest_progress", { gameMode: "regular", confirm: true });
    expect(reset).toEqual({ gameMode: "regular", done: true, cleared: { completed: 3, objectives: 1 } });
    expect((await readAccountQuestProgress(durable.env, USER, "regular")).progress).toEqual({ completed: [], objectives: [], level: null, faction: null });
    expect((await readAccountQuestProgress(durable.env, USER, "pve")).progress.completed).toEqual(["qa1"]);
  });
});

/** An MCP client on the real route: signed in as a local test user ("Bearer dev:<name>", development only), or signed out. */
async function agent(name?: string) {
  vi.stubEnv("DEV_AUTH", "1");
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (async (url: string | URL, init?: RequestInit) => POST(new Request(url, init))) as typeof fetch,
    requestInit: { headers: { ...(name ? { Authorization: `Bearer dev:${name}` } : {}), "User-Agent": "Knight/1.0" } },
  });
  const client = new Client({ name: "Knight", version: "1" });
  await client.connect(transport);
  return {
    client,
    async call<T = Record<string, unknown>>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
      const result = await client.callTool({ name: tool, arguments: args });
      if (result.isError) throw new Error((result.content as { text: string }[])[0].text);
      return result.structuredContent as T;
    },
    async fail(tool: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name: tool, arguments: args });
      expect(result.isError, `${tool} should fail`).toBe(true);
      return { message: (result.content as { text: string }[])[0].text, error: (result._meta as Record<string, { code: string }> | undefined)?.[ERROR_META_KEY] };
    },
  };
}

describe("through the MCP route", () => {
  it("lists the quest tools, the progress tools only signed in", async () => {
    const signedIn = (await (await agent("knight")).client.listTools()).tools.map((tool) => tool.name);
    expect(signedIn).toEqual(expect.arrayContaining(Object.keys(SPECS)));
    const signedOut = (await (await agent()).client.listTools()).tools.map((tool) => tool.name);
    expect(signedOut).toEqual(expect.arrayContaining(["list_quests", "get_quest"]));
    expect(signedOut).not.toContain("get_quest_progress");
    expect(signedOut).not.toContain("update_quest_progress");
    expect(signedOut).not.toContain("reset_quest_progress");
  });

  it("reads, updates and resets a signed-in user's quest progress", async () => {
    const knight = await agent("knight");
    expect(await knight.call("get_quest_progress")).toMatchObject({ gameMode: "regular", progressKnown: false, completedCount: 0 });

    const completed = await knight.call<{ added: QuestRow[]; completedCount: number }>("update_quest_progress", {
      ops: [{ op: "complete", quest: "Shootout" }, { op: "tick_objective", objective: "ob4" }, { op: "set_level", level: 15 }],
    });
    expect(names(completed.added)).toEqual(["Checking", "Debut", "Shootout"]);
    expect(completed.completedCount).toBe(3);
    expect(await knight.call("get_quest", { quest: "Shootout" })).toMatchObject({ id: "qc3", state: "completed" });
    expect(names((await knight.call<{ quests: QuestRow[] }>("list_quests", { state: "completed" })).quests)).toEqual(["Checking", "Debut", "Shootout"]);
    expect(await knight.call("get_quest_progress")).toMatchObject({ progressKnown: true, level: 15, completedCount: 3, objectivesDoneCount: 1 });
    expect((await readAccountQuestProgress(durable.env, USER, "regular")).progress).toMatchObject({ level: 15, objectives: ["ob4"] });

    // The route checks arguments against the published schema before the tool runs.
    expect((await knight.fail("update_quest_progress", { ops: [{ op: "complete" }] })).message).toMatch(/complete needs quest/);
    expect((await knight.fail("reset_quest_progress", { gameMode: "regular" })).message).toMatch(/Input validation error/);

    expect(await knight.call("reset_quest_progress", { gameMode: "regular", confirm: true })).toEqual({ gameMode: "regular", done: true, cleared: { completed: 3, objectives: 1 } });
    expect(await knight.call("get_quest_progress")).toMatchObject({ completedCount: 0, level: null });
  });

  it("answers list_quests signed out, and refuses the progress tools", async () => {
    const anonymous = await agent();
    const all = await anonymous.call<{ quests: QuestRow[] }>("list_quests", { kappa: true });
    expect(names(all.quests)).toEqual(["Debut", "Shootout"]);
    expect(all.quests.every((quest) => quest.state === undefined)).toBe(true);
    expect((await anonymous.fail("update_quest_progress", { ops: [{ op: "complete", quest: "Debut" }] })).error?.code).toBe("forbidden");
  });
});

describe("quest names with hyphens, punctuation and part numbers", () => {
  const quest = (id: string, name: string, faction: QuestSummary["faction"] = null) => ({ id, name, slug: id, faction, requires: [] }) as unknown as QuestSummary;
  const list = {
    quests: [
      quest("c1", "Chemical - Part 1"),
      quest("c2", "Chemical - Part 2"),
      quest("c3", "Chemical - Part 3"),
      quest("c4", "Chemical - Part 4"),
      ...Array.from({ length: 13 }, (_, index) => quest(`g${index + 1}`, `Gunsmith Master - Part ${index + 1}`)),
      quest("bc", "Background Check"),
      quest("ss", "Shootout Picnic"),
    ],
    items: {},
    maps: {},
    traders: [],
  } as unknown as QuestList;
  const id = (reference: string) => resolveQuest(list, reference)?.id ?? null;

  it("reads punctuation and Pt./p. abbreviations the way the names are written", () => {
    expect(questNameKey("Chemical - Part 1")).toBe("chemical part 1");
    expect(questNameKey("Chemical Part 1")).toBe("chemical part 1");
    expect(questNameKey("Chemical: Pt. 1")).toBe("chemical part 1");
    expect(questNameKey("Chemical pt1")).toBe("chemical part 1");
    expect(questNameKey("Chemical, p.1")).toBe("chemical part 1");
    expect(questNameKey("Chemical — Part1")).toBe("chemical part 1");
    expect(questNameKey("Shootout picnic!")).toBe("shootout picnic");
  });

  it("matches \"Chemical Part 1\" to Chemical - Part 1 exactly, never to Parts 2-4", () => {
    for (const reference of ["Chemical Part 1", "chemical - part 1", "Chemical Pt. 1", "Chemical pt1", "Chemical, p.1", "Chemical – Part 1"]) expect(id(reference), reference).toBe("c1");
    expect(id("Chemical Part 3")).toBe("c3");
    expect(id("Chemical 2")).toBe("c2");
  });

  it("keeps the part number in the word-stem fallback and in partial names", () => {
    // "Gunsmith Part 1" now names Gunsmith Master - Part 1 (Parts 10-13 have other numbers).
    expect(id("Gunsmith Part 1")).toBe("g1");
    expect(id("Gunsmith Part 12")).toBe("g12");
    expect(id("Master Part 1")).toBe("g1");
    expect(id("Checking")).toBe("bc");
    expect(() => id("Chemical")).toThrow(/Several quests match "Chemical"/);
  });
});
