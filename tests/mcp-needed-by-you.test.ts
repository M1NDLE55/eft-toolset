// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpPost as POST } from "./mcp-post";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { setPlatform } from "@/app/lib/server/platform";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { writeQuestProgress } from "@/app/lib/quests/account-progress";
import type { QuestProgress } from "@/app/lib/quests/types";
import { createQuestFixtures } from "./fixtures/tarkov";
import { writeFixtureSnapshot } from "./fixtures/wiki";
import { durableEnv } from "./helpers/durable-env";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

const USER = "user_dev_knight";
let durable: ReturnType<typeof durableEnv>;

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.stubEnv("DEV_AUTH", "1");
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

/** An MCP client, signed in as "knight" (user_dev_knight) unless signedIn is false. */
async function agent(signedIn = true) {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (async (url: string | URL, init?: RequestInit) => POST(new Request(url, init))) as typeof fetch,
    requestInit: { headers: { ...(signedIn ? { Authorization: "Bearer dev:knight" } : {}), "User-Agent": "Knight/1.0" } },
  });
  const client = new Client({ name: "Knight", version: "1" });
  await client.connect(transport);
  return {
    async call<T = Record<string, unknown>>(tool: string, args: Record<string, unknown>): Promise<T> {
      const result = await client.callTool({ name: tool, arguments: args });
      if (result.isError) throw new Error((result.content as { text: string }[])[0].text);
      return result.structuredContent as T;
    },
  };
}

interface NeededByYou {
  total: number;
  foundInRaid: number;
  forQuests: number;
  forHideout: number;
  quests: { id: string; name: string; count: number; fir: boolean }[];
  completedQuests: string[];
  progressKnown: boolean;
  note: string;
}
type Needed = { total: number; foundInRaid: number };
type ItemResult = { needed: Needed | null; neededByYou?: NeededByYou };
type PricesResult = { rows: { name: string; needed: Needed | null; neededByYou?: NeededByYou }[] };

const progress = (change: (current: QuestProgress) => QuestProgress, gameMode: "regular" | "pve" = "regular") => writeQuestProgress(durable.env, USER, gameMode, change);

describe("get_item neededByYou", () => {
  it("counts every quest while no progress is saved, and says so", async () => {
    const knight = await agent();
    const mod = await knight.call<ItemResult>("get_item", { item: "Test Mod" });
    // Debut 2 FIR + Checking 3 FIR; hideout 2 FIR + 3.
    expect(mod.neededByYou).toMatchObject({
      total: 10,
      foundInRaid: 7,
      forQuests: 5,
      forHideout: 5,
      quests: [
        { id: "qa1", name: "Debut", count: 2, fir: true },
        { id: "qb2", name: "Checking", count: 3, fir: true },
      ],
      completedQuests: [],
      progressKnown: false,
    });
    expect(mod.neededByYou!.note).toMatch(/No quest progress is saved for regular/);
    expect(mod.neededByYou!.note).toMatch(/hideout levels aren't tracked/);
  });

  it("leaves out completed quests and ticked objectives, keeps hideout counts full, and leaves needed alone", async () => {
    const anonymous = await agent(false);
    const before = await anonymous.call<ItemResult>("get_item", { item: "Test Mod" });
    await progress((current) => ({ ...current, completed: ["qa1"] }));
    const knight = await agent();
    const afterDebut = await knight.call<ItemResult>("get_item", { item: "Test Mod" });
    expect(afterDebut.needed).toEqual(before.needed);
    expect(afterDebut.neededByYou).toMatchObject({
      total: 8,
      foundInRaid: 5,
      forQuests: 3,
      forHideout: 5,
      quests: [{ id: "qb2", name: "Checking", count: 3, fir: true }],
      completedQuests: ["Debut"],
      progressKnown: true,
    });
    expect(afterDebut.neededByYou!.note).toMatch(/leave out quests completed in regular/);

    // The hand-over objective ticked: Checking no longer needs the mod.
    await progress((current) => ({ ...current, objectives: ["ob4"] }));
    const ticked = await knight.call<ItemResult>("get_item", { item: "Test Mod" });
    expect(ticked.neededByYou).toMatchObject({ total: 5, forQuests: 0, quests: [], completedQuests: ["Debut"] });
  });

  it("reads the game mode's own progress", async () => {
    await progress((current) => ({ ...current, completed: ["qa1", "qb2"] }), "pve");
    const knight = await agent();
    expect((await knight.call<ItemResult>("get_item", { item: "Test Mod" })).neededByYou).toMatchObject({ forQuests: 5, progressKnown: false });
    expect((await knight.call<ItemResult>("get_item", { item: "Test Mod", gameMode: "pve" })).neededByYou).toMatchObject({ forQuests: 0, completedQuests: ["Debut", "Checking"], progressKnown: true });
  });

  it("is left out signed out, without touching any account", async () => {
    const getByName = vi.spyOn(durable.USER, "getByName");
    const anonymous = await agent(false);
    const mod = await anonymous.call<ItemResult>("get_item", { item: "Test Mod" });
    expect(mod.needed).toMatchObject({ total: 10 });
    expect(mod).not.toHaveProperty("neededByYou");
    const prices = await anonymous.call<PricesResult>("get_item_prices", { items: ["Test Mod", "Test Rifle"] });
    expect(prices.rows.every((row) => !("neededByYou" in row))).toBe(true);
    expect(getByName).not.toHaveBeenCalled();
  });
});

describe("get_item_prices neededByYou", () => {
  it("adds each row's personal needs from one read of the progress", async () => {
    await progress((current) => ({ ...current, completed: ["qa1"] }));
    const knight = await agent();
    const settings = vi.spyOn(durable.USER.raw(USER), "settingsWithPrefix");
    const prices = await knight.call<PricesResult>("get_item_prices", { items: ["Test Mod", "Test Rifle"] });
    expect(settings).toHaveBeenCalledTimes(1);
    const byName = Object.fromEntries(prices.rows.map((row) => [row.name, row]));
    expect(byName["Test Mod"].needed).toMatchObject({ total: 10, foundInRaid: 7 });
    expect(byName["Test Mod"].neededByYou).toMatchObject({ total: 8, foundInRaid: 5, completedQuests: ["Debut"], progressKnown: true });
    // Checking (open) takes one rifle; the hideout one more.
    expect(byName["Test Rifle"].neededByYou).toMatchObject({ total: 2, foundInRaid: 0, forQuests: 1, forHideout: 1, quests: [{ id: "qb2", name: "Checking", count: 1, fir: false }], completedQuests: [] });

    await progress((current) => ({ ...current, completed: ["qa1", "qb2"] }));
    const done = await knight.call<PricesResult>("get_item_prices", { items: ["Test Rifle"] });
    expect(done.rows[0].neededByYou).toMatchObject({ total: 1, forQuests: 0, quests: [], completedQuests: ["Checking"] });
  });
});
