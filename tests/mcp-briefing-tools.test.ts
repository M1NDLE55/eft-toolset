// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpPost as POST } from "./mcp-post";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { setPlatform } from "@/app/lib/server/platform";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { planObject, userObject } from "@/app/lib/durable/access";
import { RAID_PLAN_LAYER } from "@/app/lib/maps/plan-kind";
import { bossMatches } from "@/app/lib/mcp/map-projection";
import { matchQuest, type QuestRow } from "@/app/lib/mcp/raid-planner";
import { createTarkovFixtures } from "./fixtures/tarkov";
import { writeFixtureSnapshot } from "./fixtures/wiki";
import { durableEnv } from "./helpers/durable-env";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

let durable: ReturnType<typeof durableEnv>;

/** Twelve extra quests (for the cap), and Customs and Interchange with their bosses. */
function briefingFixtures() {
  const fixtures = createTarkovFixtures() as Record<string, { data: Record<string, unknown> }>;
  const tasks = (fixtures.tasks.data.tasks as Record<string, unknown>);
  const names = fixtures.tasks_en.data as Record<string, string>;
  tasks.gunsmith = { id: "gunsmith", name: "gunsmith-name", trader: "trader", minPlayerLevel: 5, objectives: [] };
  names["gunsmith-name"] = "Gunsmith - Part 1";
  for (let index = 1; index <= 12; index += 1) {
    tasks[`extra${index}`] = { id: `extra${index}`, name: `extra${index}-name`, trader: "trader", minPlayerLevel: 1, objectives: [] };
    names[`extra${index}-name`] = `Extra Quest ${index}`;
  }
  const maps = fixtures.maps.data as { maps: Record<string, unknown>; mobs: Record<string, unknown> };
  const plainMap = (normalizedName: string, bosses: unknown[]) => ({
    normalizedName,
    players: "8-12",
    raidDuration: 40,
    extracts: [],
    transits: [],
    spawns: [],
    bosses,
    locks: [],
    lootContainers: [],
    stationaryWeapons: [],
  });
  maps.maps.customs = plainMap("customs", [
    { mob: "bossKnight", spawnChance: 0.25, spawnLocations: [{ name: "ZoneScavBase", chance: 1 }], escorts: [{ mob: "followerBigPipe", amount: [{ chance: 1, count: 1 }] }, { mob: "followerBirdEye", amount: [{ chance: 1, count: 1 }] }] },
  ]);
  maps.maps.interchange = plainMap("interchange", [{ mob: "bossKilla", spawnChance: 0.33, spawnLocations: [{ name: "ZoneCenter", chance: 1 }] }]);
  maps.mobs.bossKilla = { id: "bossKilla", name: "Killa" };
  maps.mobs.bossKnight = { id: "bossKnight", name: "Knight" };
  return fixtures;
}

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.stubEnv("DEV_AUTH", "1");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  const fixtures = briefingFixtures();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const resource = new URL(String(input)).pathname.split("/").pop()!;
    const fixture = (fixtures as Record<string, unknown>)[resource];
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

/** An MCP client signed in as a local test user ("Bearer dev:<name>", development only). */
async function agent(name: string) {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (async (url: string | URL, init?: RequestInit) => POST(new Request(url, init))) as typeof fetch,
    requestInit: { headers: { Authorization: `Bearer dev:${name}`, "User-Agent": "Knight/1.0" } },
  });
  const client = new Client({ name: "Knight", version: "1" });
  await client.connect(transport);
  return {
    async call<T = Record<string, unknown>>(tool: string, args: Record<string, unknown>): Promise<T> {
      const result = await client.callTool({ name: tool, arguments: args });
      if (result.isError) throw new Error((result.content as { text: string }[])[0].text);
      return result.structuredContent as T;
    },
    async fail(tool: string, args: Record<string, unknown>) {
      const result = await client.callTool({ name: tool, arguments: args });
      expect(result.isError, `${tool} should fail`).toBe(true);
      return { message: (result.content as { text: string }[])[0].text, error: (result._meta as Record<string, { code: string }> | undefined)?.["eft-toolset/error"] };
    },
  };
}

type Quest = { id: string; name: string | null; trader: string | null };

async function layersOf(planId: string, userId = "user_dev_knight") {
  const snapshot = await planObject(durable.env, planId).snapshot(userId);
  if (!snapshot.ok) throw new Error(snapshot.error.message);
  return snapshot.value.doc.layers;
}

