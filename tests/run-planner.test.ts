// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agent } from "./helpers/mcp";
import { serveBundledSnapshot } from "./fixtures/tarkov-snapshot";
import { clearTarkovResourceCache, getMapDetails } from "@/app/lib/api/tarkov-server";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { setPlatform } from "@/app/lib/server/platform";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { bearing, northOffsetDeg, sideOf, spawnAxes, toCardinal } from "@/app/lib/maps/compass";
import { EXTRACT_RULES, extractAvailability } from "@/app/lib/maps/extract-rules";
import { lootClusters, resolveLootTypes } from "@/app/lib/maps/loot-classes";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { mapCompass, planRun, stashSummary, type RunPlan } from "@/app/lib/maps/run-planner";
import { buildMapGuide } from "@/app/lib/seo/map";
import type { MapDetails } from "@/app/lib/types/raidPlanner";
import { writeFixtureSnapshot } from "./fixtures/wiki";
import { durableEnv } from "./helpers/durable-env";

// Runs against the tarkov.dev snapshot bundled in data/tarkov, so the planner is checked on real
// map data: Customs' spawns, stashes and extracts as players know them.

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  serveBundledSnapshot();
});

afterEach(() => {
  setPlatform();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function map(key: string): Promise<MapDetails> {
  const details = await getMapDetails("regular", key);
  if (!details) throw new Error(`No bundled data for ${key}`);
  return details;
}

function extract(details: MapDetails, name: string) {
  const found = details.extracts.find((entry) => entry.name === name && entry.faction !== "scav");
  if (!found) throw new Error(`No extract ${name}`);
  return found.position;
}

const DORMS = [
  { x: 200, z: 150 },
  { x: 176, z: 150 },
  { x: 231, z: 139 },
];

function segmentGap(point: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = dx * dx + dz * dz;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length));
  return Math.hypot(point.x - (a.x + t * dx), point.z - (a.z + t * dz));
}

/** The furthest the route falls back behind its best progress from start towards extract, in metres. */
function worstBacktrack(plan: RunPlan) {
  const [start] = plan.waypoints;
  const end = plan.waypoints[plan.waypoints.length - 1];
  const length = Math.hypot(end.x - start.x, end.z - start.z);
  const ux = (end.x - start.x) / length;
  const uz = (end.z - start.z) / length;
  let best = -Infinity;
  let worst = 0;
  for (const waypoint of plan.waypoints) {
    const progress = (waypoint.x - start.x) * ux + (waypoint.z - start.z) * uz;
    best = Math.max(best, progress);
    worst = Math.max(worst, best - progress);
  }
  return worst;
}

function crosses(a: { x: number; z: number }, b: { x: number; z: number }, c: { x: number; z: number }, d: { x: number; z: number }) {
  const orient = (p: typeof a, q: typeof a, r: typeof a) => Math.sign((q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x));
  return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
}

describe("compass", () => {
  it("puts Customs' landmarks where the in-game compass does", async () => {
    const customs = await map("customs");
    expect(customs.coordinateToCardinalRotation).toBe(180);
    expect(northOffsetDeg(customs)).toBe(0);
    const centre = { x: 150, z: -20 };
    // East: Big Red and UN Checkpoint (Crossroads before Season 2). West: ZB-1011. North: Trailer Park and Old Gas. South: Dorms V-Ex.
    expect(bearing(customs, centre, { x: -215, z: -119 })).toMatch(/^(E|NE)$/);
    expect(bearing(customs, centre, extract(customs, "UN Checkpoint"))).toBe("E");
    expect(bearing(customs, centre, extract(customs, "ZB-1011"))).toBe("W");
    expect(bearing(customs, { x: -316, z: 0 }, extract(customs, "Trailer Park"))).toBe("N");
    expect(bearing(customs, { x: 310, z: 0 }, extract(customs, "Old Gas Station"))).toBe("N");
    expect(bearing(customs, { x: 181, z: 0 }, extract(customs, "Dorms V-Ex"))).toBe("S");
    expect(toCardinal(customs, extract(customs, "UN Checkpoint")).east).toBeGreaterThan(toCardinal(customs, extract(customs, "ZB-1011")).east);
    expect(sideOf(customs, extract(customs, "ZB-1011"))).toMatch(/west/);
    expect(sideOf(customs, extract(customs, "UN Checkpoint"))).toMatch(/east/);
  });

  it("finds Customs' PMC spawns running east–west", async () => {
    const customs = await map("customs");
    const axes = spawnAxes(customs)!;
    expect(axes.axis).toBe("east-west");
    expect(axes.sides).toEqual(["east", "west"]);
    const [east, west] = axes.ends;
    expect(toCardinal(customs, east.anchor).east).toBeGreaterThan(toCardinal(customs, west.anchor).east + 500);
  });
});

