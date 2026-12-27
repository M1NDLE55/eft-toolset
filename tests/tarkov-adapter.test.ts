import { beforeEach, describe, expect, it, vi } from "vitest";
import { TARKOV_OPERATIONS } from "@/app/lib/api/operations";
import {
  clearTarkovResourceCache,
  executeTarkovOperation,
  getAmmoItems,
  getGunPartLookup,
  getTaskIndex,
} from "@/app/lib/api/tarkov-server";
import { createTarkovFixtures } from "./fixtures/tarkov";
import type { ComposedItem } from "@/app/lib/cache/types";
import type { MapDetails } from "@/app/lib/types/raidPlanner";

let fixtures: Record<string, unknown> = createTarkovFixtures();

beforeEach(() => {
  fixtures = createTarkovFixtures();
  clearTarkovResourceCache();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const resource = new URL(String(input)).pathname.split("/").pop()!;
    const fixture = fixtures[resource];
    if (!fixture) return new Response("missing fixture", { status: 404 });
    return new Response(JSON.stringify(fixture), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
});

describe("Tarkov JSON adapter", () => {
  it("rejects malformed resource shapes before they enter the cache", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const resource = new URL(String(input)).pathname.split("/").pop()!;
      const body = resource === "items" ? { data: { items: [] } } : fixtures[resource];
      return new Response(JSON.stringify(body), { status: 200 });
    });
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" })
    ).rejects.toThrow(/invalid items data/i);
  });

  it("drops unsafe projected URLs", async () => {
    const weapon = (fixtures.items as { data: { items: { weapon: Record<string, unknown> } } }).data.items.weapon;
    const originalImage = weapon.gridImageLink;
    const originalWiki = weapon.wikiLink;
    weapon.gridImageLink = "javascript:alert(1)";
    weapon.wikiLink = "javascript:alert(1)";
    try {
      const detail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
        gameMode: "regular",
        name: "Test Rifle",
      }) as { gridImageLink: string | null; wikiLink: string | null };
      expect(detail.gridImageLink).toBeNull();
      expect(detail.wikiLink).toBeNull();
    } finally {
      weapon.gridImageLink = originalImage;
      weapon.wikiLink = originalWiki;
    }
  });

  it("serves a bounded stale copy when an upstream refresh fails and reports it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const initial = await executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, {
        gameMode: "regular",
      });
      vi.setSystemTime(Date.now() + 31 * 60_000);
      vi.mocked(globalThis.fetch).mockRejectedValue(new Error("offline"));
      const onStale = vi.fn();
      const secondOnStale = vi.fn();
      const firstRequest = executeTarkovOperation(
          TARKOV_OPERATIONS.itemCatalog,
          { gameMode: "regular" },
          { onStale }
      );
      const deduplicatedRequest = executeTarkovOperation(
        TARKOV_OPERATIONS.itemCatalog,
        { gameMode: "regular" },
        { onStale: secondOnStale }
      );
      await expect(firstRequest).resolves.toEqual(initial);
      await expect(deduplicatedRequest).resolves.toEqual(initial);
      expect(onStale).toHaveBeenCalledOnce();
      expect(secondOnStale).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("revalidates in the background without making callers wait", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const initial = await executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" });
      vi.setSystemTime(Date.now() + 10 * 60_000);
      let release: (() => void) | undefined;
      vi.mocked(globalThis.fetch).mockImplementation(
        () => new Promise((resolve) => {
          release = () => resolve(new Response("{}", { status: 500 }));
        })
      );
      const onStale = vi.fn();
      await expect(
        executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" }, { onStale })
      ).resolves.toEqual(initial);
      expect(onStale).not.toHaveBeenCalled();
      expect(release).toBeDefined();
      release?.();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses to serve data older than the stale limit when upstream is down", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" });
      vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
      vi.mocked(globalThis.fetch).mockRejectedValue(new Error("offline"));
      await expect(
        executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" })
      ).rejects.toMatchObject({ name: "TarkovUpstreamError" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not fail other callers when one caller disconnects during a shared load", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(
      (input) =>
        new Promise((resolve) => {
          const resource = new URL(String(input)).pathname.split("/").pop()!;
          setTimeout(() => resolve(new Response(JSON.stringify(fixtures[resource]), { status: 200 })), 10);
        })
    );
    const controller = new AbortController();
    const first = executeTarkovOperation(
      TARKOV_OPERATIONS.itemCatalog,
      { gameMode: "regular" },
      { signal: controller.signal }
    );
    const second = executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" });
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).resolves.toContainEqual(["weapon", "Test Rifle", "Rifle", "weapon.webp", "test-rifle"]);
  });

  it("rejects variables the operation does not declare", async () => {
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular", extra: 1 })
    ).rejects.toMatchObject({ name: "TarkovRequestError" });
  });

  it("looks items up by slug and requires exactly one of name or slug", async () => {
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, { gameMode: "regular", slug: "test-rifle" })
    ).resolves.toMatchObject({ name: "Test Rifle", normalizedName: "test-rifle" });
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, { gameMode: "regular", slug: "missing" })
    ).resolves.toBeNull();
    for (const variables of [
      { gameMode: "regular" },
      { gameMode: "regular", name: "Test Rifle", slug: "test-rifle" },
      { gameMode: "regular", slug: "Bad Slug" },
    ]) {
      await expect(executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, variables)).rejects.toMatchObject({
        name: "TarkovRequestError",
      });
    }
  });

  it("localizes the catalog and returns only its narrow projection", async () => {
    const result = await executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, {
      gameMode: "regular",
    });
    expect(result).toContainEqual(["weapon", "Test Rifle", "Rifle", "weapon.webp", "test-rifle"]);
  });

  it("joins item, pricing, slot, and preset data", async () => {
    const builds = await executeTarkovOperation(TARKOV_OPERATIONS.buildItems, {
      gameMode: "regular",
      ids: ["weapon", "mod"],
    });
    expect(builds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "weapon",
          traderPriceRUB: 40_000,
          fleaPriceRUB: 55_000,
          defaultAmmoName: "Test Ammo",
          defaultPresetId: "preset",
          slots: [expect.objectContaining({ name: "Scope", allowedItemIds: ["mod"] })],
        }),
        expect.objectContaining({
          id: "mod",
          ergonomics: -2,
          recoilModifier: -0.05,
          conflictingItemIds: ["other"],
        }),
      ])
    );

    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.preset, {
        gameMode: "regular",
        id: "preset",
      })
    ).resolves.toEqual({ baseItemId: "weapon", itemIds: ["weapon", "mod", "mod"] });

    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.pickItems, {
        gameMode: "regular",
        ids: ["mod"],
      })
    ).resolves.toEqual([
      expect.objectContaining({
        id: "mod",
        traderPriceRUB: 10_000,
        fleaPriceRUB: 12_000,
        recoilModifier: -0.05,
      }),
    ]);
  });

  it("projects trader details, allowed ammo, and ammo stats", async () => {
    const [weapon] = (await executeTarkovOperation(TARKOV_OPERATIONS.buildItems, {
      gameMode: "regular",
      ids: ["weapon"],
    })) as Record<string, unknown>[];
    expect(weapon).toMatchObject({
      normalizedName: "test-rifle",
      traderPriceRUB: 40_000,
      traderName: "Tester",
      traderLevel: 3,
      allowedAmmoIds: ["ammo"],
    });
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.ammoItems, { gameMode: "regular", ids: ["ammo", "mod"] })
    ).resolves.toEqual([
      expect.objectContaining({ id: "ammo", damage: 54, penetrationPower: 31, projectileCount: 1, traderLevel: 2 }),
    ]);
  });

  it("gives weapons their default preset's trader offers and names the task an offer is locked behind", async () => {
    const items = (fixtures.items as { data: { items: Record<string, Record<string, unknown>> } }).data.items;
    items.weapon.buyFromTrader = [];
    items.preset.buyFromTrader = [{ trader: "trader", priceRUB: 60_000, minTraderLevel: 1, taskUnlock: "task" }];
    items.mod.buyFromTrader = [{ trader: "trader", priceRUB: 10_000, minTraderLevel: 1, taskUnlock: "task" }];
    const unlock = { id: "task", name: "Test Task", trader: "Tester", minPlayerLevel: 10 };

    const [weapon] = (await executeTarkovOperation(TARKOV_OPERATIONS.buildItems, {
      gameMode: "regular",
      ids: ["weapon"],
    })) as Record<string, unknown>[];
    expect(weapon).toMatchObject({
      traderPriceRUB: 60_000,
      traderName: "Tester",
      traderLevel: 1,
      traderTask: "Test Task",
      traderOffers: [{ trader: "Tester", priceRUB: 60_000, level: 1, taskUnlock: unlock, preset: "Test Preset" }],
    });
    expect(weapon).not.toHaveProperty("barterOffers");
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.pickItems, { gameMode: "regular", ids: ["mod"] })
    ).resolves.toEqual([expect.objectContaining({ traderPriceRUB: 10_000, traderTask: "Test Task" })]);

    const detail = (await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Rifle",
    })) as { buyFor: unknown[] };
    expect(detail.buyFor).toEqual([
      { vendor: { name: "Tester" }, priceRUB: 60_000, minTraderLevel: 1, taskUnlock: unlock, preset: "Test Preset" },
      { vendor: { name: "Flea Market" }, priceRUB: 55_000 },
    ]);

    items.weapon.buyFromTrader = [{ trader: "trader", priceRUB: 30_000, minTraderLevel: 2 }];
    clearTarkovResourceCache();
    const lookup = await getGunPartLookup("regular");
    expect(lookup.get("weapon")?.traderOffers).toEqual([
      { trader: "Tester", priceRUB: 30_000, level: 2 },
      { trader: "Tester", priceRUB: 60_000, level: 1, taskUnlock: unlock, preset: "Test Preset" },
    ]);
  });

  it("prices barters that give an item at what their inputs cost to buy", async () => {
    const barters = (fixtures.barters as { data: Record<string, unknown>[] }).data;
    barters.push(
      {
        trader: "trader",
        minTraderLevel: 1,
        taskUnlock: "task",
        requiredItems: [{ item: "mod", count: 2 }, { item: "ammo", count: 10 }],
        offeredItem: { item: "preset", count: 1 },
      },
      { trader: "trader", minTraderLevel: 3, requiredItems: [{ item: "key", count: 1 }], offeredItem: { item: "weapon", count: 1 } },
      { trader: "trader", minTraderLevel: 2, requiredItems: [{ item: "mod", count: 1 }], offeredItem: { item: "ammo", count: 100 } }
    );
    const lookup = await getGunPartLookup("regular");
    const weapon = lookup.get("weapon")!;
    expect(weapon.barterOffers).toEqual([
      {
        trader: "Tester",
        priceRUB: 21_500,
        level: 1,
        taskUnlock: { id: "task", name: "Test Task", trader: "Tester", minPlayerLevel: 10 },
        preset: "Test Preset",
        requiredItems: [
          { name: "Test Mod", count: 2, traderOffers: [{ trader: "Tester", priceRUB: 10_000, level: null }], fleaPriceRUB: 12_000 },
          { name: "Test Ammo", count: 10, traderOffers: [{ trader: "Tester", priceRUB: 150, level: 2 }], fleaPriceRUB: null },
        ],
        count: 1,
      },
      {
        trader: "Tester",
        priceRUB: null,
        level: 3,
        requiredItems: [{ name: "Test Key", count: 1, traderOffers: [], fleaPriceRUB: null }],
        count: 1,
      },
    ]);
    expect(weapon.barterPriceRUB).toBe(21_500);
    expect(lookup.get("mod")).toMatchObject({ barterOffers: [], barterPriceRUB: null });

    const [ammo] = await getAmmoItems("regular", ["ammo"], { barters: true });
    expect(ammo).toMatchObject({ barterPriceRUB: 100, barterOffers: [expect.objectContaining({ count: 100, level: 2 })] });

    const detail = (await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Rifle",
    })) as { bartersFor: { priceRUB: number | null; level: number | null; requiredItems: unknown[] }[] };
    expect(detail.bartersFor.map((barter) => [barter.priceRUB, barter.level])).toEqual([
      [21_500, 1],
      [null, 3],
    ]);
    expect(detail.bartersFor[1].requiredItems).toEqual([{ name: "Test Key", count: 1 }]);
  });

  it("indexes each task's prerequisites and trader levels", async () => {
    const tasks = (fixtures.tasks as { data: { tasks: Record<string, Record<string, unknown>> } }).data.tasks;
    tasks.later = {
      id: "later",
      name: "later-name",
      normalizedName: "later-task",
      trader: "trader",
      factionName: "USEC",
      taskRequirements: [{ task: "task", status: ["complete"] }, { task: "unknown" }],
      traderRequirements: [
        { trader: "trader", requirementType: "level", compareMethod: ">=", value: 2 },
        { trader: "trader", requirementType: "reputation", compareMethod: ">=", value: 0.2 },
      ],
    };
    (fixtures.tasks_en as { data: Record<string, string> }).data["later-name"] = "Later Task";
    const index = await getTaskIndex("regular");
    expect(index.get("later")).toEqual({
      id: "later",
      name: "Later Task",
      normalizedName: "later-task",
      trader: "Tester",
      minPlayerLevel: 0,
      faction: "USEC",
      requires: [
        { id: "task", status: ["complete"] },
        { id: "unknown", status: [] },
      ],
      traderLevels: [{ trader: "Tester", level: 2 }],
    });

    tasks.later.taskRequirements = [{ task: "task", status: "complete" }];
    clearTarkovResourceCache();
    await expect(getTaskIndex("regular")).rejects.toThrow("invalid tasks data");
  });

  it("composes task, barter, craft, and trader relations", async () => {
    const detail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Rifle",
    });
    expect(detail).toEqual(
      expect.objectContaining({
        name: "Test Rifle",
        buyFor: expect.arrayContaining([
          { vendor: { name: "Tester" }, priceRUB: 40_000, minTraderLevel: 3 },
          { vendor: { name: "Flea Market" }, priceRUB: 55_000 },
        ]),
        sellFor: expect.arrayContaining([
          { vendor: { name: "Flea Market" }, priceRUB: 50_000 },
        ]),
        fleaMarketFee: expect.any(Number),
        usedInTasks: [
          expect.objectContaining({
            name: "Test Task",
            trader: { name: "Tester" },
            objectives: [expect.objectContaining({ description: "Find the rifle" })],
          }),
        ],
        bartersUsing: [
          expect.objectContaining({
            level: 2,
            trader: { name: "Tester" },
            rewardItems: [{ item: { name: "Reward", normalizedName: "reward" }, quantity: 1 }],
          }),
        ],
        craftsUsing: [
          expect.objectContaining({
            level: 3,
            station: { name: "Workbench" },
            rewardItems: [{ item: { name: "Reward", normalizedName: "reward" }, quantity: 2 }],
          }),
        ],
      })
    );
  });

  it("lists the barters and crafts that give an item, and its facts", async () => {
    const reward = (await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, { gameMode: "regular", name: "Reward" })) as ComposedItem;
    expect(reward.bartersGiving).toEqual([
      expect.objectContaining({
        trader: { name: "Tester" },
        level: 2,
        requiredItems: [{ item: { name: "Test Rifle", normalizedName: "test-rifle" }, quantity: 2 }],
      }),
    ]);
    expect(reward.craftsGiving).toEqual([
      expect.objectContaining({ station: { name: "Workbench" }, level: 3, rewardItems: [expect.objectContaining({ quantity: 2 })] }),
    ]);
    const mod = (await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, { gameMode: "regular", name: "Test Mod" })) as ComposedItem;
    expect(mod.info).toMatchObject({ description: null, weight: 0.2, lastLowPrice: 12_000, categories: [] });
  });

  it("lists only tasks and objectives that need the item, not any-item objectives", async () => {
    // tarkov.dev expands "Sell any items to <trader>" into every sellable item ID.
    const everyItem = ["weapon", ...Array.from({ length: 3_300 }, (_, index) => `filler-${index}`)];
    const tasks = fixtures.tasks as { data: { tasks: Record<string, unknown> } };
    tasks.data.tasks["any-item"] = {
      id: "any-item",
      name: "any-item-name",
      trader: "trader",
      objectives: [
        { description: "sell-any", type: "sellItem", items: everyItem },
        { description: "sell-any", type: "sellItem", items: [] },
      ],
    };
    tasks.data.tasks.mixed = {
      id: "mixed",
      name: "mixed-name",
      trader: "trader",
      objectives: [
        { description: "sell-any", type: "sellItem", items: everyItem },
        { description: "extract", type: "extract" },
        { description: "plant-rifle", type: "plantItem", items: ["weapon", "mod"] },
      ],
    };
    Object.assign((fixtures.tasks_en as { data: Record<string, string> }).data, {
      "any-item-name": "Any Item Task",
      "mixed-name": "Mixed Task",
      "sell-any": "Sell any items to Tester",
      extract: "Survive and extract",
      "plant-rifle": "Stash the rifle",
    });

    const detail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Rifle",
    }) as { usedInTasks: { name: string; objectives: { description: string | null }[] }[] };
    expect(
      detail.usedInTasks.map(({ name, objectives }) => ({
        name,
        objectives: objectives.map(({ description }) => ({ description })),
      }))
    ).toEqual([
      { name: "Test Task", objectives: [{ description: "Find the rifle" }] },
      { name: "Mixed Task", objectives: [{ description: "Stash the rifle" }] },
    ]);

    const [group] = await executeTarkovOperation(TARKOV_OPERATIONS.groupItems, {
      gameMode: "regular",
      names: ["Test Rifle"],
    }) as { usedInTasks: { name: string }[] }[];
    expect(group.usedInTasks).toEqual([{ name: "Test Task" }, { name: "Mixed Task" }]);

    const modDetail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Mod",
    }) as { usedInTasks: { name: string }[] };
    expect(modDetail.usedInTasks.map(({ name }) => name)).toEqual(["Mixed Task"]);
  });

  it("joins the hideout upgrades that consume an item and the station slots it is installed in", async () => {
    const detail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "pve",
      name: "Test Mod",
    }) as { hideoutRequirements: unknown[]; hideoutSlots: unknown[] };
    expect(detail.hideoutRequirements).toEqual([
      { station: { name: "Workbench" }, level: 1, count: 2, foundInRaid: true },
      { station: { name: "Workbench" }, level: 2, count: 3, foundInRaid: false },
    ]);
    expect(detail.hideoutSlots).toEqual([{ station: { name: "Workbench" }, level: 2, slots: 5 }]);
    expect(vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url))).toContain(
      "https://json.tarkov.dev/pve/hideout"
    );
  });

  it("rejects malformed hideout levels", async () => {
    const hideout = fixtures.hideout as { data: { station: { levels: unknown } } };
    hideout.data.station.levels = [{ level: 1, itemRequirements: [{ item: "mod", count: "two" }] }];
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, { gameMode: "regular", name: "Test Mod" })
    ).rejects.toThrow(/invalid hideout data/i);
  });

  it("keeps each objective's type, count, found-in-raid flag, and the task's faction", async () => {
    const tasks = fixtures.tasks as { data: { tasks: Record<string, Record<string, unknown>> } };
    Object.assign(tasks.data.tasks.task, {
      factionName: "USEC",
      objectives: [
        { description: "task-objective", type: "findItem", count: 2, foundInRaid: true, optional: false, items: ["weapon"] },
        { description: "task-objective", type: "giveItem", count: 2, foundInRaid: true, items: ["weapon", "mod"] },
      ],
    });
    const detail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Rifle",
    }) as { usedInTasks: { faction: string | null; objectives: unknown[] }[] };
    expect(detail.usedInTasks[0].faction).toBe("USEC");
    expect(detail.usedInTasks[0].objectives).toEqual([
      { description: "Find the rifle", type: "findItem", count: 2, foundInRaid: true, optional: false, alternatives: 0 },
      { description: "Find the rifle", type: "giveItem", count: 2, foundInRaid: true, optional: false, alternatives: 1 },
    ]);
  });

  it("flags flea-banned items, the flea level, weapon build sizes, and craft tools", async () => {
    const items = (fixtures.items as { data: { items: Record<string, Record<string, unknown>> } }).data.items;
    Object.assign(items.ammo, { types: ["ammo", "noFlea"], minLevelForFlea: 0, lastLowPrice: 90 });
    Object.assign(items.mod, { minLevelForFlea: 35 });
    Object.assign(items.weapon.properties as Record<string, unknown>, { defaultWidth: 5, defaultHeight: 2 });
    const crafts = fixtures.crafts as { data: { requiredItems: unknown[] }[] };
    crafts.data[0].requiredItems.push({ item: "mod", count: 1, attributes: { tool: true } });

    const [ammo, mod, weapon] = await executeTarkovOperation(TARKOV_OPERATIONS.groupItems, {
      gameMode: "regular",
      names: ["Test Ammo", "Test Mod", "Test Rifle"],
    }) as { fleaBanned: boolean; fleaMinLevel: number | null; weapon?: unknown; sellFor: { vendor: { name: string } }[] }[];
    expect(ammo).toMatchObject({ fleaBanned: true, fleaMinLevel: 0 });
    expect(ammo.sellFor.map((offer) => offer.vendor.name)).not.toContain("Flea Market");
    expect(mod).toMatchObject({ fleaBanned: false, fleaMinLevel: 35 });
    expect(mod.weapon).toBeUndefined();
    expect(weapon.weapon).toEqual({ defaultWidth: 5, defaultHeight: 2 });

    const detail = await executeTarkovOperation(TARKOV_OPERATIONS.itemDetail, {
      gameMode: "regular",
      name: "Test Mod",
    }) as { craftsUsing: { requiredItems: { item: { name: string }; tool?: boolean }[] }[] };
    expect(detail.craftsUsing[0].requiredItems).toEqual([
      expect.not.objectContaining({ tool: true }),
      expect.objectContaining({ item: expect.objectContaining({ name: "Test Mod" }), tool: true }),
    ]);
  });

  it("joins map reference IDs without exposing the bulk map payload", async () => {
    const map = await executeTarkovOperation(TARKOV_OPERATIONS.mapDetails, {
      gameMode: "regular",
      mapKey: "factory",
    });
    expect(map).toEqual(
      expect.objectContaining({
        key: "factory",
        extracts: [
          expect.objectContaining({ name: "Gate", transferItem: null }),
          expect.objectContaining({ name: "Car V-Ex", transferItem: { name: "Test Rifle", count: 1, normalizedName: "test-rifle" } }),
        ],
        locks: [expect.objectContaining({ keyName: "Test Key", keyNormalizedName: "test-key" })],
        lootContainers: [
          expect.objectContaining({ typeId: "crate", typeName: "Supply crate" }),
        ],
        stationaryWeapons: [expect.objectContaining({ name: "Mounted gun" })],
      })
    );
  });

  it("keeps transit zones, floor heights and conditions", async () => {
    const map = (await executeTarkovOperation(TARKOV_OPERATIONS.mapDetails, {
      gameMode: "regular",
      mapKey: "factory",
    })) as MapDetails;
    expect(map.transits).toEqual([
      {
        id: "12",
        description: "Transit to Woods",
        conditions: "Keycard required",
        position: { x: 24, y: 1, z: 60 },
        outline: [
          { x: 20, z: 57 },
          { x: 28, z: 57 },
          { x: 28, z: 63 },
          { x: 20, z: 63 },
        ],
        top: 3.7,
        bottom: 0.78,
      },
      {
        id: "13",
        description: "FAC_TRANSIT_13_DESC",
        conditions: null,
        position: { x: 10, y: 0, z: -50 },
        outline: [],
        top: null,
        bottom: null,
      },
    ]);
  });

  it("names a transit tarkov.dev hasn't translated after the map it leads to, and only then", async () => {
    const data = (fixtures.maps as { data: { maps: Record<string, Record<string, unknown>> } }).data;
    const factory = data.maps.map;
    // As Woods' transits to End of the Line first came: the code translated as itself.
    data.maps["6abfb97d7cf98258c40ebf11"] = { normalizedName: "end-of-the-line", name: "6abfb97d7cf98258c40ebf11 Name" };
    (factory.transits as Record<string, unknown>[]).push(
      { id: "101", description: "tr_woods_eol_01_DESC", map: "6abfb97d7cf98258c40ebf11", position: { x: 1, y: 0, z: 1 } },
      { id: "102", description: "tr_woods_eol_02_DESC", map: "6abfb97d7cf98258c40ebf11", position: { x: 2, y: 0, z: 2 } },
      // Translated: tarkov.dev's name stands, whatever the map it leads to.
      { id: "103", description: "FAC_TRANSIT_12_DESC", map: "6abfb97d7cf98258c40ebf11", position: { x: 3, y: 0, z: 3 } },
      // Leading to a map with no English name: the code, as before.
      { id: "104", description: "tr_unknown_DESC", map: "nowhere", position: { x: 4, y: 0, z: 4 } }
    );
    Object.assign((fixtures.maps_en as { data: Record<string, string> }).data, {
      "6abfb97d7cf98258c40ebf11 Name": "End of the Line",
      tr_woods_eol_01_DESC: "tr_woods_eol_01_DESC",
      tr_woods_eol_02_DESC: "tr_woods_eol_02_DESC",
    });
    const map = (await executeTarkovOperation(TARKOV_OPERATIONS.mapDetails, {
      gameMode: "regular",
      mapKey: "factory",
    })) as MapDetails;
    expect(map.transits.map((transit) => [transit.id, transit.description])).toEqual([
      ["12", "Transit to Woods"],
      ["13", "FAC_TRANSIT_13_DESC"],
      ["101", "Transit to End of the Line"],
      ["102", "Transit to End of the Line"],
      ["103", "Transit to Woods"],
      ["104", "tr_unknown_DESC"],
    ]);
  });

  it("names spawn zones and bosses from the map translations, skipping malformed bosses", async () => {
    const map = (await executeTarkovOperation(TARKOV_OPERATIONS.mapDetails, {
      gameMode: "regular",
      mapKey: "factory",
    })) as MapDetails;
    expect(map.spawns.map((spawn) => spawn.zoneLabel ?? null)).toEqual(["Stronghold", "Stronghold", null]);
    expect(map.bosses).toEqual([
      {
        name: "Reshala",
        spawnChance: 0.5,
        locations: [
          { zone: "ZoneScavBase", name: "Stronghold", chance: 0.5 },
          { zone: "ZoneDormitory", name: "Dorms", chance: 0.5 },
        ],
        escorts: 4,
        escortKinds: [{ mob: "followerBully", name: "Follower bully" }],
        spawnTimeSeconds: null,
        trigger: null,
      },
    ]);
  });

  it("spells out mob names tarkov.dev left untranslated", async () => {
    const { readableMobName } = await import("@/app/lib/api/tarkov-server");
    expect(readableMobName("infectedScreamer")).toBe("Infected screamer");
    expect(readableMobName("Reshala")).toBe("Reshala");
    expect(readableMobName("AF")).toBe("AF");
    expect(readableMobName("Infected Tagilla")).toBe("Infected Tagilla");
    // Season 2's mobs, until tarkov.dev translates them: only the untranslated text is replaced.
    expect(readableMobName("bossPovadyr")).toBe("Povodyr");
    expect(readableMobName("bossPovadyr Guard")).toBe("Povodyr Guard");
    expect(readableMobName("bossPovadyrPhantom Guard")).toBe("Povodyr Phantom Guard");
    expect(readableMobName("untarPatrolman")).toBe("UNTAR Patrolman");
    expect(readableMobName("untarQRF")).toBe("UNTAR QRF");
    expect(readableMobName("untarSecurity")).toBe("UNTAR Security");
    expect(readableMobName("untarSniper")).toBe("UNTAR Sniper");
    expect(readableMobName("Povadyr")).toBe("Povadyr");
  });

  it("ranks flea movers and sell value per slot for the market board", async () => {
    const items = (fixtures.items as { data: { items: Record<string, Record<string, unknown>> } }).data.items;
    Object.assign(items.weapon, { types: ["gun", "barter"] });
    Object.assign(items.mod, {
      basePrice: 10_000,
      avg24hPrice: 13_000,
      changeLast48hPercent: -12,
      types: ["barter"],
      sellToTrader: [{ trader: "trader", priceRUB: 30_000 }],
    });
    // Thinly traded parts and implausible swings are not market moves.
    Object.assign(items.ammo, { lastLowPrice: 40_000, avg24hPrice: 40_000, changeLast48hPercent: 20, types: ["ammo"] });
    items.spike = { id: "spike", name: "spike-name", lastLowPrice: 90_000, avg24hPrice: 90_000, changeLast48hPercent: 900, types: ["barter"] };
    const board = (await executeTarkovOperation(TARKOV_OPERATIONS.marketBoard, { gameMode: "regular" })) as {
      risers: { name: string; price: number; vendor: string; changeLast48hPercent: number }[];
      fallers: { name: string; price: number; changeLast48hPercent: number }[];
      perSlot: { name: string; price: number; perSlot: number; vendor: string }[];
    };
    expect(board.risers.map((row) => row.name)).toEqual(["Test Rifle"]);
    expect(board.risers[0]).toMatchObject({ price: 50_000, vendor: "Flea", changeLast48hPercent: 5 });
    expect(board.fallers).toHaveLength(1);
    expect(board.fallers[0]).toMatchObject({ price: 12_000, changeLast48hPercent: -12 });
    // Weapons are left out of the per-slot list, and the best sell here is the trader.
    expect(board.perSlot.some((row) => row.name === "Test Rifle")).toBe(false);
    expect(board.perSlot[0]).toMatchObject({ name: board.fallers[0].name, price: 30_000, perSlot: 30_000 });
    expect(board.perSlot[0].vendor).not.toBe("Flea");
  });

  it("rejects variables outside the operation contract", async () => {
    await expect(
      executeTarkovOperation(TARKOV_OPERATIONS.buildItems, {
        gameMode: "regular",
        ids: Array.from({ length: 101 }, (_, index) => String(index)),
      })
    ).rejects.toMatchObject({ name: "TarkovRequestError" });
  });

  it("deduplicates upstream resource loads within the server TTL", async () => {
    await executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" });
    await executeTarkovOperation(TARKOV_OPERATIONS.itemCatalog, { gameMode: "regular" });

    const urls = vi.mocked(globalThis.fetch).mock.calls.map(([input]) => String(input));
    expect(urls.filter((url) => url.endsWith("/items"))).toHaveLength(1);
    expect(urls.filter((url) => url.endsWith("/items_en"))).toHaveLength(1);
  });

  it("stops waiting promptly when the caller disconnects", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(
      (input) =>
        new Promise((resolve) => {
          const resource = new URL(String(input)).pathname.split("/").pop()!;
          setTimeout(
            () => resolve(new Response(JSON.stringify(fixtures[resource]), { status: 200 })),
            25
          );
        })
    );
    const controller = new AbortController();
    const request = executeTarkovOperation(
      TARKOV_OPERATIONS.itemCatalog,
      { gameMode: "regular" },
      { signal: controller.signal }
    );

    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
});
