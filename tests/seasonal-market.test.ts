// @vitest-environment node
import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/lib/api/tarkov-route";
import { parsePriceFeed, priceFeedUrl } from "@/app/lib/api/price-feed";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import {
  clearTarkovResourceCache,
  fetchPriceRows,
  getGroupItems,
  getPriceHighlights,
  runTarkovRead,
  settleTarkovRefreshes,
} from "@/app/lib/api/tarkov-server";
import { marketRows } from "@/app/lib/prices/market-history";
import { CURRENT_SEASON, dropPastSeasonFleaPrices, isCurrentFleaScan } from "@/app/lib/prices/seasonal-market";
import type { GameMode } from "@/components/game-mode/context";
import { createTarkovFixtures } from "./fixtures/tarkov";
import { writeTarkovSnapshot } from "./fixtures/tarkov-snapshot";

// Seasonal PVP's flea market starts empty each season, but tarkov.dev keeps publishing the last
// season's flea prices until it scans the new market. Those are left out wherever the items file
// comes in; trader prices, and every other mode, are untouched.

const BEFORE = "2026-12-07T11:58:05.000Z";
const AFTER = "2026-12-26T09:00:00.000Z";

type Fixtures = Record<string, any>;
let fixtures: Fixtures;
let snapshotDir: string | null;
let upstreamDown: boolean;

/**
 * The fixtures as tarkov.dev's file has them on a season's first day: the rifle last scanned in the
 * season before, the mod scanned on the new market, and the key priced with no scan time at all.
 */
function seasonStartFixtures(): Fixtures {
  const copy = createTarkovFixtures() as Fixtures;
  const items = copy.items.data.items;
  Object.assign(items.weapon, { lastScan: BEFORE, low24hPrice: 48_000, high24hPrice: 60_000, lastOfferCount: 16, changeLast48h: 2_500 });
  items.mod.lastScan = AFTER;
  Object.assign(items.key, { lastLowPrice: 90_000, avg24hPrice: 95_000, lastOfferCount: 3, sellToTrader: [{ trader: "trader", priceRUB: 1_000 }] });
  return copy;
}

const upstreamRequests = (resource: string) =>
  vi.mocked(globalThis.fetch).mock.calls.map(([input]) => new URL(String(input))).filter((url) => url.pathname.endsWith(`/${resource}`));

const read = <T>(work: () => Promise<T>) => runTarkovRead(work, { maxStaleMs: Number.POSITIVE_INFINITY });
const flea = (offers: { vendor: { name: string }; priceRUB: number }[]) => offers.filter((offer) => offer.vendor.name === "Flea Market");

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.stubEnv("PRICE_FEED_ORIGIN", "");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  fixtures = seasonStartFixtures();
  snapshotDir = null;
  upstreamDown = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (upstreamDown) return new Response("bad gateway", { status: 502 });
    const resource = url.pathname.split("/").pop()!;
    return new Response(JSON.stringify(fixtures[resource]), { status: 200, headers: { ETag: `"${resource}-2"` } });
  });
});

afterEach(async () => {
  await settleTarkovRefreshes();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (snapshotDir) await rm(snapshotDir, { recursive: true, force: true });
});

describe("a flea scan's season", () => {
  it("is current from the season's opening, and never in doubt outside seasonal PVP", () => {
    const opened = new Date(CURRENT_SEASON.marketOpenedAt).toISOString();
    expect(opened).toBe("2026-12-26T07:00:00.000Z");
    expect(isCurrentFleaScan("pvp-season", opened)).toBe(true);
    expect(isCurrentFleaScan("pvp-season", AFTER)).toBe(true);
    expect(isCurrentFleaScan("pvp-season", BEFORE)).toBe(false);
    expect(isCurrentFleaScan("pvp-season", null)).toBe(false);
    expect(isCurrentFleaScan("pvp-season", undefined)).toBe(false);
    expect(isCurrentFleaScan("pvp-season", "not a time")).toBe(false);
    for (const mode of ["regular", "pve"] as const) {
      expect(isCurrentFleaScan(mode, BEFORE)).toBe(true);
      expect(isCurrentFleaScan(mode, null)).toBe(true);
    }
  });

  it("blanks every flea field of an old or unscanned seasonal item, keeping its trader offers", () => {
    const items = seasonStartFixtures().items.data.items;
    expect(dropPastSeasonFleaPrices("pvp-season", Object.values(items))).toBe(2);
    expect(items.weapon).toMatchObject({
      lastLowPrice: null,
      avg24hPrice: null,
      low24hPrice: null,
      high24hPrice: null,
      lastOfferCount: null,
      changeLast48hPercent: null,
      changeLast48h: null,
      lastScan: BEFORE,
      sellToTrader: [{ trader: "trader", priceRUB: 20_000 }],
    });
    expect(items.weapon.buyFromTrader).toHaveLength(2);
    expect(items.key).toMatchObject({ lastLowPrice: null, avg24hPrice: null, lastOfferCount: null, sellToTrader: [{ trader: "trader", priceRUB: 1_000 }] });
    expect(items.mod).toMatchObject({ lastLowPrice: 12_000, lastScan: AFTER });
  });

  it("leaves PVP and PVE items as they are", () => {
    for (const mode of ["regular", "pve"] as const) {
      const items = seasonStartFixtures().items.data.items;
      const before = structuredClone(items);
      expect(dropPastSeasonFleaPrices(mode, Object.values(items))).toBe(0);
      expect(items).toEqual(before);
    }
  });
});