describe("get_map_details summaries", () => {
  it("gives Customs' compass and stash clusters in a few fields", async () => {
    const customs = await map("customs");
    const compass = mapCompass(customs);
    expect(compass).toMatchObject({ northOffsetDeg: 0, spawnAxis: "east-west" });
    expect(compass.spawnSides[0]).toMatch(/^east \(.*Big Red/);
    const stashes = stashSummary(customs);
    expect(stashes.total).toBeGreaterThan(50);
    expect(stashes.layers).toEqual(["loot:buried-barrel-cache", "loot:ground-cache"]);
    expect(stashes.top[0].name).toMatch(/^New Gas stashes/);
    expect(stashes.top.length).toBeLessThanOrEqual(8);
  });
});

describe("loot classes", () => {
  it("reads classes, ids and names, keeping only types the map has", async () => {
    const customs = await map("customs");
    expect(resolveLootTypes(customs, ["stash"]).typeIds).toEqual(["buried-barrel-cache", "ground-cache"]);
    expect(resolveLootTypes(customs, ["Safes", "ground-cache", "PC block"]).typeIds).toEqual(["safe", "ground-cache", "pc-block"]);
    expect(resolveLootTypes(customs, ["golden toilet"]).unknown).toEqual(["golden toilet"]);
  });

  it("clusters stashes per level and names them after landmarks", async () => {
    const customs = await map("customs");
    const clusters = lootClusters(customs, ["buried-barrel-cache", "ground-cache"]);
    expect(clusters.reduce((total, cluster) => total + cluster.count, 0)).toBe(
      customs.lootContainers.filter((container) => ["buried-barrel-cache", "ground-cache"].includes(container.typeId)).length
    );
    expect(clusters[0].name).toMatch(/^New Gas stashes \(\d+\)$/);
    expect(new Set(clusters.map((cluster) => cluster.name)).size).toBe(clusters.length);
    expect(lootClusters(customs, ["buried-barrel-cache", "ground-cache"])).toEqual(clusters);
  });
});

describe("extract rules", () => {
  const MODES = ["regular", "pve", "pvp-season"] as const;
  const CURRENCY = /rouble|dollar|euro/gi;

  // A season swaps some extracts for its own, so a rule may name one that only some modes have.
  it("names only extracts the bundled data has, in at least one game mode", async () => {
    const names = new Set<string>();
    for (const gameMode of MODES) {
      for (const key of Object.keys(EXTRACT_RULES)) {
        const details = await getMapDetails(gameMode, key);
        for (const entry of details?.extracts ?? []) if (entry.faction !== "scav") names.add(`${key}: ${entry.name}`);
      }
    }
    const missing = Object.entries(EXTRACT_RULES).flatMap(([key, rules]) => Object.keys(rules).map((name) => `${key}: ${name}`).filter((label) => !names.has(label)));
    expect(missing).toEqual([]);
  });

  it.each(MODES)("reads exactly the extracts that charge money as paid, in %s, and names no other currency", async (gameMode) => {
    const cars: string[] = [];
    for (const { key } of mapConfigs) {
      const details = await getMapDetails(gameMode, key);
      for (const entry of details?.extracts ?? []) {
        if (entry.faction === "scav") continue;
        const currency = entry.transferItem?.name.match(CURRENCY)?.[0].toLowerCase();
        const rule = extractAvailability(key, entry, details);
        const label = `${key}: ${entry.name}`;
        expect(rule.requires?.includes("paid") ?? false, label).toBe(Boolean(currency));
        if (!currency) continue;
        expect(rule.availability, label).toBe("conditional");
        for (const named of rule.note?.match(CURRENCY) ?? []) expect(named.toLowerCase(), label).toBe(currency);
        if (/V-Ex/.test(entry.name)) cars.push(label);
      }
    }
    expect(cars).not.toEqual([]);
  });

  it("reads a season's car as it does the usual one", () => {
    const car = (name: string, currency: string) => extractAvailability("customs", { name, faction: "pmc", transferItem: { name: currency, count: 100 } });
    expect(car("UN Dorms V-Ex", "Euros")).toMatchObject({ availability: "conditional", requires: ["paid"], source: "curated" });
    expect(car("UN Dorms V-Ex", "Euros")).toEqual(car("Dorms V-Ex", "Roubles"));
    // Lighthouse's car has no rule in any mode, so it's read from the data.
    expect(extractAvailability("lighthouse", { name: "UN Road to Reserve V-Ex", faction: "pmc", transferItem: { name: "Euros", count: 100 } })).toEqual({
      availability: "conditional",
      requires: ["paid"],
      source: "inferred",
    });
  });

  it("reads extracts that open by chance as shown by burning flares, not as open or as needing a shot", () => {
    const rule = (key: string, name: string) => extractAvailability(key, { name, faction: "pmc" });
    for (const [key, name] of [["customs", "Old Gas Station"], ["woods", "RUAF Gate"], ["woods", "ZB-016"], ["shoreline", "Pier Boat"], ["streets-of-tarkov", "Courtyard"]]) {
      expect(rule(key, name), name).toEqual({ availability: "chance", note: expect.stringMatching(/green flares are burning/), source: "curated" });
    }
    // Needs both the flares and its key.
    expect(rule("woods", "ZB-014")).toMatchObject({ availability: "conditional", requires: ["key"], note: expect.stringMatching(/green flares are burning.*ZB-014 key/) });
  });

  it("follows the wiki's requirements where the data has none, or a name suggests another", async () => {
    const rule = (key: string, name: string) => extractAvailability(key, { name, faction: "pmc" });
    expect(rule("icebreaker", "Helicopter")).toMatchObject({ availability: "conditional", requires: ["flare", "paid"], note: expect.not.stringMatching(/car/) });
    for (const name of ["Cellars", "Med Tent Gate"]) expect(rule("factory", name), name).toMatchObject({ availability: "conditional", requires: ["key"] });
    for (const name of ["Hangar Gate", "Parking Gate", "Sewage Conduit"]) expect(rule("the-lab", name), name).toMatchObject({ availability: "conditional", requires: ["switch"] });
    expect(rule("the-lab", "Ventilation Shaft").requires).toEqual(["no_backpack"]);
    expect(rule("end-of-the-line", "Flooded Basement")).toMatchObject({ availability: "conditional", requires: ["water_drained", "no_backpack"], note: expect.stringMatching(/train station control room\. No backpack/) });
    expect(rule("the-labyrinth", "The Way Up")).toMatchObject({ availability: "conditional", note: expect.stringMatching(/15 minutes/) });
    const streets = await map("streets-of-tarkov");
    expect(extractAvailability("streets-of-tarkov", { name: "Stylobate Building Elevator", faction: "pmc" }, streets).availability).toBe("always");
  });

  it("leaves co-op extracts out in Seasonal only, where the season has them disabled", async () => {
    const coop = (details: MapDetails) => details.extracts.filter((entry) => /co-?op/i.test(entry.name)).map((entry) => entry.name);
    // A mode at a time, so each mode's files are read once.
    const perMode = async (gameMode: (typeof MODES)[number]) => {
      const maps = new Map<string, MapDetails>();
      for (const { key } of mapConfigs) {
        const details = await getMapDetails(gameMode, key);
        if (details) maps.set(key, details);
      }
      return maps;
    };
    const usual = await perMode("regular");
    const pve = await perMode("pve");
    const seasonal = await perMode("pvp-season");
    let found = 0;
    for (const [key, details] of seasonal) {
      const names = coop(usual.get(key)!);
      found += names.length;
      expect(usual.get(key)!.disabledExtracts, key).toBeUndefined();
      expect(coop(pve.get(key)!), key).toEqual(names);
      expect(coop(details), key).toEqual([]);
      expect((details.disabledExtracts ?? []).map((entry) => entry.name).sort(), key).toEqual(names.sort());
      const guide = buildMapGuide(details);
      expect([...guide.extracts.pmc, ...guide.extracts.shared, ...guide.extracts.scav].some((entry) => /co-?op/i.test(entry.name)), key).toBe(false);
      expect(guide.disabledExtracts, key).toEqual([...new Set(names)].sort());
    }
    expect(found).toBeGreaterThan(5);
  }, 30_000);

  it("classifies Customs' extracts", async () => {
    const customs = await map("customs");
    const rule = (name: string) => extractAvailability("customs", customs.extracts.find((entry) => entry.name === name && entry.faction !== "scav")!, customs);
    for (const name of ["ZB-1011", "UN Checkpoint", "Trailer Park"]) expect(rule(name).availability, name).toBe("always");
    expect(rule("Old Gas Station").availability).toBe("chance");
    expect(rule("Railroad Passage (Flare)")).toMatchObject({ availability: "conditional", requires: ["flare"] });
    expect(rule("Dorms V-Ex")).toMatchObject({ availability: "conditional", requires: ["paid"] });
    expect(rule("ZB-1013")).toMatchObject({ availability: "conditional", requires: ["power", "key"] });
    expect(rule("Boiler Room Basement (Co-op)")).toMatchObject({ availability: "conditional", requires: ["coop"] });
    expect(rule("Smugglers' Boat")).toMatchObject({ availability: "conditional", requires: ["item"] });
    // Only Scavs have the RUAF Roadblock since Season 2.
    expect(extractAvailability("customs", { name: "RUAF Roadblock", faction: "scav" })).toMatchObject({ availability: "conditional", source: "inferred" });
    for (const [key, name] of [["shoreline", "Climber's Trail"], ["lighthouse", "Mountain Pass"], ["reserve", "Cliff Descent"]]) {
      expect(extractAvailability(key, { name, faction: "pmc" }), name).toMatchObject({ availability: "conditional", requires: ["paracord", "item"] });
    }
    // Not curated: read from the data.
    expect(extractAvailability("customs", { name: "Somewhere (Flare)", faction: "pmc" })).toMatchObject({ availability: "conditional", requires: ["flare"], source: "inferred" });
    expect(extractAvailability("customs", { name: "Car", faction: "pmc", transferItem: { name: "Roubles", count: 5000 } })).toMatchObject({ requires: ["paid"] });
  });
});

describe("planRun", () => {
  it("plans an east→west Customs stash run that skips the Dorms and ends at an always-open extract", async () => {
    const customs = await map("customs");
    const run = planRun(customs, { start: { side: "east" }, targets: { loot: ["stash"] }, avoid: ["Dorms"], maxDistanceMeters: 2100 });
    const plan = run.primary;
    expect(run.sideNote).toBeUndefined();
    expect(plan.direction).toBe("east → west");
    expect(plan.extract).toMatchObject({ name: "ZB-1011", availability: "always" });
    expect(plan.coverage.hitCount).toBeGreaterThanOrEqual(35);
    expect(plan.estimatedWalkMeters).toBeLessThanOrEqual(2100);
    expect(plan.distanceMeters).toBeLessThanOrEqual(2100);
    expect(plan.layers).toEqual(expect.arrayContaining(["extracts:pmc", "extracts:shared", "loot:buried-barrel-cache", "loot:ground-cache"]));
    // Clear of the Dorms: no stop within 75 m and no leg within 60 m of them.
    for (const waypoint of plan.waypoints) {
      for (const dorm of DORMS) expect(Math.hypot(waypoint.x - dorm.x, waypoint.z - dorm.z), waypoint.label).toBeGreaterThan(75);
    }
    for (let index = 1; index < plan.waypoints.length; index += 1) {
      for (const dorm of DORMS) expect(segmentGap(dorm, plan.waypoints[index - 1], plan.waypoints[index])).toBeGreaterThan(60);
    }
    expect(plan.avoided[0]).toMatchObject({ name: "Dorms" });
    expect(plan.avoided[0].zones).toEqual(expect.arrayContaining(["Dorms", "Dorms V-Ex"]));
    // Sweeps across: never falls far behind its progress, never crosses itself.
    expect(worstBacktrack(plan)).toBeLessThan(150);
    for (let i = 1; i < plan.waypoints.length; i += 1) {
      for (let j = i + 2; j < plan.waypoints.length; j += 1) {
        expect(crosses(plan.waypoints[i - 1], plan.waypoints[i], plan.waypoints[j - 1], plan.waypoints[j]), `legs ${i} and ${j}`).toBe(false);
      }
    }
    // Legs and notes describe the run.
    expect(plan.legs).toHaveLength(plan.waypoints.length - 1);
    expect(plan.legs.every((leg) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"].includes(leg.bearing))).toBe(true);
    expect(plan.waypoints.filter((waypoint) => waypoint.kind === "loot").every((waypoint) => /^\d+ stash(es)? · /.test(waypoint.note!))).toBe(true);
    expect(plan.notes.at(-1)!.title).toBe("Extract: ZB-1011");
  });

  it("maps north onto Customs' east–west spawns and plans both directions", async () => {
    const customs = await map("customs");
    const run = planRun(customs, { start: { side: "north" }, targets: { loot: ["stash"] }, bothSides: true });
    expect(run.spawnAxis).toBe("east-west");
    expect(run.sideNote).toMatch(/Customs PMC spawns run east vs west/);
    expect(run.sideNote).toMatch(/"north" was mapped to the east side/);
    expect(run.primary.direction).toBe("east → west");
    expect(run.primary.extract).toMatchObject({ name: "ZB-1011", availability: "always" });
    expect(run.reverse!.direction).toBe("west → east");
    expect(["UN Checkpoint", "Trailer Park"]).toContain(run.reverse!.extract.name);
    expect(run.reverse!.extract.availability).toBe("always");
    expect(worstBacktrack(run.reverse!)).toBeLessThan(150);
  });

  it("ends at an extract within the distance limit on every supported map", async () => {
    for (const config of mapConfigs) {
      const details = await getMapDetails("regular", config.key);
      if (!details || !details.extracts.some((entry) => entry.faction !== "scav")) continue;
      const run = planRun(details, { start: { side: "south" }, targets: { loot: ["stash", "highValue", "quick"] }, bothSides: true });
      expect(run.primary.waypoints.length, config.key).toBeGreaterThanOrEqual(2);
      expect(run.primary.waypoints.at(-1)!.kind, config.key).toBe("extract");
      expect(run.primary.estimatedWalkMeters, config.key).toBeLessThanOrEqual(run.primary.maxDistanceMeters);
    }
  });

  it("is deterministic", async () => {
    const customs = await map("customs");
    const options = { start: { side: "west" as const }, targets: { loot: ["stash", "safe"] }, avoid: ["Dorms"], bothSides: true };
    expect(planRun(customs, options)).toEqual(planRun(customs, options));
  });

  it("visits quest points and named places, and honours an end place", async () => {
    const customs = await map("customs");
    const run = planRun(customs, {
      start: { place: "Crossroads" },
      end: { place: "Old Gas Station" },
      targets: { places: ["Fortress"], quests: [{ name: "Mark the tanker", points: [{ x: 300, z: -60 }] }] },
    });
    expect(run.primary.waypoints.map((waypoint) => waypoint.label)).toEqual(expect.arrayContaining(["Fortress", "Mark the tanker"]));
    expect(run.primary.extract.name).toBe("Old Gas Station");
    expect(run.primary.warnings.join(" ")).toMatch(/Old Gas Station is chance: Open only in raids where green flares are burning/);
    expect(() => planRun(customs, { start: { place: "Nowhere at all" } })).toThrow(/start.place/);
  });
});

describe("planRun in Seasonal", () => {
  it.each([
    ["interchange", "Scav Camp (Co-Op)"],
    ["interchange", "Scav Camp"],
    ["customs", "Boiler Room Basement"],
  ])("never ends on %s at the disabled %s, and says why", async (key, place) => {
    const usual = planRun(await map(key), { end: { place } }).primary;
    expect(usual.extract.name).toMatch(/co-op/i);
    const seasonal = planRun((await getMapDetails("pvp-season", key))!, { end: { place } }).primary;
    expect(seasonal.extract.name).not.toMatch(/co-?op/i);
    expect(seasonal.extract.availability).toBe("always");
    expect(seasonal.warnings.join(" ")).toMatch(/is a co-op extract, which are disabled in Seasonal/);
  });

  it("still ends at a working extract named as the end", async () => {
    const customs = (await getMapDetails("pvp-season", "customs"))!;
    const plan = planRun(customs, { end: { place: "ZB-1011" } }).primary;
    expect(plan.extract.name).toBe("ZB-1011");
    expect(plan.warnings.join(" ")).not.toMatch(/disabled/);
  });
});

describe("get_map_details in Seasonal", () => {
  it("keeps what a boss search says beside it", async () => {
    const { call } = await agent("planner");
    const found = await call<{ note: string }>("get_map_details", { map: "customs", sections: ["extracts"], boss: "Killa", gameMode: "pvp-season" });
    expect(found.note).toMatch(/Killa.*Co-op extracts are disabled in Seasonal/);
  });

  it("names the disabled extracts apart from the ones to use", async () => {
    const { call } = await agent("planner");
    type Details = { extracts: { name: string }[]; note?: string };
    const seasonal = await call<Details>("get_map_details", { map: "customs", sections: ["extracts"], gameMode: "pvp-season" });
    expect(seasonal.note).toBe("Co-op extracts are disabled in Seasonal, so these can't be used: Boiler Room Basement (Co-op).");
    expect(seasonal.extracts.map((entry) => entry.name)).not.toContain("Boiler Room Basement (Co-op)");
    const usual = await call<Details>("get_map_details", { map: "customs", sections: ["extracts"] });
    expect(usual.note).toBeUndefined();
    expect(usual.extracts.map((entry) => entry.name)).toContain("Boiler Room Basement (Co-op)");
  });
});

describe("create_raid_plan", () => {
  beforeEach(() => {
    setPlatform({ durable: durableEnv().env as never });
  });

  type Created = {
    kind: string;
    name: string;
    waypoints: number;
    layers: string[];
    drawings: number;
    quests: { id: string; name: string | null }[];
    matchedQuests?: { input: string; matched: string }[];
    auto?: { direction: string; extract: { name: string }; coverage: { hitCount: number }; sideNote?: string; alternateRoute?: { direction: string } };
    warnings?: string[];
  };

  it("reads loose quest names and still builds the briefing", async () => {
    const { call } = await agent("planner");
    const created = await call<Created>("create_raid_plan", { map: "customs", quests: ["Checking", "Debut", "Extortionist"] });
    expect(created.kind).toBe("raid");
    expect(created.quests.map((quest) => quest.name)).toEqual(["Background Check", "Debut", "The Extortionist"]);
    expect(created.matchedQuests).toEqual([
      { input: "Checking", matched: "Background Check" },
      { input: "Extortionist", matched: "The Extortionist" },
    ]);
    expect(created.warnings?.join(" ")).toMatch(/"Checking" was read as Background Check/);
  });

  it("plans an auto route with both directions, keeping the old fields", async () => {
    const { call } = await agent("planner");
    const created = await call<Created>("create_raid_plan", {
      map: "customs",
      quests: ["Checking"],
      auto: { startSide: "north", loot: ["stash"], avoid: ["Dorms"], bothSides: true },
    });
    expect(created.kind).toBe("raid");
    expect(created.auto!.sideNote).toMatch(/mapped to the east side/);
    expect(created.auto!.direction).toBe("east → west");
    expect(created.auto!.extract.name).toBe("ZB-1011");
    expect(created.auto!.alternateRoute!.direction).toBe("west → east");
    expect(created.drawings).toBe(1);
    expect(created.waypoints).toBeGreaterThan(5);
    expect(created.layers).toEqual(expect.arrayContaining(["extracts:pmc", "loot:buried-barrel-cache", "loot:ground-cache"]));
    expect(created.name).toBe("Customs: east → west stash run");
  });
});
