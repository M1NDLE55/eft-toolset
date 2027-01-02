import L from "leaflet";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KnightVisuals } from "@/app/components/knight/visuals";
import { projectToWorld, staticTileLayer, worldBounds } from "@/app/components/knight/visuals/map-projection";
import { snapshotDate } from "@/app/components/knight/visuals/shared";
import { getMapCRS, gameToLatLng } from "@/app/lib/maps/coords";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import type {
  KnightVisual,
  KnightVisualAmmoChart,
  KnightVisualBuild,
  KnightVisualItem,
  KnightVisualItemList,
  KnightVisualMap,
  KnightVisualQuest,
  KnightVisualQuestProgress,
  KnightVisualWeapon,
} from "@/app/lib/knight/api-types";

const SITE = "https://www.eft-toolset.com";

const AMMO: KnightVisualAmmoChart = {
  kind: "ammo_chart",
  caliber: "5.45x39mm",
  weaponName: "AK-74N",
  url: `${SITE}/ammo/5-45x39mm`,
  rounds: [
    { name: "5.45x39mm PS gs", shortName: "PS", damage: 50, projectiles: 1, penetration: 28, priceRUB: 120, source: "Prapor LL1" },
    { name: "5.45x39mm BS gs", shortName: "BS", damage: 45, projectiles: 1, penetration: 54, priceRUB: 1100, source: "Flea", armorDamagePercent: 57 },
    { name: "5.45x39mm BT gs", shortName: "BT", damage: 44, projectiles: 1, penetration: 37, priceRUB: null, source: null },
  ],
};

const ITEM: KnightVisualItem = {
  kind: "item",
  name: "Graphics card",
  shortName: "GPU",
  url: `${SITE}/item/graphics-card`,
  image: "https://assets.tarkov.dev/57347ca924597744596b4e71-grid-image.webp",
  slots: 2,
  fleaPriceRUB: 460000,
  fleaNetRUB: 420000,
  fleaFeeRUB: 40000,
  bestTraderName: "Therapist",
  bestTraderRUB: 310000,
  bestSellSource: "Flea",
  bestSellRUB: 420000,
  perSlotRUB: 210000,
  change48hPercent: 4.2,
  neededTotal: 2,
  neededFir: 2,
  neededQuests: ["Farming - Part 4"],
  progressKnown: true,
};

const ITEM_LIST: KnightVisualItemList = {
  kind: "item_list",
  totalSellRUB: 96000,
  rows: [
    { name: "Bolts", count: 4, unitSellRUB: 9000, lineSellRUB: 36000, image: "https://assets.tarkov.dev/bolts.webp", url: `${SITE}/item/bolts` },
    { name: "Gas analyzer", count: 2, unitSellRUB: 30000, lineSellRUB: 60000, neededTotal: 1, neededFir: 1 },
  ],
};

const BUILD: KnightVisualBuild = {
  kind: "build",
  name: "Budget M4",
  weaponName: "Colt M4A1",
  caliber: "5.56x45mm",
  weaponImage: "https://assets.tarkov.dev/m4a1.webp",
  shareUrl: `${SITE}/gun-builder/share#b=abc123`,
  costRUB: 236840,
  budgetLeftRUB: 13160,
  ergonomics: 52.5,
  recoilVertical: 48,
  recoilHorizontal: 162,
  weightKg: 3.41,
  ammo: { name: "M855A1", damage: 49, penetration: 44, priceRUB: 980, source: "Peacekeeper LL3" },
  parts: [
    { slot: "Stock", name: "Magpul CTR", priceRUB: 9000, source: "Flea" },
    { slot: "Muzzle", name: "SureFire SF3P", priceRUB: 22000, source: "Peacekeeper LL2" },
  ],
  requiredTasks: ["Gunsmith - Part 3"],
};

const WEAPON: KnightVisualWeapon = {
  kind: "weapon",
  name: "AK-74N",
  caliber: "5.45x39mm",
  fireRate: 650,
  image: "https://assets.tarkov.dev/ak74n.webp",
  url: `${SITE}/item/ak-74n`,
  ammoPageUrl: `${SITE}/ammo/5-45x39mm`,
  ergonomics: 44,
  recoilVertical: 120,
  recoilHorizontal: 300,
  weightKg: 3.2,
};

