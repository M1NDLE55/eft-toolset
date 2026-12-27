import { describe, expect, it } from "vitest";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { stripPlaceAnnotation } from "@/app/lib/maps/place-label";
import {
  findPlace,
  isInArea,
  lockAreas,
  matchColor,
  matchPlace,
  nearestPlace,
  placesOf,
  planArea,
  spawnZoneName,
  spawnZones,
} from "@/app/lib/maps/resolve";
import type { MapDetails, MapLock } from "@/app/lib/types/raidPlanner";

const customs = mapConfigs.find((config) => config.key === "customs")!;

const at = (x: number, z: number, y = 1) => ({ x, y, z });
const extract = (name: string, faction: "pmc" | "scav" | "shared", x: number, z: number) => ({
  id: name + faction,
  name,
  faction,
  position: at(x, z),
  outline: [],
  top: null,
  bottom: null,
});
const lock = (keyName: string, x: number, z: number, y = 1): MapLock => ({
  lockType: "door",
  needsPower: false,
  position: at(x, z, y),
  keyName,
});

function details(overrides: Partial<MapDetails> = {}): MapDetails {
  return {
    key: "customs",
    players: null,
    raidDuration: null,
    extracts: [
      extract("Crossroads", "scav", -330, -95),
      extract("Crossroads", "pmc", -335, -90),
      extract("Smugglers' Boat", "pmc", -20, 130),
      extract("Smugglers' Bunker (ZB-1012)", "pmc", 480, -80),
      extract("Dorms V-Ex", "pmc", 240, 160),
      extract("ZB-1011", "pmc", 620, -100),
      extract("ZB-1013", "pmc", 200, -150),
    ],
    transits: [],
    spawns: [
      { zoneName: "ZoneScavBase", zoneLabel: "Stronghold", kind: "scav", position: at(210, -20) },
      { zoneName: "ZoneScavBase", zoneLabel: "Stronghold", kind: "scav", position: at(230, -30) },
      { zoneName: "ZoneBrige", kind: "scav", position: at(14, 86) },
      { zoneName: "0327c5d1-cc7f-432f-92dc-f95fb4719f1b", kind: "pmc", position: at(-310, -95) },
      { zoneName: "0327c5d1-cc7f-432f-92dc-f95fb4719f1c", kind: "pmc", position: at(-300, -90) },
      { zoneName: null, kind: "pmc", position: at(-210, -140) },
    ],
    locks: [
      lock("Dorm room 314 marked key", 181, 184, 6.8),
      lock("Dorm room 206 key", 231, 139),
      lock("Dorm guard desk key", 226, 138),
      lock("Portable cabin key", -251, -222),
      lock("Portable bunkhouse key", 203, 12),
      lock("USEC stash key", 569, -51),
      lock("USEC stash key", 563, -59),
      lock("Gas station storage room key", 415, 36),
      lock("Gas station office key", 416, 39),
    ],
    hazards: [],
    lootContainers: [],
    switches: [],
    stationaryWeapons: [],
    ...overrides,
  };
}