describe("Raid Briefings", () => {
  it("creates a briefing as a share link, keeps marker layers out of the map layers, and reads it back", async () => {
    const knight = await agent("knight");
    const created = await knight.call<{ kind: string; quests: Quest[]; layers: string[]; shareLink: string; planUrl?: string }>("create_raid_plan", {
      map: "factory",
      name: "Rifle run",
      quests: ["Test Task", "gunsmith"],
      // Marker layers given as layers are kept rather than dropped as unknown map layers.
      layers: ["extracts:pmc", RAID_PLAN_LAYER, "quest:extra1"],
    });
    expect(created.kind).toBe("raid");
    expect(created.quests).toEqual([
      { id: "extra1", name: "Extra Quest 1", trader: "Tester" },
      { id: "task", name: "Test Task", trader: "Tester" },
      { id: "gunsmith", name: "Gunsmith - Part 1", trader: "Tester" },
    ]);
    expect(created.layers).toEqual(["extracts:pmc"]);
    expect(created.planUrl).toBeUndefined();
    expect(JSON.stringify(created)).not.toMatch(/Left out layer ids/);

    const read = await knight.call<{ kind: string; quests: Quest[]; layers: string[] }>("read_raid_plan", { link: created.shareLink });
    expect(read).toMatchObject({ kind: "raid", layers: ["extracts:pmc"] });
    expect(read.quests.map((quest) => quest.id)).toEqual(["extra1", "task", "gunsmith"]);

    // Without quests or the marker, it is a sketch, as before.
    const sketch = await knight.call<{ kind: string; quests: Quest[] }>("create_raid_plan", { map: "factory", name: "Just a sketch" });
    expect(sketch).toMatchObject({ kind: "sketch", quests: [] });
  });

  it("refuses unknown and ambiguous quests, all at once", async () => {
    const knight = await agent("knight");
    const refused = await knight.fail("create_raid_plan", { map: "factory", quests: ["No Such Quest", "Extra Quest"] });
    expect(refused.message).toMatch(/quests\[0\]: No quest matches "No Such Quest"/);
    expect(refused.message).toMatch(/quests\[1\]: "Extra Quest" matches several quests/);
  });

  it("saves a briefing to /briefing/p/<id>, a sketch to /maps/p/<id>, and edits its quests live", async () => {
    const knight = await agent("knight");
    const sketch = await knight.call<{ planId: string; planUrl: string; kind: string }>("create_raid_plan", { map: "factory", name: "Sketch", save: true });
    expect(sketch.planUrl).toBe(`http://localhost/maps/p/${sketch.planId}`);
    expect(sketch.kind).toBe("sketch");

    const saved = await knight.call<{ planId: string; planUrl: string; kind: string; quests: Quest[] }>("create_raid_plan", { map: "factory", name: "Briefing", quests: ["Test Task"], save: true });
    expect(saved.planUrl).toBe(`http://localhost/briefing/p/${saved.planId}`);
    expect(saved.kind).toBe("raid");
    expect(await layersOf(saved.planId)).toEqual(expect.arrayContaining([RAID_PLAN_LAYER, "quest:task"]));

    const read = await knight.call<{ kind: string; quests: Quest[]; layers: string[]; url: string }>("read_raid_plan", { link: saved.planUrl });
    expect(read).toMatchObject({ kind: "raid", url: saved.planUrl, quests: [{ id: "task", name: "Test Task", trader: "Tester" }] });
    expect(read.layers.some((layer) => layer === RAID_PLAN_LAYER || layer.startsWith("quest:"))).toBe(false);

    // add_quest and remove_quest toggle quest:<id>; the briefing stays a briefing with none left.
    const added = await knight.call<{ quests: Quest[]; url: string }>("edit_raid_plan", { plan: saved.planId, ops: [{ op: "add_quest", quest: "Gunsmith - Part 1" }, { op: "remove_quest", quest: "task" }] });
    expect(added.quests).toEqual([{ id: "gunsmith", name: "Gunsmith - Part 1", trader: "Tester" }]);
    expect(added.url).toBe(saved.planUrl);
    const layers = await layersOf(saved.planId);
    expect(layers).toContain("quest:gunsmith");
    expect(layers).not.toContain("quest:task");

    // Adding a quest to a sketch makes it a briefing (raid:plan first).
    const converted = await knight.call<{ quests: Quest[]; url: string }>("edit_raid_plan", { plan: sketch.planId, ops: [{ op: "add_quest", quest: "Test Task" }] });
    expect(converted.url).toBe(`http://localhost/briefing/p/${sketch.planId}`);
    expect(await layersOf(sketch.planId)).toEqual(expect.arrayContaining([RAID_PLAN_LAYER, "quest:task"]));
  });

  it("holds at most twelve quests, on create and on edit", async () => {
    const knight = await agent("knight");
    const twelve = Array.from({ length: 12 }, (_, index) => `extra${index + 1}`);
    // The thirteenth is refused by the input schema, before anything is resolved.
    const tooMany = await knight.fail("create_raid_plan", { map: "factory", quests: [...twelve, "task"] });
    expect(tooMany.message).toMatch(/quests/);
    expect(tooMany.message).toMatch(/12/);

    const saved = await knight.call<{ planId: string; quests: Quest[] }>("create_raid_plan", { map: "factory", quests: twelve, save: true });
    expect(saved.quests).toHaveLength(12);
    const capped = await knight.fail("edit_raid_plan", { plan: saved.planId, ops: [{ op: "add_quest", quest: "Test Task" }] });
    expect(capped.message).toMatch(/at most 12 quests/);
    // Removing one makes room, in the same batch.
    const swapped = await knight.call<{ quests: Quest[] }>("edit_raid_plan", { plan: saved.planId, ops: [{ op: "remove_quest", quest: "extra1" }, { op: "add_quest", quest: "Test Task" }] });
    expect(swapped.quests).toHaveLength(12);
    expect(swapped.quests.map((quest) => quest.id)).toContain("task");
    expect(swapped.quests.map((quest) => quest.id)).not.toContain("extra1");
  });

  it("opens a briefing link with its kind, quests, and map layers", async () => {
    const knight = await agent("knight");
    const saved = await knight.call<{ planId: string; planUrl: string; shareLink: string }>("create_raid_plan", { map: "factory", name: "Briefing", quests: ["Test Task"], save: true });
    const account = await knight.call<{ kind: string; documentKind: string; quests: Quest[]; plan: { kind: string; layers: string[]; url: string } }>("open_link", { link: saved.planUrl });
    expect(account).toMatchObject({ kind: "raid_plan", documentKind: "raid", quests: [{ id: "task", name: "Test Task" }], plan: { kind: "raid", url: saved.planUrl } });
    expect(account.plan.layers.every((layer) => layer !== RAID_PLAN_LAYER && !layer.startsWith("quest:"))).toBe(true);

    const legacy = await knight.call<{ documentKind: string; quests: Quest[]; plan: { layers: string[] } }>("open_link", { link: saved.shareLink });
    expect(legacy).toMatchObject({ documentKind: "raid", quests: [{ id: "task" }] });
    expect(legacy.plan.layers).not.toContain(RAID_PLAN_LAYER);

    const view = await knight.call<{ url: string }>("share_link", { type: "raid_plan", id: saved.planId, access: "view" });
    const shared = await knight.call<{ documentKind: string; quests: Quest[] }>("open_link", { link: view.url });
    expect(shared).toMatchObject({ documentKind: "raid", quests: [{ id: "task" }] });
  });
});

