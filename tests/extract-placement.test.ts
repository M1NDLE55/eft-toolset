import { describe, expect, it } from "vitest";
import { getDefaultLayers } from "@/app/lib/maps/layer-options";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { placeBoxes } from "@/app/lib/maps/layers";

const pill = (x: number, y: number, width = 80, height = 16) => ({ left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 });

const overlaps = (a: ReturnType<typeof pill>, b: ReturnType<typeof pill>) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

describe("extract pill placement", () => {
  it("leaves pills that don't overlap where they are", () => {
    expect(placeBoxes([pill(0, 0), pill(200, 0)])).toEqual([
      { dx: 0, dy: 0 },
      { dx: 0, dy: 0 },
    ]);
  });

  it("moves every pill at one point clear of the others instead of hiding any", () => {
    const boxes = Array.from({ length: 6 }, () => pill(500, 500));
    const offsets = placeBoxes(boxes);
    expect(offsets[0]).toEqual({ dx: 0, dy: 0 });
    const placed = boxes.map((box, index) => ({
      left: box.left + offsets[index].dx,
      right: box.right + offsets[index].dx,
      top: box.top + offsets[index].dy,
      bottom: box.bottom + offsets[index].dy,
    }));
    for (let a = 0; a < placed.length; a++) for (let b = a + 1; b < placed.length; b++) expect(overlaps(placed[a], placed[b])).toBe(false);
  });

  it("moves a pill the nearest way first: a row above or below", () => {
    const [, second] = placeBoxes([pill(500, 500), pill(500, 500)]);
    expect(Math.abs(second.dy)).toBe(20);
    expect(second.dx).toBe(0);
  });

  it("doesn't move a pill that overlaps nothing, wherever it is on screen", () => {
    expect(placeBoxes([pill(500, 5000), pill(-300, 20)])).toEqual([
      { dx: 0, dy: 0 },
      { dx: 0, dy: 0 },
    ]);
  });
});

describe("default layers", () => {
  it("shows hazards on every map that has them", () => {
    expect(getDefaultLayers(getMapConfig("customs")!, null)).toContain("hazards");
  });
});
