// @vitest-environment node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { clearTarkovResourceCache, getMapDetails } from "@/app/lib/api/tarkov-server";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { setPlatform } from "@/app/lib/server/platform";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { bearing, northOffsetDeg, sideOf, spawnAxes, toCardinal } from "@/app/lib/maps/compass";
import { EXTRACT_RULES, extractAvailability } from "@/app/lib/maps/extract-rules";
import { lootClusters, resolveLootTypes } from "@/app/lib/maps/loot-classes";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { mapCompass, planRun, stashSummary, type RunPlan } from "@/app/lib/maps/run-planner";
import type { MapDetails } from "@/app/lib/types/raidPlanner";
import { mcpPost as POST } from "./mcp-post";
import { writeFixtureSnapshot } from "./fixtures/wiki";
import { durableEnv } from "./helpers/durable-env";

// Runs against the tarkov.dev snapshot bundled in data/tarkov, so the planner is checked on real
// map data: Customs' spawns, stashes and extracts as players know them.

const DATA = resolve("data/tarkov");

function serveSnapshot() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    const [gameMode, resource] = url.pathname.split("/").filter(Boolean);
    try {
      return new Response(brotliDecompressSync(readFileSync(join(DATA, gameMode, `${resource}.json.br`))), { status: 200 });
    } catch {
      return new Response("missing", { status: 404 });
    }
  });
}

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  serveSnapshot();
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
    // East: Big Red and Crossroads. West: ZB-1011. North: Trailer Park and Old Gas. South: Dorms V-Ex.
    expect(bearing(customs, centre, { x: -215, z: -119 })).toMatch(/^(E|NE)$/);
    expect(bearing(customs, centre, extract(customs, "Crossroads"))).toBe("E");
    expect(bearing(customs, centre, extract(customs, "ZB-1011"))).toBe("W");
    expect(bearing(customs, { x: -316, z: 0 }, extract(customs, "Trailer Park"))).toBe("N");
    expect(bearing(customs, { x: 310, z: 0 }, extract(customs, "Old Gas Station"))).toBe("N");
    expect(bearing(customs, { x: 181, z: 0 }, extract(customs, "Dorms V-Ex"))).toBe("S");
    expect(toCardinal(customs, extract(customs, "Crossroads")).east).toBeGreaterThan(toCardinal(customs, extract(customs, "ZB-1011")).east);
    expect(sideOf(customs, extract(customs, "ZB-1011"))).toMatch(/west/);
    expect(sideOf(customs, extract(customs, "Crossroads"))).toMatch(/east/);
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
  it("names only extracts the bundled data has", async () => {
    const missing: string[] = [];
    for (const [key, rules] of Object.entries(EXTRACT_RULES)) {
      const details = await map(key);
      const names = new Set(details.extracts.filter((entry) => entry.faction !== "scav").map((entry) => entry.name));
      for (const name of Object.keys(rules)) if (!names.has(name)) missing.push(`${key}: ${name}`);
    }
    expect(missing).toEqual([]);
  });

  it("classifies Customs' extracts", async () => {
    const customs = await map("customs");
    const rule = (name: string) => extractAvailability("customs", customs.extracts.find((entry) => entry.name === name && entry.faction !== "scav")!, customs);
    for (const name of ["ZB-1011", "Crossroads", "Trailer Park"]) expect(rule(name).availability, name).toBe("always");
    expect(rule("RUAF Roadblock").availability).toBe("chance");
    expect(rule("Old Gas Station")).toMatchObject({ availability: "conditional", requires: ["flare"] });
    expect(rule("Dorms V-Ex")).toMatchObject({ availability: "conditional", requires: ["paid"] });
    expect(rule("ZB-1013")).toMatchObject({ availability: "conditional", requires: ["power", "key"] });
    expect(rule("Boiler Room Basement (Co-op)")).toMatchObject({ availability: "conditional", requires: ["coop"] });
    expect(rule("Smugglers' Boat")).toMatchObject({ availability: "conditional", requires: ["item"] });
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
    expect(["Crossroads", "Trailer Park"]).toContain(run.reverse!.extract.name);
    expect(run.reverse!.extract.availability).toBe("always");
    expect(worstBacktrack(run.reverse!)).toBeLessThan(150);
  });

  it("plans on every map with PMC extracts, quickly", async () => {
    for (const config of mapConfigs) {
      const details = await getMapDetails("regular", config.key);
      if (!details || !details.extracts.some((entry) => entry.faction !== "scav")) continue;
      const started = performance.now();
      const run = planRun(details, { start: { side: "south" }, targets: { loot: ["stash", "highValue", "quick"] }, bothSides: true });
      expect(performance.now() - started, config.key).toBeLessThan(2_000);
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
    expect(run.primary.warnings.join(" ")).toMatch(/conditional \(flare\)/);
    expect(() => planRun(customs, { start: { place: "Nowhere at all" } })).toThrow(/start.place/);
  });
});

describe("create_raid_plan", () => {
  async function agent(name: string) {
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
      fetch: (async (url: string | URL, init?: RequestInit) => POST(new Request(url, init))) as typeof fetch,
      requestInit: { headers: { Authorization: `Bearer dev:${name}`, "User-Agent": "Knight/1.0" } },
    });
    const client = new Client({ name: "Knight", version: "1" });
    await client.connect(transport);
    return async <T,>(tool: string, args: Record<string, unknown>): Promise<T> => {
      const result = await client.callTool({ name: tool, arguments: args });
      if (result.isError) throw new Error((result.content as { text: string }[])[0].text);
      return result.structuredContent as T;
    };
  }

  beforeEach(() => {
    vi.stubEnv("DEV_AUTH", "1");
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
    const call = await agent("planner");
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
    const call = await agent("planner");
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