describe("account parity tools", () => {
  it("set_allow_copy turns copies off and on for a saved build and an item group", async () => {
    const knight = await agent("knight");
    const build = await knight.call<{ id: string }>("save_to_library", { type: "build", build: { weapon: "weapon" }, name: "Agent build" });
    const group = await knight.call<{ id: string }>("save_to_library", { type: "item_group", name: "Keys", items: ["Test Rifle"] });

    const off = await knight.call("set_allow_copy", { type: "build", id: build.id, allowCopy: false });
    expect(off).toMatchObject({ done: true, id: build.id, allowCopy: false, url: expect.stringContaining(`/gun-builder/${build.id}`) });
    expect(await userObject(durable.env, "user_dev_knight").record("build", build.id)).toMatchObject({ allowCopy: false });
    expect(await knight.call("set_allow_copy", { type: "build", id: build.id, allowCopy: true })).toMatchObject({ allowCopy: true });

    expect(await knight.call("set_allow_copy", { type: "item_group", id: group.id, allowCopy: false })).toMatchObject({ done: true, allowCopy: false });
    const library = await knight.call<{ itemGroups: { id: string; allowCopy: boolean }[] }>("list_library", { type: "item_group" });
    expect(library.itemGroups.find((entry) => entry.id === group.id)?.allowCopy).toBe(false);

    expect((await knight.fail("set_allow_copy", { type: "build", id: "missing", allowCopy: false })).error?.code).toBe("invalid_input");
    // Raid plans go through manage_raid_plan.
    expect((await knight.fail("set_allow_copy", { type: "raid_plan", id: build.id, allowCopy: false })).message).toMatch(/Input validation error/);
  });

  it("duplicate_raid_plan copies a briefing (as a briefing) and a sketch, like POST /api/plans/:id/copy", async () => {
    const knight = await agent("knight");
    const briefing = await knight.call<{ planId: string }>("create_raid_plan", { map: "factory", name: "Briefing", quests: ["Test Task"], save: true });
    const sketch = await knight.call<{ planId: string; planUrl: string }>("create_raid_plan", { map: "factory", name: "Sketch", save: true });

    const copy = await knight.call<{ id: string }>("duplicate_raid_plan", { plan: briefing.planId });
    expect(copy).toMatchObject({ done: true, name: "Briefing copy", copiedFrom: briefing.planId, kind: "raid", url: `http://localhost/briefing/p/${copy.id}` });
    expect(copy.id).not.toBe(briefing.planId);
    expect(await layersOf(copy.id)).toEqual(expect.arrayContaining([RAID_PLAN_LAYER, "quest:task"]));
    expect(await knight.call("read_raid_plan", { link: copy.id })).toMatchObject({ kind: "raid", quests: [{ id: "task" }] });

    const named = await knight.call<{ id: string }>("duplicate_raid_plan", { plan: sketch.planUrl, name: "Second sketch" });
    expect(named).toMatchObject({ name: "Second sketch", kind: "sketch", url: `http://localhost/maps/p/${named.id}` });

    // A member who isn't the owner needs "Allow copies".
    const invite = await knight.call<{ url: string }>("share_link", { type: "raid_plan", id: briefing.planId, access: "invite", role: "viewer" });
    const rook = await agent("rook");
    await rook.call("join_raid_plan", { invite: invite.url });
    await knight.call("manage_raid_plan", { plan: briefing.planId, action: "set_allow_copy", allowCopy: false });
    expect((await rook.fail("duplicate_raid_plan", { plan: briefing.planId })).error?.code).toBe("forbidden");
  });
});