describe("place names", () => {
  const places = placesOf(details());
  const resolve = (name: string) => {
    const result = matchPlace(places, name);
    return "error" in result ? result.error : `${result.place.name} (${result.place.kind}) ${result.match}`;
  };

  it("builds the place list and its name index once per map, so many names stay cheap", () => {
    const data = details();
    expect(placesOf(data)).toBe(placesOf(data));
    // Before, each name re-tokenised every place: 4,900 nonsense names took 2.4 s on Customs.
    const names = Array.from({ length: 5_000 }, (_, index) => `qzx ${index} vbn ${index % 7} wwk`);
    const started = performance.now();
    for (const name of names) matchPlace(places, name, { typos: false });
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("ignores case, apostrophes, hyphens, spacing, and plurals", () => {
    expect(resolve("Smugglers Boat")).toBe("Smugglers' Boat (pmc extract) exact");
    expect(resolve("SMUGGLERS’ BOAT")).toBe("Smugglers' Boat (pmc extract) exact");
    expect(resolve("zb1013")).toBe("ZB-1013 (pmc extract) exact");
    expect(resolve("dorm v ex")).toBe("Dorms V-Ex (pmc extract) exact");
    expect(resolve("the Smugglers Boat extract")).toBe("Smugglers' Boat (pmc extract) exact");
  });

  it("matches a name with a filler word in it exactly, as get_map_details lists it", () => {
    const withFillers = placesOf(
      details({
        extracts: [extract("Exit to Woods", "pmc", 10, 10), extract("Transit to Woods", "pmc", 20, 20), extract("Hole in the Fence", "pmc", 30, 30)],
        switches: [
          { id: "a", name: "Saferoom Exfil Switch", position: at(40, 40) },
          { id: "b", name: "Saferoom Exfil Unlock Switch", position: at(50, 50) },
        ],
      })
    );
    const exact = (name: string) => {
      const result = matchPlace(withFillers, name);
      return "error" in result ? result.error : `${result.place.name} ${result.match}`;
    };
    // Before, "exfil" and "exit" were dropped first, so these were ambiguous or only partial.
    expect(exact("Saferoom Exfil Switch")).toBe("Saferoom Exfil Switch exact");
    expect(exact("Saferoom Exfil Unlock Switch")).toBe("Saferoom Exfil Unlock Switch exact");
    expect(exact("Exit to Woods")).toBe("Exit to Woods exact");
    expect(exact("Hole in the Fence")).toBe("Hole in the Fence exact");
  });

  it("prefers the PMC side of an extract and lists the other places with the name", () => {
    const result = matchPlace(places, "crossroads");
    expect(result).toMatchObject({ place: { kind: "pmc extract" }, match: "exact" });
    expect("others" in result && result.others.map((place) => place.kind)).toEqual(["scav extract"]);
  });

  it("resolves areas derived from key locks before a longer extract name", () => {
    expect(resolve("Dorms")).toBe("Dorm (area) exact");
    expect(findPlace(places, "Dorms").derived).toBe("centre of 3 Dorm key locks");
  });

  it("calls out partial matches and accepts small typos", () => {
    expect(resolve("dorm room 314")).toBe("Dorm room 314 marked key (door lock) partial");
    expect(resolve("crosroads")).toBe("Crossroads (pmc extract) typo");
    expect(resolve("Stronghlod")).toBe("Stronghold (scav spawn) typo");
    expect(resolve("bridge")).toBe("Brige (scav spawn) typo");
  });

  it("lists candidates for ambiguous names and suggestions for close misses", () => {
    expect(resolve("ZB")).toBe(
      `"ZB" matches several places: ZB-1011 (pmc extract); ZB-1013 (pmc extract); Smugglers' Bunker (ZB-1012) (pmc extract). Use the full name.`
    );
    expect(resolve("smuglers")).toBe(
      `No place is named "smuglers". Did you mean Smugglers' Boat (pmc extract); Smugglers' Bunker (ZB-1012) (pmc extract)?`
    );
    expect(resolve("Big Red")).toBe('No place is named "Big Red".');
    expect(() => findPlace(places, "Big Red")).toThrow(/get_map_details/);
    // Without typo matching, a misspelling is simply unknown.
    expect(matchPlace(places, "Gaet", { typos: false })).toEqual({ error: 'No place is named "Gaet".', rejection: { reason: "not_found", offered: 0 } });
  });

  it("places named spawn zones at their centre, using tarkov.dev's English zone names", () => {
    expect(findPlace(places, "Stronghold").position).toMatchObject({ x: 220, z: -25 });
    expect(spawnZoneName("ZoneOldAZS")).toBe("Old AZS");
    expect(spawnZoneName("BotZoneFloor1")).toBe("Floor1");
    expect(spawnZoneName("ZoneScavBase", "Stronghold")).toBe("Stronghold");
    expect(spawnZoneName("0327c5d1-cc7f-432f-92dc-f95fb4719f1b")).toBeNull();
  });

  it("names the level of a nearby place off the ground floor", () => {
    expect(nearestPlace(places, { x: 181, z: 185 }, customs)).toBe("Dorm room 314 marked key (door lock, 1 m, 3rd Floor)");
    expect(nearestPlace(places, { x: -20, z: 131 }, customs)).toBe("Smugglers' Boat (pmc extract, 1 m)");
  });

  it("takes back the labels the plan tools return, with their (kind, distance) notes", () => {
    for (const point of [{ x: 181, z: 185 }, { x: -20, z: 131 }]) {
      const label = nearestPlace(places, point, customs)!;
      const result = matchPlace(places, label);
      expect(result, label).toMatchObject({ match: "exact" });
      expect(label.startsWith("error" in result ? "" : result.place.name)).toBe(true);
    }
    expect(resolve("Crossroads (pmc extract)")).toBe("Crossroads (pmc extract) exact");
    expect(resolve("Smugglers' Boat (area, 0 m)")).toBe("Smugglers' Boat (pmc extract) exact");
    expect(stripPlaceAnnotation("Dorms (landmark, 45 m)")).toBe("Dorms");
    expect(stripPlaceAnnotation("Old Gas Station")).toBe("Old Gas Station");
    expect(stripPlaceAnnotation("(area, 0 m)")).toBe("(area, 0 m)");
  });
});

describe("key-lock areas", () => {
  it("needs three keys, or two sharing two words, close together", () => {
    expect(lockAreas(details()).map((area) => area.name)).toEqual(["Dorm", "Gas station"]);
    const spread = details({ locks: [lock("Dorm a key", 0, 0), lock("Dorm b key", 0, 200), lock("Dorm c key", 0, 400)] });
    expect(lockAreas(spread)).toEqual([]);
  });

  it("drops a group spread over a large part of a small map, as the keycard doors across the Lab", () => {
    const keycards = [lock("TerraGroup Labs keycard (Red)", 0, 0), lock("TerraGroup Labs keycard (Blue)", 100, 0), lock("TerraGroup Labs keycard (Green)", 50, 80)];
    // A 250 m map: locks 55 m from their centre span too much of it to be one place.
    const lab = details({ extracts: [extract("Elevator", "pmc", -50, -50), extract("Parking", "pmc", 150, 100)], spawns: [], transits: [], locks: keycards });
    expect(lockAreas(lab)).toEqual([]);
    // The same locks on a map ten times the size are one building.
    const large = details({ extracts: [extract("Far", "pmc", -1_000, -1_000), extract("Away", "pmc", 1_000, 1_000)], spawns: [], transits: [], locks: keycards });
    expect(lockAreas(large).map((area) => area.name)).toEqual(["TerraGroup Labs"]);
  });
});

describe("spawn zones", () => {
  it("names unnamed clusters after the nearest landmark and merges those by the same one", () => {
    const zones = spawnZones(customs, details());
    expect(zones.find((zone) => zone.zone === "Stronghold")).toMatchObject({ kind: "scav", points: 2, x: 220, z: -25 });
    expect(zones.filter((zone) => zone.kind === "pmc")).toEqual([
      expect.objectContaining({ zone: null, near: "Crossroads", points: 3, level: "Ground" }),
    ]);
  });
});

describe("plan checks", () => {
  it("bounds plans by the map and its data with a margin", () => {
    const area = planArea(customs, details());
    expect(isInArea(area, { x: 0, z: 0 })).toBe(true);
    expect(isInArea(area, { x: 750, z: 250 })).toBe(true);
    expect(isInArea(area, { x: 99_999, z: -99_999 })).toBe(false);
    expect(isInArea(planArea(customs, null), { x: 99_999, z: 0 })).toBe(false);
  });

  it("falls back to a default colour with a warning", () => {
    expect(matchColor("Blue", "#d46b6b")).toEqual({ color: "#78b6d2" });
    expect(matchColor(undefined, "#d46b6b")).toEqual({ color: "#d46b6b" });
    expect(matchColor("purple", "#d46b6b")).toEqual({
      color: "#d46b6b",
      warning: 'Colour "purple" is not available, so red was used. Colours: tan, green, orange, red, blue, white.',
    });
  });
});
