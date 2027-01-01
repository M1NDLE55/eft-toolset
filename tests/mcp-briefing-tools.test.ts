// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agent, setupMcp } from "./helpers/mcp";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { planObject, userObject } from "@/app/lib/durable/access";
import { RAID_PLAN_LAYER } from "@/app/lib/maps/plan-kind";
import { bossMatches } from "@/app/lib/mcp/map-projection";
import { extractVisual } from "@/app/lib/knight/visuals";
import { createTarkovFixtures } from "./fixtures/tarkov";
import { writeFixtureSnapshot } from "./fixtures/wiki";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

let durable: ReturnType<typeof setupMcp>;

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
  const plainMap = (normalizedName: string, bosses: unknown[], extra: Record<string, unknown> = {}) => ({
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
    ...extra,
  });
  const one = (mob: string, count = 1) => ({ mob, amount: [{ chance: 1, count }] });
  const bossSpawn = (zoneName: string, x: number, y: number, z: number) => ({ zoneName, sides: ["savage"], categories: ["bot", "boss"], position: { x, y, z } });
  maps.maps.customs = plainMap(
    "customs",
    [
      { mob: "bossKnight", spawnChance: 0.25, spawnLocations: [{ name: "ZoneScavBase", chance: 1 }], escorts: [one("followerBigPipe"), one("followerBirdEye")] },
      // PvE lists AI PMCs with the bosses.
      { mob: "pmcUSEC", spawnChance: 0.8, spawnLocations: [], escorts: [one("pmcUSEC")] },
      { mob: "pmcBEAR", spawnChance: 1, spawnLocations: [], escorts: [one("pmcBEAR")] },
    ],
    // A transit tarkov.dev hasn't translated yet, as Woods' to End of the Line came.
    { transits: [{ id: "101", description: "tr_customs_eol_DESC", map: "endOfTheLine", position: { x: 0, y: 0, z: 0 } }] }
  );
  maps.maps.interchange = plainMap(
    "interchange",
    [
      { mob: "bossKilla", spawnChance: 0.33, spawnLocations: [{ name: "ZoneCenter", chance: 0.4 }, { name: "ZoneIDEA", chance: 0.4 }, { name: "ZoneOLI", chance: 0.2 }] },
      { mob: "bossTagilla", spawnChance: 0.35, spawnLocations: [{ name: "ZoneTagilla", chance: 1 }] },
    ],
    // Killa on the mall's first and second floors, Tagilla down in the garage.
    {
      spawns: [
        bossSpawn("ZoneCenter", -27, 27, -2),
        bossSpawn("ZoneIDEA", -66, 37, -276),
        bossSpawn("ZoneTagilla", -155, 21.35, -176),
        // Points on two floors give both.
        bossSpawn("ZoneOLI", -84, 27, 78),
        bossSpawn("ZoneOLI", -93, 37, 140),
      ],
    }
  );
  maps.maps.icebreaker = plainMap(
    "icebreaker",
    [
      { mob: "bossKnight", spawnChance: 1, spawnLocations: [{ name: "BotZoneMash_t1", chance: 1 }], escorts: [one("ExUsec", 2)], spawnTime: 9999 },
      { mob: "ExUsec", spawnChance: 1, spawnLocations: [{ name: "BotZoneFront", chance: 1 }], escorts: [one("ExUsec")] },
    ],
    { raidDuration: 50 }
  );
  maps.maps.terminal = plainMap(
    "terminal",
    [
      { mob: "bossTagilla", spawnChance: 0.2, spawnLocations: [{ name: "Zone2ScavPort29", chance: 1 }], spawnTime: 5902 },
      { mob: "PmcBot", spawnChance: 0.3, spawnLocations: [{ name: "Zone2ScavPort29", chance: 1 }], spawnTime: 120, spawnTrigger: "autoId_00000_D2_LEVER" },
    ],
    { raidDuration: 50 }
  );
  maps.maps.labyrinth = plainMap("the-labyrinth", [{ mob: "bossTagillaAgro", spawnChance: 1, spawnLocations: [], escorts: [one("bossKillaAgro")] }]);
  maps.maps.nightFactory = plainMap("night-factory", [
    { mob: "bossTagilla", spawnChance: 0.6, spawnLocations: [{ name: "BotZone", chance: 1 }] },
    { mob: "sectantPriest", spawnChance: 0.08, spawnLocations: [{ name: "BotZone", chance: 1 }], escorts: [one("sectantWarrior", 3)] },
  ]);
  maps.maps.gz21 = plainMap("ground-zero-21", [{ mob: "sectantPriest", spawnChance: 0.02, spawnLocations: [{ name: "ZoneSandbox", chance: 1 }] }]);
  // Season 2's End of the Line as tarkov.dev published it: raid data, bosses, two extracts, a transit
  // and a locked door, but no drawing, loot or place names, and its mobs untranslated.
  maps.maps.endOfTheLine = plainMap(
    "end-of-the-line",
    [
      { mob: "bossPovadyr", spawnChance: 1, spawnLocations: [{ name: "BotZoneUpper", chance: 1 }], escorts: [one("followerPovadyr", 2), one("followerPovadyrPhantom", 5)], spawnTime: 3 },
      { mob: "followerPovadyr", spawnChance: 1, spawnLocations: [{ name: "BotZoneEol_spawn2", chance: 1 }], escorts: [one("followerPovadyr", 2)], spawnTime: 9999 },
    ],
    {
      players: "4-8",
      accessKeys: ["weapon"],
      wiki: "https://escapefromtarkov.fandom.com/wiki/End_of_the_Line",
      spawns: [bossSpawn("BotZoneUpper", 10, 5, 20), bossSpawn("BotZoneEol_spawn2", -40, 2, 60)],
      name: "eol-name",
      extracts: [
        { id: "water", name: "eol_water_exit", faction: "shared", position: { x: -124, y: -30, z: 54 } },
        { id: "povod", name: "secret_note_povod", faction: "pmc", position: { x: 7, y: 26, z: 18 }, transferItem: { item: "mod", count: 1 } },
      ],
      transits: [{ id: "55", description: "tr_eol_customs_DESC", map: "customs", position: { x: 9, y: 26, z: 38 } }],
      locks: [{ lockType: "door", key: "key", needsPower: false, position: { x: 26, y: 26, z: 2 } }],
    }
  );
  Object.assign(maps.mobs, {
    bossKilla: { id: "bossKilla", name: "Killa" },
    bossKnight: { id: "bossKnight", name: "Knight" },
    bossTagilla: { id: "bossTagilla", name: "Tagilla" },
    bossTagillaAgro: { id: "bossTagillaAgro", name: "bossTagillaAgro" },
    bossKillaAgro: { id: "bossKillaAgro", name: "bossKillaAgro" },
    ExUsec: { id: "ExUsec", name: "ExUsec" },
    PmcBot: { id: "PmcBot", name: "PmcBot" },
    pmcUSEC: { id: "pmcUSEC", name: "USEC" },
    pmcBEAR: { id: "pmcBEAR", name: "BEAR" },
    sectantPriest: { id: "sectantPriest", name: "sectantPriest" },
    sectantWarrior: { id: "sectantWarrior", name: "sectantWarrior" },
    bossPovadyr: { id: "bossPovadyr", name: "bossPovadyr" },
    followerPovadyr: { id: "followerPovadyr", name: "followerPovadyr" },
    followerPovadyrPhantom: { id: "followerPovadyrPhantom", name: "followerPovadyrPhantom" },
  });
  Object.assign(fixtures.maps_en.data, {
    ZoneTagilla: "Tagilla",
    ZoneIDEA: "IDEA",
    BotZoneMash_t1: "Mash_t1",
    BotZoneFront: "Front",
    Zone2ScavPort29: "2ScavPort29",
    ExUsec: "Rogue",
    PmcBot: "Raider",
    bossTagillaAgro: "Shadow of Tagilla",
    bossKillaAgro: "Vengeful Killa",
    sectantPriest: "Cultist Priest",
    sectantWarrior: "Cultist Warrior",
    BotZoneUpper: "Upper",
    BotZoneEol_spawn2: "Eol_spawn2",
    followerPovadyr: "bossPovadyr Guard",
    followerPovadyrPhantom: "bossPovadyrPhantom Guard",
    "eol-name": "End of the Line",
    eol_water_exit: "Flooded Basement",
    secret_note_povod: "Povodyr's Path",
    tr_eol_customs_DESC: "Transit to Customs",
    tr_customs_eol_DESC: "tr_customs_eol_DESC",
  });
  return fixtures;
}

