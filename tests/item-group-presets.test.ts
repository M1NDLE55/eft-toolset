import { beforeEach, describe, expect, it } from "vitest";
import { GROUP_PRESETS } from "@/app/lib/item-groups/presets";
import { GROUP_STORE, createGroupFromPreset } from "@/app/lib/item-groups/store";
import { MAX_GROUP_ITEM_NAME_LENGTH, MAX_GROUP_ITEMS, MAX_GROUP_NAME_LENGTH, MAX_GROUPS } from "@/app/lib/item-groups/limits";
import { GROUP_PAGE_SIZE_STORE, pageWindow } from "@/app/lib/item-groups/page-size";
import { readStore } from "@/app/lib/storage/versioned-store";

beforeEach(() => localStorage.clear());

const preset = (id: string) => GROUP_PRESETS.find((candidate) => candidate.id === id)!;

describe("item group presets", () => {
  it("are distinct and fit in a group", () => {
    expect(new Set(GROUP_PRESETS.map((p) => p.id)).size).toBe(GROUP_PRESETS.length);
    expect(new Set(GROUP_PRESETS.map((p) => p.name.toLowerCase())).size).toBe(GROUP_PRESETS.length);
    for (const p of GROUP_PRESETS) {
      expect(p.name.length).toBeLessThanOrEqual(MAX_GROUP_NAME_LENGTH);
      expect(p.items.length).toBeGreaterThan(0);
      expect(p.items.length).toBeLessThanOrEqual(MAX_GROUP_ITEMS);
      expect(new Set(p.items).size, `${p.name} repeats an item`).toBe(p.items.length);
      for (const item of p.items) expect(item.length).toBeLessThanOrEqual(MAX_GROUP_ITEM_NAME_LENGTH);
    }
  });

  it("keeps Labs keycards to TerraGroup Labs cards, not keys", () => {
    for (const item of preset("labs-keycards").items) expect(item).toMatch(/keycard/i);
  });

  it("starts a new browser with no groups", () => {
    expect(readStore(GROUP_STORE)).toEqual([]);
  });

  it("adds a preset as a group of its own, numbering the name when it's taken", () => {
    expect(createGroupFromPreset(preset("medical"))).toBe("Medical items");
    expect(createGroupFromPreset(preset("medical"))).toBe("Medical items 2");
    expect(createGroupFromPreset(preset("injectors"))).toBe("Injectors");
    const groups = readStore(GROUP_STORE);
    expect(groups.map((group) => group.name)).toEqual(["Medical items", "Medical items 2", "Injectors"]);
    expect(groups[0].items).toEqual(preset("medical").items);
    groups[0].items.push("Changed");
    expect(preset("medical").items).not.toContain("Changed");
  });

  it("stops at the group cap", () => {
    localStorage.setItem(
      GROUP_STORE.key,
      JSON.stringify({ version: 1, data: Array.from({ length: MAX_GROUPS }, (_, index) => ({ name: `Group ${index}`, items: [] })) })
    );
    expect(() => createGroupFromPreset(preset("valuables"))).toThrow();
  });
});

describe("group pages", () => {
  it("shows 5 items a page until the visitor picks another size", () => {
    expect(readStore(GROUP_PAGE_SIZE_STORE)).toBe(5);
  });

  it("slices rows by page size, with 0 showing everything", () => {
    expect(pageWindow(93, 25, 1)).toEqual({ pages: 4, current: 1, start: 0, end: 25 });
    expect(pageWindow(93, 25, 4)).toEqual({ pages: 4, current: 4, start: 75, end: 93 });
    expect(pageWindow(93, 0, 3)).toEqual({ pages: 1, current: 1, start: 0, end: 93 });
  });

  it("keeps the page in range as items are removed", () => {
    expect(pageWindow(20, 10, 3)).toEqual({ pages: 2, current: 2, start: 10, end: 20 });
    expect(pageWindow(0, 10, 2)).toEqual({ pages: 1, current: 1, start: 0, end: 0 });
  });
});
