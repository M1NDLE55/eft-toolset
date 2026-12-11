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
/** This test's upstream responses, by resource; a describe's beforeEach can add to them. */
let fixtures: Record<string, unknown>;

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.stubEnv("DEV_AUTH", "1");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  fixtures = createQuestFixtures();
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

/**
 * Three more quests that take Test Rifle (not found in raid): Profit Retention (BEAR only, 30),
 * Shadow Work (USEC only, 4) and Open Market (both factions, "Any", 2). Checking takes one more.
 */
function addFactionQuests() {
  type Data = { data: Record<string, unknown> };
  const tasks = (fixtures.tasks as Data).data.tasks as Record<string, unknown>;
  const quest = (id: string, factionName: string, count: number) => ({
    id,
    name: `${id}-name`,
    normalizedName: id,
    trader: "trader",
    minPlayerLevel: 1,
    factionName,
    objectives: [{ id: `${id}-give`, type: "giveItem", description: `${id}-give-text`, items: ["weapon"], count, foundInRaid: false }],
  });
  Object.assign(tasks, { qbear: quest("qbear", "BEAR", 30), qusec: quest("qusec", "USEC", 4), qany: quest("qany", "Any", 2) });
  Object.assign((fixtures.tasks_en as Data).data, {
    "qbear-name": "Profit Retention",
    "qusec-name": "Shadow Work",
    "qany-name": "Open Market",
    "qbear-give-text": "Hand over the rifles",
    "qusec-give-text": "Hand over the rifles",
    "qany-give-text": "Hand over the rifles",
  });
}

describe("neededByYou by faction", () => {
  const rifleQuests = async () => {
    const knight = await agent();
    const rifle = (await knight.call<ItemResult>("get_item", { item: "Test Rifle" })).neededByYou!;
    return { ...rifle, names: rifle.quests.map((quest) => quest.name).sort() };
  };

  beforeEach(() => {
    addFactionQuests();
  });

  it("counts both factions' quests while no faction is set", async () => {
    await progress((current) => ({ ...current, completed: ["qa1"], faction: null }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market", "Profit Retention", "Shadow Work"]);
    expect(rifle.forQuests).toBe(1 + 30 + 4 + 2);
    expect(rifle.note).toMatch(/No faction is set, so USEC-only and BEAR-only quests both count/);
  });

  it("leaves out BEAR-only quests for a USEC player, keeping USEC and both-faction ones", async () => {
    await progress((current) => ({ ...current, faction: "USEC" }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market", "Shadow Work"]);
    expect(rifle).toMatchObject({ forQuests: 1 + 4 + 2, forHideout: 1, total: 1 + 4 + 2 + 1 });
    expect(rifle.note).toMatch(/Only USEC and both-faction quests count/);
  });

  it("leaves out USEC-only quests for a BEAR player, keeping BEAR and both-faction ones", async () => {
    await progress((current) => ({ ...current, faction: "BEAR" }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market", "Profit Retention"]);
    expect(rifle).toMatchObject({ forQuests: 1 + 30 + 2, forHideout: 1, total: 1 + 30 + 2 + 1 });
  });

  it("never lists the other faction's quests as completed ones", async () => {
    await progress((current) => ({ ...current, faction: "USEC", completed: ["qusec"] }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market"]);
    expect(rifle.completedQuests).toEqual(["Shadow Work"]);
  });
});
