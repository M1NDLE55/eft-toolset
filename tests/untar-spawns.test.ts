import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTarkovResourceCache, getMapDetails, runTarkovRead, settleTarkovRefreshes } from "@/app/lib/api/tarkov-server";
import { mapDetailsQuery } from "@/app/lib/cache/raidPlanner";
import { spawnAreaLabel } from "@/app/lib/maps/layers";
import { spawnAreas } from "@/app/lib/maps/spawn-areas";
import { untarSpawnPoints } from "@/app/lib/maps/untar-spawns";
import { loadMapPage } from "@/app/maps/map/map-page.server";
import { createTarkovFixtures } from "./fixtures/tarkov";

const at = (x: number) => ({ x, y: 0, z: 0 });
const point = (zoneName: string, categories: string[], x: number) => ({ zoneName, categories, sides: ["scav"], position: at(x) });
const troops = (mob: string, ...zones: string[]) => ({ mob, spawnChance: 1, spawnLocations: zones.map((name) => ({ name, chance: 1 })), escorts: [] });

const SPAWNS = [
  point("ZoneDormitory", ["boss", "season02untarqrf"], 0),
  point("ZoneCustoms", ["season02untarsecurity"], 200),
  point("ZoneCustoms", ["player", "bot", "season02untar"], 400),
  // Marked for patrols, but no patrol is listed there.
  point("ZoneOldAZS", ["season02untar"], 600),
  point("ZoneScavBase", ["boss"], 800),
];
const BOSSES = [troops("untarQRF", "ZoneDormitory"), troops("untarSecurity", "ZoneCustoms"), troops("untarPatrolman", "ZoneCustoms")];

describe("UN troops' spawn points", () => {
  it("are the points marked for them in the zones the boss list names", () => {
    const found = untarSpawnPoints(BOSSES, SPAWNS);
    expect(Array.from(found, ([spawn, names]) => [spawn.position.x, names])).toEqual([
      [0, ["UNTAR QRF"]],
      [200, ["UNTAR Security"]],
      [400, ["UNTAR Patrolman"]],
    ]);
  });

  it("are the whole zone when none is marked, and none at all without UN troops in the boss list", () => {
    expect(untarSpawnPoints([troops("untarSniper", "ZoneScavBase")], SPAWNS).get(SPAWNS[4])).toEqual(["UNTAR Sniper"]);
    expect(untarSpawnPoints([troops("bossBully", "ZoneDormitory")], SPAWNS).size).toBe(0);
    expect(untarSpawnPoints([{ mob: "untarQRF", spawnChance: 1, spawnLocations: [null, {}] }, { mob: 3 }], SPAWNS).size).toBe(0);
  });
});

describe("a map with UN troops", () => {
  beforeEach(() => {
    clearTarkovResourceCache();
    const seasonal = createTarkovFixtures();
    const maps = (seasonal.maps as { data: { maps: Record<string, { normalizedName: string; spawns: unknown[]; bosses: unknown[] }> } }).data.maps;
    const factory = Object.values(maps).find((map) => map.normalizedName === "factory")!;
    factory.spawns = SPAWNS;
    factory.bosses = [...factory.bosses, ...BOSSES];
    const regular = createTarkovFixtures();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const [, mode, resource] = new URL(String(input)).pathname.split("/");
      return Response.json((mode === "pvp-season" ? seasonal : regular)[resource]);
    });
  });

  afterEach(async () => {
    await settleTarkovRefreshes();
    vi.restoreAllMocks();
  });

  it("has them in the boss layer, by name, beside what else spawns there", async () => {
    const details = (await runTarkovRead(() => getMapDetails("pvp-season", "factory")))!;
    expect(details.spawns.map((spawn) => [spawn.position.x, spawn.kind, spawn.mobs ?? null])).toEqual([
      [0, "boss", ["UNTAR QRF"]],
      [200, "boss", ["UNTAR Security"]],
      [400, "scav", null],
      [400, "boss", ["UNTAR Patrolman"]],
      [800, "boss", null],
    ]);
    // The browser checks what it's sent before drawing any of it.
    expect(mapDetailsQuery.validate!(details)).toBe(true);
    expect(mapDetailsQuery.validate!({ ...details, spawns: [{ ...details.spawns[0], mobs: [{}] }] })).toBe(false);
    const labels = spawnAreas(details.spawns.filter((spawn) => spawn.kind === "boss")).map((area) => spawnAreaLabel("Boss", area, "1 spawn point"));
    expect(labels[0]).toBe("Boss spawn · Dorms · UNTAR QRF (1 spawn point)");
    expect(labels[3]).toBe("Boss spawn · Stronghold (1 spawn point)");
  });

  it("lists them in the guide in seasonal PVP only", async () => {
    const names = async (mode: "regular" | "pvp-season") => {
      const page = await loadMapPage(mode, "factory");
      return page.kind === "drawn" ? page.guide.bosses.map((boss) => boss.name) : [];
    };
    expect(await names("pvp-season")).toEqual(["Reshala", "UNTAR Patrolman", "UNTAR QRF", "UNTAR Security"]);
    expect(await names("regular")).toEqual(["Reshala"]);
  });
});