const CUSTOMS: KnightVisualMap = {
  kind: "map",
  mapKey: "customs",
  mapName: "Customs",
  title: "Dorms run",
  planKind: "raid",
  url: `${SITE}/maps/customs`,
  shareUrl: `${SITE}/maps/share#p=xyz`,
  route: [
    { x: 300, z: -120 },
    { x: 180, z: 40 },
    { x: -200, z: 150 },
  ],
  pins: [
    { kind: "extract", label: "ZB-1011", x: 10, z: -100 },
    { kind: "boss", label: "Reshala", x: 200, z: 160, detail: "Dorms" },
    { kind: "transit", label: "To Factory", x: -300, z: 90 },
  ],
  bosses: [{ name: "Reshala", spawnChance: 0.33 }],
  quests: [{ id: "q1", name: "Bad Rep Evidence", trader: "Therapist" }],
  extractCount: 9,
  routeDistance: 640,
};

const INTERCHANGE: KnightVisualMap = {
  kind: "map",
  mapKey: "interchange",
  mapName: "Interchange",
  url: `${SITE}/maps/interchange`,
  pins: [
    { kind: "boss", label: "Killa", x: 0, z: 0 },
    { kind: "extract", label: "Emercom", x: 200, z: -300 },
  ],
  bosses: [{ name: "Killa", spawnChance: 33 }],
};

const QUEST: KnightVisualQuest = {
  kind: "quest",
  name: "Gunsmith - Part 1",
  trader: "Mechanic",
  url: `${SITE}/quests/gunsmith-part-1`,
  minLevel: 2,
  maps: ["Any"],
  kappa: true,
  lightkeeper: false,
  faction: null,
  state: "available",
  objectives: [
    { description: "Modify an MP-133", done: true },
    { description: "Hand over the weapon", done: false, optional: true },
  ],
  neededItems: [{ name: "MP-133", count: 1, fir: true }],
};

const PROGRESS: KnightVisualQuestProgress = {
  kind: "quest_progress",
  level: 23,
  faction: "USEC",
  completedCount: 84,
  totalCount: 240,
  availableCount: 17,
  kappaDone: 60,
  kappaTotal: 190,
  availableQuests: [{ name: "Shootout Picnic", trader: "Jaeger", maps: ["Woods"] }],
  url: `${SITE}/quests`,
};