describe("seasonal flea prices from the season before", () => {
  it("are left out of the refresher's price rows and market history recording, item by item", async () => {
    const result = await fetchPriceRows("pvp-season");
    if (result.notModified) throw new Error("expected new rows");
    const traderIndex = result.rows.traders.indexOf("trader");
    const row = (id: string) => result.rows.items.find(([itemId]) => itemId === id)!;
    expect(row("weapon").slice(1, 7)).toEqual([null, null, null, null, null, null]);
    expect(row("weapon")[8]).toEqual([traderIndex, 20_000]);
    expect(row("key").slice(1, 3)).toEqual([null, null]);
    expect(row("mod").slice(1, 3)).toEqual([12_000, null]);

    const recorded = new Map(marketRows(result.rows).map((entry) => [entry[0], entry]));
    expect(recorded.get("weapon")).toEqual(["weapon", null, null, null, 20_000]);
    expect(recorded.get("mod")?.[1]).toBe(12_000);
  });

  it("stay in PVP's and PVE's price rows", async () => {
    for (const mode of ["regular", "pve"] as const) {
      const result = await fetchPriceRows(mode);
      if (result.notModified) throw new Error("expected new rows");
      const weapon = result.rows.items.find(([id]) => id === "weapon")!;
      expect(weapon.slice(1, 6)).toEqual([50_000, 55_000, 48_000, 60_000, 16]);
    }
  });

  it("are left out of the price.feed operation", async () => {
    const response = await GET(new Request(priceFeedUrl("http://localhost", "pvp-season")));
    expect(response.status).toBe(200);
    const feed = parsePriceFeed((await response.json()).data, "pvp-season");
    expect(feed!.prices.get("weapon")).toMatchObject({ lastLowPrice: null, avg24hPrice: null, lastOfferCount: null, sellToTrader: [{ trader: "trader", priceRUB: 20_000 }] });
    expect(feed!.prices.get("mod")).toMatchObject({ lastLowPrice: 12_000 });
  });

  it("are left out of items read from tarkov.dev without the feed", async () => {
    const [rifle, mod] = await read(() => getGroupItems("pvp-season", ["Test Rifle", "Test Mod"]));
    expect(flea(rifle.sellFor)).toEqual([]);
    expect(flea(rifle.buyFor)).toEqual([]);
    expect(rifle.sellFor).toContainEqual(expect.objectContaining({ priceRUB: 20_000 }));
    expect(rifle.buyFor.length).toBeGreaterThan(0);
    expect(flea(mod.sellFor)).toEqual([expect.objectContaining({ priceRUB: 12_000 })]);
  });

  it("are left out of the deployment snapshot's items", async () => {
    snapshotDir = await writeTarkovSnapshot(fixtures, 60_000, { mode: "pvp-season" });
    upstreamDown = true;
    const [rifle] = await read(() => getGroupItems("pvp-season", ["Test Rifle"]));
    expect(upstreamRequests("items")).toHaveLength(0);
    expect(flea(rifle.sellFor)).toEqual([]);
    expect(rifle.sellFor).toContainEqual(expect.objectContaining({ priceRUB: 20_000 }));
  });

  it("stay on PVP and PVE item pages", async () => {
    for (const mode of ["regular", "pve"] as GameMode[]) {
      const [rifle] = await read(() => getGroupItems(mode, ["Test Rifle"]));
      expect(flea(rifle.sellFor)).toEqual([expect.objectContaining({ priceRUB: 50_000 })]);
    }
  });

  it("leave the seasonal price tables without flea prices until one item is scanned", async () => {
    fixtures.items.data.items.mod.lastScan = BEFORE;
    const empty = await read(() => getPriceHighlights("pvp-season"));
    expect(empty.fleaPriced).toBe(false);
    expect([...empty.byPrice, ...empty.byPerSlot, ...empty.keys].some((row) => row.flea)).toBe(false);
    expect(empty.byPrice).toContainEqual(expect.objectContaining({ name: "Test Key", price: 1_000, flea: false }));

    clearTarkovResourceCache();
    fixtures.items.data.items.mod.lastScan = AFTER;
    expect((await read(() => getPriceHighlights("pvp-season"))).fleaPriced).toBe(true);
    clearTarkovResourceCache();
    expect((await read(() => getPriceHighlights("regular"))).fleaPriced).toBe(true);
  });
});
