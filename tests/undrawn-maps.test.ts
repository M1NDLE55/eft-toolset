import { describe, expect, it } from "vitest";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { resolveMap } from "@/app/lib/maps/resolve";
import { countLootContainers, findUndrawnMap, getUndrawnMap, undrawnMapCoverage, undrawnMapCoverageText, undrawnMaps } from "@/app/lib/maps/undrawn";

describe("maps with no drawing yet", () => {
  it("lists End of the Line until tarkov.dev's drawn-map config has it", () => {
    expect(undrawnMaps.map((map) => map.key)).toEqual(["end-of-the-line"]);
    for (const map of undrawnMaps) expect(getMapConfig(map.key), map.key).toBeUndefined();
    expect(getUndrawnMap("end-of-the-line")?.name).toBe("End of the Line");
    expect(getUndrawnMap("customs")).toBeUndefined();
  });

  it("is found by key, name or a short name, and by nothing looser", () => {
    for (const reference of ["end-of-the-line", "End of the Line", "end of the line", "End of Line", "eol", "  EOL "]) {
      expect(findUndrawnMap(reference)?.key, reference).toBe("end-of-the-line");
    }
    for (const reference of ["", "line", "end", "customs"]) expect(findUndrawnMap(reference), reference).toBeNull();
  });

  it("refuses plans on it with a reason instead of 'no map matches'", () => {
    expect(() => resolveMap("End of the Line")).toThrow(/End of the Line has no drawn map yet/);
    expect(resolveMap("customs").key).toBe("customs");
  });

  it("counts loot containers by displayed name, most common first", () => {
    const named = (...names: string[]) => names.map((typeName) => ({ typeName }));
    expect(countLootContainers([])).toEqual([]);
    // tarkov.dev has several types called "Weapon box"; a tie goes by name.
    expect(countLootContainers(named("Safe", "Weapon box", "Drawer", "Weapon box", "Jacket", "Drawer", "Weapon box"))).toEqual([
      { name: "Weapon box", count: 3 },
      { name: "Drawer", count: 2 },
      { name: "Jacket", count: 1 },
      { name: "Safe", count: 1 },
    ]);
  });

  describe("what tarkov.dev has and lacks", () => {
    const at = { x: 0, y: 0, z: 0 };
    const extract = (name: string, faction: "pmc" | "shared") => ({ id: name, name, faction, position: at, outline: [], top: null, bottom: null });
    const bare: Parameters<typeof undrawnMapCoverage>[0] = {
      players: "4-8",
      raidDuration: 40,
      bosses: [{ name: "Povodyr", spawnChance: 1, locations: [], escorts: 0, spawnTimeSeconds: null, trigger: null }],
      extracts: [],
      transits: [],
      locks: [],
      lootContainers: [],
    };

    it("counts the drawing, extracts and loot as missing while the data has none", () => {
      const coverage = undrawnMapCoverage(bare);
      expect(coverage).toEqual({ has: ["raid details", "bosses"], missing: ["map drawing", "extracts", "loot"] });
      expect(undrawnMapCoverageText("End of the Line", coverage)).toBe(
        "tarkov.dev has published End of the Line's raid details and bosses, but no map drawing, extracts or loot yet"
      );
    });

    it("drops extracts from what's missing once they're out, and names the transit and the locked door", () => {
      const coverage = undrawnMapCoverage({
        ...bare,
        extracts: [extract("Flooded Basement", "shared"), extract("Povodyr's Path", "pmc")],
        transits: [{ id: "55", description: "Transit to Woods", position: at }],
        locks: [{ lockType: "door", needsPower: false, position: at, keyName: "Povodyr's key" }],
      });
      expect(coverage).toEqual({ has: ["raid details", "bosses", "extracts", "a transit", "a locked door"], missing: ["map drawing", "loot"] });
      expect(undrawnMapCoverageText("End of the Line", coverage)).toBe(
        "tarkov.dev has published End of the Line's raid details, bosses, extracts, a transit and a locked door, but no map drawing or loot yet"
      );
    });

    it("names loot containers once they're out, and counts only the drawing as missing", () => {
      const crate = { typeId: "crate", typeName: "Crate", position: at };
      const coverage = undrawnMapCoverage({ ...bare, extracts: [extract("Flooded Basement", "shared")], lootContainers: [crate, crate] });
      expect(coverage).toEqual({ has: ["raid details", "bosses", "an extract", "loot containers"], missing: ["map drawing"] });
      expect(undrawnMapCoverageText("End of the Line", coverage)).toBe(
        "tarkov.dev has published End of the Line's raid details, bosses, an extract and loot containers, but no map drawing yet"
      );
      expect(undrawnMapCoverage({ ...bare, lootContainers: [crate] }).has).toContain("a loot container");
    });

    it("says only that it's missing when the data has nothing else", () => {
      const coverage = undrawnMapCoverage({ ...bare, players: null, raidDuration: null, bosses: [] });
      expect(undrawnMapCoverageText("End of the Line", coverage)).toBe("tarkov.dev hasn't published End of the Line's map drawing, extracts or loot yet");
    });
  });
});