describe("Knight visual cards", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  function render(visuals: KnightVisual[], createdAt?: number) {
    act(() => root.render(<KnightVisuals visuals={visuals} createdAt={createdAt} />));
    return host;
  }

  const card = (kind: string, index = 0) => host.querySelectorAll(`[data-knight-visual="${kind}"]`)[index] as HTMLElement;
  const link = (scope: Element, text: string) => [...scope.querySelectorAll("a")].find((a) => a.textContent?.includes(text)) as HTMLAnchorElement | undefined;

  it("draws the real ballistics chart and reads out the round in focus", () => {
    render([AMMO]);
    const ammo = card("ammo_chart");
    expect(ammo.textContent).toContain("5.45x39mm Ballistics");
    expect(ammo.textContent).toContain("For the AK-74N");
    expect(ammo.querySelector('svg[aria-label="Scatter plot of penetration against total damage"]')).not.toBeNull();
    const points = ammo.querySelectorAll('g[role="button"]');
    expect(points).toHaveLength(3);
    const chartLink = link(ammo, "Ammo chart");
    expect(chartLink?.href).toBe(`${SITE}/ammo/5-45x39mm`);
    expect(chartLink?.target).toBe("_blank");
    // Highest penetration first by default, with the class strip.
    expect(ammo.querySelector("[data-knight-round]")?.getAttribute("data-knight-round")).toBe("5.45x39mm BS gs");
    expect(ammo.querySelector('[aria-label="Effective through armor class 5"]')).not.toBeNull();
    // Focusing a point switches the readout to that round.
    const ps = [...points].find((point) => point.getAttribute("aria-label")?.startsWith("5.45x39mm PS gs")) as SVGGElement;
    act(() => {
      ps.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    const readout = ammo.querySelector("[data-knight-round]") as HTMLElement;
    expect(readout.getAttribute("data-knight-round")).toBe("5.45x39mm PS gs");
    expect(readout.textContent).toContain("Prapor LL1");
    expect(readout.textContent).toContain("Round");
  });

  it("shows an item's picture, keep verdict, flea against trader and the 48h move", () => {
    render([ITEM]);
    const item = card("item");
    expect(item.querySelector("img")?.getAttribute("src")).toBe(ITEM.image);
    expect(item.textContent).toContain("Keep · 2 FIR");
    expect(item.querySelector('[data-sell="flea"]')?.textContent).toContain("420");
    expect(item.querySelector('[data-sell="trader"]')?.textContent).toContain("Therapist");
    expect(item.textContent).toContain("+4.2% 48h");
    expect(item.textContent).toContain("Per slot");
    expect(link(item, "Graphics card")?.href).toBe(ITEM.url);
  });

  it("says when no open quest needs an item", () => {
    render([{ ...ITEM, neededTotal: 0, neededFir: 0, neededQuests: [] }]);
    expect(card("item").textContent).toContain("Not needed for open quests");
  });

  it("says to check the quests only the wiki has instead of calling an item not needed", () => {
    const wikiQuests = ["Strategic Reserve - Comms Check"];
    render([{ ...ITEM, neededTotal: 0, neededFir: 0, neededQuests: [], wikiQuests }]);
    expect(card("item").textContent).toContain("Check quests");
    expect(card("item").textContent).toContain("Mentioned in Strategic Reserve - Comms Check");
    expect(card("item").textContent).not.toContain("Not needed");
  });

  it("lists items with counts, thumbnails and the sell total", () => {
    render([ITEM_LIST]);
    const list = card("item_list");
    expect(list.textContent).toContain("4×");
    expect(list.textContent).toContain("Bolts");
    expect(list.querySelector("img")?.getAttribute("src")).toBe("https://assets.tarkov.dev/bolts.webp");
    expect(list.querySelector('[data-total="sell"]')?.textContent).toContain("Sell total");
    expect(list.textContent).toContain("Keep · 1 FIR");
  });

  it("preserves the build link, parts, ammo and unlock requirement", () => {
    render([BUILD]);
    const build = card("build");
    expect(build.querySelector("[data-knight-ammo]")?.textContent).toContain("M855A1");
    expect(build.textContent).toContain("Magpul CTR");
    expect(build.textContent).toContain("left");
    expect(build.textContent).toContain("Unlock: Gunsmith - Part 3");
    const open = link(build, "Open in Gun Builder");
    expect(open?.href).toBe(`${SITE}/gun-builder/share?open=1#b=abc123`);
    expect(open?.target).toBe("_blank");
  });

  it("shows a weapon with its base stats and calibre ammo link", () => {
    render([WEAPON]);
    const weapon = card("weapon");
    expect(weapon.querySelector("img")?.getAttribute("src")).toBe(WEAPON.image);
    expect(weapon.textContent).toContain("650 RPM");
    expect(link(weapon, "ammo")?.href).toBe(`${SITE}/ammo/5-45x39mm`);
  });

  it("lists every quest without an empty map for a route-free briefing", () => {
    const names = ["Supply Plans", "Gratitude", "Small Things, Big Help", "Introduction"];
    render([{ ...CUSTOMS, mapKey: "woods", mapName: "Woods", route: [], pins: [], routeDistance: 0, quests: names.map((name) => ({ id: name, name })) }]);
    const map = card("map");
    expect(map.querySelector("[data-map-mode]")).toBeNull();
    for (const name of names) expect(map.textContent).toContain(name);
    expect(link(map, "Open Raid Briefing")?.href).toBe(CUSTOMS.shareUrl);
  });

  it("draws a tile map from a few static tiles with the route, pins and briefing badges", () => {
    render([CUSTOMS]);
    const map = card("map");
    const frame = map.querySelector("[data-map-mode]") as HTMLElement;
    expect(frame.getAttribute("data-map-mode")).toBe("tiles");
    const tiles = [...frame.querySelectorAll("img")];
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(16);
    expect(tiles.every((tile) => tile.getAttribute("loading") === "lazy")).toBe(true);
    expect(tiles[0].getAttribute("src")).toMatch(/^https:\/\/assets\.tarkov\.dev\/maps\/customs_26-12-18\/main\/2\/\d+\/\d+\.png$/);
    expect(frame.querySelectorAll("[data-route] polyline")).toHaveLength(2);
    expect([...frame.querySelectorAll("[data-pin]")].map((pin) => pin.getAttribute("data-pin"))).toEqual(["extract", "boss", "transit"]);
    expect(map.textContent).toContain("Reshala 33%");
    expect(map.textContent).toContain("Bad Rep Evidence");
    expect(map.textContent).toContain("Raid Briefing · Customs");
    expect(link(map, "Open Raid Briefing")?.href).toBe(CUSTOMS.shareUrl);
    // Hovering (focusing) a pin names it.
    act(() => {
      frame.querySelector('[data-pin="boss"]')!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(map.querySelector('[role="status"]')?.textContent).toContain("Reshala");
  });

  it("draws an SVG map as a tactical grid without fetching its SVG", () => {
    render([INTERCHANGE]);
    const map = card("map");
    const frame = map.querySelector("[data-map-mode]") as HTMLElement;
    expect(frame.getAttribute("data-map-mode")).toBe("svg");
    expect(frame.querySelectorAll("img")).toHaveLength(0);
    expect(frame.querySelectorAll("[data-pin]")).toHaveLength(2);
    expect(map.textContent).toContain("Killa 33%");
    expect(link(map, "Open Map")?.href).toBe(INTERCHANGE.url);
  });

  it("shows a quest's state, badges, checklist and hand-ins", () => {
    render([QUEST]);
    const quest = card("quest");
    expect(quest.textContent).toContain("Available");
    expect(quest.textContent).toContain("Kappa");
    expect(quest.textContent).not.toContain("LK");
    expect(quest.textContent).toContain("Mechanic · Lvl 2+ · Any");
    expect([...quest.querySelectorAll("[data-done]")].map((row) => row.getAttribute("data-done"))).toEqual(["true", "false"]);
    expect(quest.textContent).toContain("Objectives · 1/2");
    expect(quest.textContent).toContain("1×MP-133");
    expect(link(quest, "Gunsmith - Part 1")?.href).toBe(QUEST.url);
  });

  it("shows quest progress with bars and what's next", () => {
    render([PROGRESS]);
    const progress = card("quest_progress");
    expect(progress.textContent).toContain("Lvl 23 · USEC");
    const bars = [...progress.querySelectorAll('[role="progressbar"]')];
    expect(bars.map((bar) => bar.getAttribute("aria-valuenow"))).toEqual(["84", "60"]);
    expect(progress.textContent).toContain("Shootout Picnic");
    expect(link(progress, "Shootout Picnic")?.href).toBe(`${SITE}/quests`);
  });

  it("tags cards from an earlier day as a price snapshot", () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    render([ITEM], Date.now());
    expect(host.textContent).not.toContain("Snapshot");
    render([ITEM, ITEM_LIST, BUILD], yesterday.getTime());
    const label = snapshotDate(yesterday.getTime());
    expect(label).toBeTruthy();
    expect(host.querySelectorAll('[title^="Prices as they were"]')).toHaveLength(3);
    expect(card("item").textContent).toContain(`Snapshot · ${label}`);
  });

  it("skips a kind it doesn't know", () => {
    render([{ kind: "mystery" } as unknown as KnightVisual, ITEM]);
    expect(host.querySelectorAll("[data-knight-visual]")).toHaveLength(1);
  });
});

describe("Knight map projection", () => {
  it("places points exactly where the Leaflet CRS puts them at zoom 0", () => {
    for (const key of ["customs", "interchange", "woods", "shoreline", "factory"]) {
      const config = mapConfigs.find((entry) => entry.key === key);
      if (!config) continue;
      const crs = getMapCRS(config);
      for (const point of [
        { x: 120, z: -80 },
        { x: -310, z: 240 },
      ]) {
        const leaflet = crs.latLngToPoint(L.latLng(gameToLatLng(point) as [number, number]), 0);
        const ours = projectToWorld(point, config);
        expect(ours.x).toBeCloseTo(leaflet.x, 6);
        expect(ours.y).toBeCloseTo(leaflet.y, 6);
      }
    }
  });

  it("keeps a tile map's card within a 4×4 grid of tiles inside its bounds", () => {
    const customs = mapConfigs.find((entry) => entry.key === "customs")!;
    const layer = staticTileLayer(customs)!;
    expect(layer.zoom).toBe(2);
    expect(layer.tiles.length).toBeLessThanOrEqual(16);
    const bounds = worldBounds(customs);
    expect(layer.view.x).toBeGreaterThanOrEqual(bounds.x - 1e-6);
    expect(layer.view.y).toBeGreaterThanOrEqual(bounds.y - 1e-6);
    expect(layer.view.x + layer.view.width).toBeLessThanOrEqual(256 + 1e-6);
  });
});
