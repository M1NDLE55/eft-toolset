import { describe, expect, it } from "vitest";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { resolveMap } from "@/app/lib/maps/resolve";
import { findUndrawnMap, getUndrawnMap, undrawnMaps } from "@/app/lib/maps/undrawn";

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
});