beforeEach(() => {
  durable = setupMcp(briefingFixtures());
});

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
    // The log says why the first was refused, and counts the quests offered for all of them.
    const rejection = () => JSON.parse(vi.mocked(console.info).mock.calls.map(([entry]) => String(entry)).findLast((entry) => entry.includes('"mcp_tool_call"'))!).rejection;
    const offered = /matches several quests: (.*?); and \d+ more/.exec(refused.message)![1].split("; ").length;
    expect(rejection()).toEqual({ reason: "not_found", offered });
    await knight.fail("create_raid_plan", { map: "factory", quests: ["Extra Quest", "No Such Quest"] });
    expect(rejection()).toEqual({ reason: "ambiguous", offered });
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
    // Icebreaker's Knight comes with Rogues, not Big Pipe.
    expect(byEscort.bossElsewhere).toEqual([]);
    expect(byEscort.note).toBe('"Big Pipe" matched Knight on Customs. No other map has Knight in regular mode.');

    const fromElsewhere = await knight.call<{ bossElsewhere: { map: string; bossName: string }[] }>("get_map_details", { map: "interchange", boss: "BIRDEYE" });
    expect(fromElsewhere.bossElsewhere).toEqual([expect.objectContaining({ map: "customs", bossName: "Knight" })]);

    const onMap = await knight.call<{ bosses: { name: string }[]; note?: string }>("get_map_details", { map: "factory", boss: "Reshala" });
    expect(onMap.bosses.map((boss) => boss.name)).toEqual(["Reshala"]);
    expect(onMap.note).toBe("No other map has Reshala in regular mode.");
  });

  it("lists the other maps a boss found here also spawns on, at this mode's chances", async () => {
    const knight = await agent("knight");
    const goons = await knight.call<{ bosses: { name: string }[]; bossElsewhere: { map: string; spawnChance: number }[]; note: string }>("get_map_details", { map: "icebreaker", boss: "Knight" });
    expect(goons.bosses.map((boss) => boss.name)).toEqual(["Knight"]);
    expect(goons.bossElsewhere).toEqual([expect.objectContaining({ map: "customs", spawnChance: 0.25 })]);
    expect(goons.note).toBe("Also on: Customs (25%).");
  });

  it("reads Knight's escorts from each spawn: Rogues on Icebreaker are not the Goons", async () => {
    const knight = await agent("knight");
    type Row = { name: string; namedEscorts?: string[]; escortNames?: string[]; spawnTimeSeconds?: number; locations: { name: string }[] };
    const icebreaker = await knight.call<{ bosses: Row[]; bossElsewhere?: { map: string; bossName: string }[] }>("get_map_details", { map: "icebreaker", boss: "Knight" });
    expect(icebreaker.bosses).toEqual([expect.objectContaining({ name: "Knight", escorts: 2, escortNames: ["Rogue"], locations: [expect.objectContaining({ name: "Engine room" })] })]);
    expect(icebreaker.bosses[0].namedEscorts).toBeUndefined();
    // 9999 s is a placeholder past the 50-minute raid, not a spawn time.
    expect(icebreaker.bosses[0].spawnTimeSeconds).toBeUndefined();

    for (const query of ["Birdeye", "Goons"]) {
      const goons = await knight.call<{ bosses: Row[]; bossElsewhere: { map: string; bossName: string; namedEscorts?: string[] }[] }>("get_map_details", { map: "icebreaker", boss: query });
      expect(goons.bosses, query).toEqual([]);
      expect(goons.bossElsewhere, query).toEqual([expect.objectContaining({ map: "customs", bossName: "Knight", namedEscorts: ["Big Pipe", "Birdeye"] })]);
    }
    // Knight himself is found on every map, Icebreaker included.
    const everywhere = await knight.call<{ bossElsewhere: { map: string }[] }>("get_map_details", { map: "factory", boss: "Knight" });
    expect(everywhere.bossElsewhere.map((row) => row.map)).toEqual(["icebreaker", "customs"]);
  });

  it("leaves AI PMCs out of the bosses", async () => {
    const knight = await agent("knight");
    const customs = await knight.call<{ bosses: { name: string }[] }>("get_map_details", { map: "customs", sections: ["bosses"] });
    expect(customs.bosses.map((boss) => boss.name)).toEqual(["Knight"]);
    const usec = await knight.call<{ bosses: unknown[]; bossElsewhere: unknown[] }>("get_map_details", { map: "customs", boss: "USEC" });
    expect(usec.bosses).toEqual([]);
    expect(usec.bossElsewhere).toEqual([]);
  });

  it("places bosses on their real floor and names Interchange's levels and zones", async () => {
    const knight = await agent("knight");
    const interchange = await knight.call<{ levels: string[]; bosses: { name: string; locations: { name: string; level?: string }[] }[] }>("get_map_details", { map: "interchange", sections: ["bosses"] });
    expect(interchange.levels).toEqual(["Mall 2nd floor (map: 3rd Floor)", "Mall 1st floor (map: 2nd Floor)", "Ground / parking garage"]);
    const killa = interchange.bosses.find((boss) => boss.name === "Killa")!;
    expect(killa.locations.map((location) => location.level)).toEqual([
      "Mall 1st floor (map: 2nd Floor)",
      "Mall 2nd floor (map: 3rd Floor)",
      "Mall 1st floor (map: 2nd Floor) / Mall 2nd floor (map: 3rd Floor)",
    ]);
    const tagilla = interchange.bosses.find((boss) => boss.name === "Tagilla")!;
    expect(tagilla.locations).toEqual([expect.objectContaining({ name: "Parking garage below Goshan", level: "Ground / parking garage" })]);
  });

  it("cleans zone ids, triggers, and placeholder timers, and names Shadow of Tagilla's escort", async () => {
    const knight = await agent("knight");
    type Row = { name: string; spawnTimeSeconds?: number; trigger?: string; namedEscorts?: string[]; locations: { name: string }[] };
    const terminal = await knight.call<{ bosses: Row[] }>("get_map_details", { map: "terminal", sections: ["bosses"] });
    const tagilla = terminal.bosses.find((boss) => boss.name === "Tagilla")!;
    expect(tagilla.locations[0].name).toBe("Scav Port");
    expect(tagilla.spawnTimeSeconds).toBeUndefined();
    const raider = terminal.bosses.find((boss) => boss.name === "Raider")!;
    expect(raider).toMatchObject({ spawnTimeSeconds: 120, trigger: "D2 lever" });

    const labyrinth = await knight.call<{ bosses: Row[] }>("get_map_details", { map: "labyrinth", sections: ["bosses"] });
    expect(labyrinth.bosses).toEqual([expect.objectContaining({ name: "Shadow of Tagilla", namedEscorts: ["Vengeful Killa"] })]);
    const vengeful = await knight.call<{ bosses: Row[]; note: string }>("get_map_details", { map: "labyrinth", boss: "Vengeful Killa" });
    expect(vengeful.bosses.map((boss) => boss.name)).toEqual(["Shadow of Tagilla"]);
  });

  it("reads map variants (Night Factory, Ground Zero 21+) on their base map's layout", async () => {
    const knight = await agent("knight");
    const night = await knight.call<{ key: string; name: string; variantOf: string; url: string; bosses: { name: string; spawnChance: number }[] }>("get_map_details", { map: "night factory", sections: ["bosses"] });
    expect(night).toMatchObject({ key: "factory", name: "Night Factory", variantOf: "Factory", url: "http://localhost/maps/factory" });
    expect(night.bosses.map((boss) => [boss.name, boss.spawnChance])).toEqual([["Tagilla", 0.6], ["Cultist Priest", 0.08]]);

    const gz = await knight.call<{ name: string }>("get_map_details", { map: "Ground Zero 21+", sections: ["bosses"] });
    expect(gz.name).toBe("Ground Zero 21+");

    const priest = await knight.call<{ bossElsewhere: { map: string; mapName: string; url: string; spawnChance: number }[] }>("get_map_details", { map: "customs", boss: "Cultist Priest" });
    expect(priest.bossElsewhere).toEqual([
      expect.objectContaining({ map: "night-factory", mapName: "Night Factory", url: "http://localhost/maps/factory", spawnChance: 0.08 }),
      expect.objectContaining({ map: "ground-zero-21", mapName: "Ground Zero 21+", url: "http://localhost/maps/ground-zero", spawnChance: 0.02 }),
    ]);
  });

  it("matches boss names, escorts, and aliases case-insensitively", () => {
    expect(bossMatches("Knight", "big pipe")).toBe(true);
    expect(bossMatches("Knight", "The Goons")).toBe(true);
    expect(bossMatches("Killa", "KILLA")).toBe(true);
    expect(bossMatches("Killa", "kill")).toBe(true);
    expect(bossMatches("Killa", "Tagilla")).toBe(false);
    expect(bossMatches("Tagilla", "Killa")).toBe(false);
    // With a spawn row's escorts, only those name the boss.
    expect(bossMatches("Knight", "Birdeye", [])).toBe(false);
    expect(bossMatches("Knight", "Goons", [])).toBe(false);
    expect(bossMatches("Knight", "Goons", ["Big Pipe", "Birdeye"])).toBe(true);
  });
});