describe("create_raid_plan: duplicates, empty loot runs, quest-only routes", () => {
  it("says when two names given are the same quest, and adds it once (m4)", async () => {
    const knight = await agent("knight");
    const created = await knight.call<{ quests: Quest[]; warnings?: string[] }>("create_raid_plan", { map: "factory", quests: ["Test Task", "Test", "Test Task"] });
    expect(created.quests.map((quest) => quest.id)).toEqual(["task"]);
    expect(created.warnings).toContain('Both "Test Task" and "Test" matched Test Task (added once).');
    // The same name twice is no news.
    expect(created.warnings?.filter((warning) => warning.startsWith("Both")).length).toBe(1);
  });

  it("doesn't save a loot run that found nothing to loot, and says why (m6)", async () => {
    const knight = await agent("knight");
    const empty = await knight.call<{ planId?: string; waypoints: number; warnings?: string[] }>("create_raid_plan", { map: "factory", auto: { loot: ["stash"] }, save: true });
    expect(empty.planId).toBeUndefined();
    expect(empty.warnings).toContainEqual(expect.stringMatching(/^Not saved: Factory has no containers of the kinds asked for \(stash\)/));
    expect(await knight.call<{ raidPlans: unknown[] }>("list_library", { type: "raid_plan" })).toMatchObject({ raidPlans: [] });
    // Loot that is there still saves.
    const crates = await knight.call<{ planId?: string; warnings?: string[] }>("create_raid_plan", { map: "factory", auto: { loot: ["crate"] }, save: true });
    expect(crates.planId).toEqual(expect.any(String));
    // A briefing with quests saves even when the loot asked for isn't on the map.
    const briefing = await knight.call<{ planId?: string }>("create_raid_plan", { map: "factory", quests: ["Test Task"], auto: { loot: ["stash"] }, save: true });
    expect(briefing.planId).toEqual(expect.any(String));
  });

  it("routes a quest-only briefing to a guaranteed extract when Knight sends an empty auto block (M2)", async () => {
    const knight = await agent("knight");
    const routed = await knight.call<{ planId?: string; kind: string; waypoints: number; auto?: { extract?: { name: string } } }>("create_raid_plan", { map: "factory", quests: ["Test Task"], auto: {}, save: true });
    expect(routed.kind).toBe("raid");
    expect(routed.planId).toEqual(expect.any(String));
    expect(routed.auto?.extract?.name).toEqual(expect.any(String));
    expect(routed.waypoints).toBeGreaterThan(0);
  });
});

describe("get_map_details boss filter", () => {
  it("says where a boss spawns when it isn't on the map asked for", async () => {
    const knight = await agent("knight");
    const customs = await knight.call<{ bosses: unknown[]; bossElsewhere: { map: string; mapName: string; url: string; bossName: string; spawnChance: number }[]; mapBosses: { name: string; spawnChance: number }[]; note: string }>("get_map_details", { map: "customs", boss: "killa" });
    expect(customs.bosses).toEqual([]);
    expect(customs.bossElsewhere).toEqual([
      { map: "interchange", mapName: "Interchange", url: "http://localhost/maps/interchange", bossName: "Killa", spawnChance: 0.33, escorts: 0 },
    ]);
    // The bosses that do spawn on Customs, with their real chances, so nothing is guessed.
    expect(customs.mapBosses).toEqual([{ name: "Knight", spawnChance: 0.25 }]);
    expect(customs.note).toBe("Killa does not spawn on Customs. Found on: Interchange (33%). Bosses on Customs: Knight 25% (mapBosses; quote only these).");

    const nowhere = await knight.call<{ bossElsewhere: unknown[]; note: string }>("get_map_details", { map: "customs", boss: "Nobody" });
    expect(nowhere.bossElsewhere).toEqual([]);
    expect(nowhere.note).toMatch(/No boss named "Nobody"/);
  });

  it("finds Knight by an escort's name, and filters the map's bosses", async () => {
    const knight = await agent("knight");
    const byEscort = await knight.call<{ bosses: { name: string; namedEscorts?: string[] }[]; bossElsewhere?: unknown; note: string }>("get_map_details", { map: "customs", boss: "Big Pipe", sections: ["extracts"] });
    expect(byEscort.bosses).toEqual([expect.objectContaining({ name: "Knight", namedEscorts: ["Big Pipe", "Birdeye"] })]);
    expect(byEscort.bossElsewhere).toBeUndefined();
    expect(byEscort.note).toMatch(/"Big Pipe" matched Knight on Customs/);

    const fromElsewhere = await knight.call<{ bossElsewhere: { map: string; bossName: string }[] }>("get_map_details", { map: "interchange", boss: "BIRDEYE" });
    expect(fromElsewhere.bossElsewhere).toEqual([expect.objectContaining({ map: "customs", bossName: "Knight" })]);

    const onMap = await knight.call<{ bosses: { name: string }[]; note?: string }>("get_map_details", { map: "factory", boss: "Reshala" });
    expect(onMap.bosses.map((boss) => boss.name)).toEqual(["Reshala"]);
    expect(onMap.note).toBeUndefined();
  });

  it("matches boss names, escorts, and aliases case-insensitively", () => {
    expect(bossMatches("Knight", "big pipe")).toBe(true);
    expect(bossMatches("Knight", "The Goons")).toBe(true);
    expect(bossMatches("Killa", "KILLA")).toBe(true);
    expect(bossMatches("Killa", "kill")).toBe(true);
    expect(bossMatches("Killa", "Tagilla")).toBe(false);
    expect(bossMatches("Tagilla", "Killa")).toBe(false);
  });
});

describe("briefing quest names with hyphens, punctuation and part numbers", () => {
  const row = (id: string, name: string, maps: string[] = ["factory"]): QuestRow => ({ id, name, slug: id, trader: "Skier", maps });
  const quests = [
    row("c1", "Chemical - Part 1"),
    row("c2", "Chemical - Part 2"),
    row("c3", "Chemical - Part 3"),
    row("c4", "Chemical - Part 4"),
    ...Array.from({ length: 13 }, (_, index) => row(`g${index + 1}`, `Gunsmith Master - Part ${index + 1}`, [])),
    row("bc", "Background Check", ["customs"]),
  ];
  const matched = (input: string) => {
    const result = matchQuest(quests, input);
    return typeof result === "string" ? result : `${result.quest.id}${result.approximate ? " ~" : ""}`;
  };

  it("matches \"Chemical Part 1\" (and Pt. 1, p.1) to Chemical - Part 1 exactly", () => {
    for (const input of ["Chemical Part 1", "Chemical - Part 1", "chemical pt. 1", "Chemical pt1", "Chemical, p.1", "Chemical — Part 1"]) expect(matched(input), input).toBe("c1");
    expect(matched("Chemical Part 4")).toBe("c4");
  });

  it("keeps numbers in stems and partial names, so Part 1 never meets Parts 10-13", () => {
    expect(matched("Gunsmith Part 1")).toBe("g1 ~");
    expect(matched("Gunsmith Part 11")).toBe("g11 ~");
    expect(matched("Master Part 1")).toBe("g1 ~");
    expect(matched("Checking")).toBe("bc ~");
    expect(matched("Chemical")).toMatch(/matches several quests/);
  });
});