describe("a map with no drawing yet", () => {
  it("gives End of the Line's raid details and bosses by name, with no places or levels", async () => {
    const knight = await agent("knight");
    type Row = { name: string; spawnChance: number; locations: unknown[]; escorts?: number; escortNames?: string[]; spawnTimeSeconds?: number };
    const map = await knight.call<{
      key: string; name: string; url: string; drawnMap: boolean; players: string; raidDurationMinutes: number; levels: string[]; layers: unknown[];
      accessKeys: { name: string; url: string | null }[]; wiki: string; bosses: Row[]; note: string; extracts?: unknown; transits?: unknown; locks?: unknown; spawnZones?: unknown;
    }>("get_map_details", { map: "End of the Line" });
    expect(map).toMatchObject({
      key: "end-of-the-line",
      name: "End of the Line",
      url: "http://localhost/maps/end-of-the-line",
      drawnMap: false,
      players: "4-8",
      raidDurationMinutes: 40,
      levels: [],
      layers: [],
      accessKeys: [{ name: "Test Rifle", url: "http://localhost/item/test-rifle" }],
      wiki: "https://escapefromtarkov.fandom.com/wiki/End_of_the_Line",
    });
    expect(map.spawnZones).toBeUndefined();
    expect(map.note).toBe(
      "End of the Line has no drawn map yet: tarkov.dev has published End of the Line's raid details, bosses, extracts, a transit and a locked door, but no map drawing or loot yet. Without a drawing nothing has a place or level, its spawn zones have no names, and plans can't be drawn on it. Its page shows the game's own floor plan picture as a stopgap: rooms only, not an interactive map, so it gives no positions either."
    );
    // The extracts with who can use them and the item to hand over, and no position. An extract whose
    // data lists no requirement isn't said to be always open: nothing says so.
    expect(map.extracts).toEqual([
      { name: "Flooded Basement", faction: "shared" },
      { name: "Povodyr's Path", faction: "pmc", availability: "conditional", requires: ["item"], requiresItem: "Test Mod" },
    ]);
    expect(map.transits).toEqual([{ name: "Transit to Customs" }]);
    // Knight draws no map card from them: there is no drawing to put them on.
    expect(await extractVisual("map_details", { map: "End of the Line" }, map, { gameMode: "regular", site: "http://localhost" })).toBeNull();
    expect(map.locks).toBeUndefined();
    const locks = await knight.call<{ locks: unknown[]; lockTotal: number }>("get_map_details", { map: "End of the Line", sections: ["locks"] });
    expect(locks).toMatchObject({
      lockTotal: 1,
      locks: [{ type: "door", key: "Test Key", keyUrl: "http://localhost/item/test-key", needsPower: false }],
    });
    expect(locks).not.toHaveProperty("extracts");
    // Readable names stand in for the untranslated ids; zone ids are no place names, so none are given.
    expect(map.bosses).toEqual([
      expect.objectContaining({ name: "Povodyr", spawnChance: 1, locations: [], escorts: 7, escortNames: ["Povodyr Guard", "Povodyr Phantom Guard"], spawnTimeSeconds: 3 }),
      expect.objectContaining({ name: "Povodyr Guard", locations: [], escorts: 2 }),
    ]);
    // 9999 s is a placeholder, not a spawn time.
    expect(map.bosses[1].spawnTimeSeconds).toBeUndefined();

    for (const reference of ["end-of-the-line", "end of line", "EOL"]) {
      expect((await knight.call<{ key: string }>("get_map_details", { map: reference })).key, reference).toBe("end-of-the-line");
    }
  });

  it("counts its loot containers by type, filtered on request, with no positions", async () => {
    const fixtures = briefingFixtures();
    const { maps } = fixtures.maps.data as unknown as { maps: Record<string, Record<string, unknown>> };
    const { lootContainers } = fixtures.maps.data as unknown as { lootContainers: Record<string, unknown> };
    // Two types share a name, as tarkov.dev's weapon boxes do.
    const types = { boxA: ["weapon-box-a", "box-name"], boxB: ["weapon-box-b", "box-name"], safe: ["safe", "safe-name"] };
    for (const [id, [normalizedName, name]] of Object.entries(types)) lootContainers[id] = { id, normalizedName, name };
    Object.assign(fixtures.maps_en.data, { "box-name": "Weapon box", "safe-name": "Safe" });
    maps.endOfTheLine.lootContainers = ["safe", "boxA", "boxB"].map((lootContainer, x) => ({ lootContainer, position: { x, y: 0, z: 0 } }));
    durable = setupMcp(fixtures);
    const knight = await agent("knight");
    type Loot = { lootContainerTotal?: number; lootContainers?: unknown[]; extracts?: unknown; note: string };
    const details = (args: Record<string, unknown>) => knight.call<Loot>("get_map_details", { map: "End of the Line", ...args });

    const all = await details({ sections: ["lootContainers"] });
    expect(all.lootContainerTotal).toBe(3);
    expect(all.lootContainers).toEqual([{ type: "Weapon box", count: 2 }, { type: "Safe", count: 1 }]);
    expect(all.extracts).toBeUndefined();
    expect(all.note).toContain("a locked door and loot containers, but no map drawing yet");
    // A filter asks for the section by itself, and takes a plural or a loot class.
    for (const type of ["safe", "safes", "high value"]) {
      const safes = await details({ lootContainerTypes: [type] });
      expect(safes, type).toMatchObject({ lootContainerTotal: 1, lootContainers: [{ type: "Safe", count: 1 }] });
    }
    expect(await details({ lootContainerTypes: ["jacket"] })).toMatchObject({ lootContainerTotal: 0, lootContainers: [] });
    expect((await details({})).lootContainers).toBeUndefined();
  });

  it("finds Povodyr from another map by either spelling, and lists the map", async () => {
    const knight = await agent("knight");
    for (const boss of ["Povodyr", "povadyr"]) {
      const customs = await knight.call<{ bossElsewhere: { map: string; url: string; bossName: string }[] }>("get_map_details", { map: "customs", boss });
      expect(customs.bossElsewhere, boss).toEqual(
        expect.arrayContaining([expect.objectContaining({ map: "end-of-the-line", url: "http://localhost/maps/end-of-the-line", bossName: "Povodyr" })])
      );
    }
    const here = await knight.call<{ bosses: { name: string }[]; note: string }>("get_map_details", { map: "end of the line", boss: "Povadyr" });
    expect(here.bosses.map((row) => row.name)).toContain("Povodyr");
    expect(here.note).toMatch(/no drawn map yet/);

    const { maps } = await knight.call<{ maps: { key: string; levels: string[]; drawnMap?: boolean }[] }>("list_maps");
    expect(maps.find((map) => map.key === "end-of-the-line")).toEqual({ key: "end-of-the-line", name: "End of the Line", levels: [], url: "http://localhost/maps/end-of-the-line", drawnMap: false });
    expect(maps.find((map) => map.key === "customs")?.drawnMap).toBeUndefined();
  });

  it("names a drawn map's untranslated transit after where it leads", async () => {
    const knight = await agent("knight");
    const customs = await knight.call<{ transits: { name: string }[] }>("get_map_details", { map: "customs", sections: ["transits"] });
    expect(customs.transits.map((transit) => transit.name)).toEqual(["Transit to End of the Line"]);
  });

  it("says plainly that a plan can't be drawn on it", async () => {
    const knight = await agent("knight");
    const refused = await knight.fail("create_raid_plan", { map: "End of the Line", route: [{ x: 0, z: 0 }, { x: 10, z: 10 }] });
    expect(refused.message).toMatch(/End of the Line has no drawn map yet/);
    expect(refused.error?.code).toBe("invalid_input");
  });

  it("matches the boss's two spellings", () => {
    expect(bossMatches("Povodyr", "Povadyr")).toBe(true);
    expect(bossMatches("Povodyr", "povodyr")).toBe(true);
    expect(bossMatches("Povodyr Guard", "Povadyr")).toBe(true);
    expect(bossMatches("Killa", "Povadyr")).toBe(false);
  });
});
