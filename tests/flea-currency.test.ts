// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePriceFeed, PRICE_FEED_FORMAT, projectPriceRows, type PricedItem } from "@/app/lib/api/price-feed";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import {
  clearTarkovResourceCache,
  fetchPriceRows,
  getGroupItems,
  getPriceHighlights,
  runTarkovRead,
  settleTarkovRefreshes,
} from "@/app/lib/api/tarkov-server";
import { bestSell, fleaPrices } from "@/app/lib/item-price";
import { priceSummary } from "@/app/lib/mcp/item-projection";
import {
  CURRENCY_ITEM_IDS,
  dropInconsistentFleaFields,
  fleaCurrencyOf,
  fleaRoubles,
  fleaTermsOf,
} from "@/app/lib/prices/flea-currency";
import { marketCurrency, marketPointsIn, marketSeries, type MarketPoint } from "@/app/lib/prices/market-history";
import type { GameMode } from "@/components/game-mode/context";
import { createTarkovFixtures } from "./fixtures/tarkov";

// Season 2's seasonal flea market trades in euros. tarkov.dev's items file says so in
// fleaMarket.allowedCurrencies and gives the flea prices in euros, while trader offers stay in
// roubles. Flea prices are shown in euros, converted only at the mode's own trader rate for the
// euro, and never weighed against trader roubles as a sale.

const SCANNED = "2026-12-26T09:00:00.000Z";
const EURO = CURRENCY_ITEM_IDS.EUR;

type Fixtures = Record<string, any>;
let fixtures: Fixtures;

/** The fixtures as the euro market has them: the rifle listed in euros, traders selling euros. */
function euroFixtures(): Fixtures {
  const copy = createTarkovFixtures() as Fixtures;
  const data = copy.items.data;
  data.fleaMarket = { sellOfferFeeRate: 0.07, sellRequirementFeeRate: 0.07, minPlayerLevel: 1, allowedCurrencies: ["EUR"] };
  Object.assign(data.items.weapon, {
    lastScan: SCANNED,
    lastLowPrice: 120,
    avg24hPrice: 130,
    high24hPrice: 150,
    // PVP's rouble low, copied over: above the high, so never a euro price.
    low24hPrice: 48_000,
    lastOfferCount: 2,
  });
  // Offers counted with no listing price to go with them.
  Object.assign(data.items.mod, { lastScan: SCANNED, lastLowPrice: null, lastOfferCount: 5 });
  data.items.euro = {
    id: EURO,
    name: "euro-name",
    normalizedName: "euros",
    buyFromTrader: [
      { trader: "trader", priceRUB: 21 },
      { trader: "trader", priceRUB: 19 },
    ],
  };
  copy.items_en.data["euro-name"] = "Euros";
  return copy;
}

const read = <T>(work: () => Promise<T>) => runTarkovRead(work, { maxStaleMs: Number.POSITIVE_INFINITY });
const fleaOffers = (offers: { vendor: { name: string } }[]) => offers.filter((offer) => offer.vendor.name === "Flea Market");

beforeEach(() => {
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.stubEnv("PRICE_FEED_ORIGIN", "");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  fixtures = euroFixtures();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    const mode = url.pathname.includes("/pvp-season/") ? "pvp-season" : "other";
    const resource = url.pathname.split("/").pop()!;
    // Only seasonal PVP's market trades in euros; the other modes get the rouble fixtures.
    const body = mode === "pvp-season" ? fixtures[resource] : (createTarkovFixtures() as Fixtures)[resource];
    return new Response(JSON.stringify(body), { status: 200, headers: { ETag: `"${resource}-1"` } });
  });
});

afterEach(async () => {
  await settleTarkovRefreshes();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a mode's flea currency", () => {
  it("comes from the items file's allowed currencies", () => {
    expect(fleaCurrencyOf(undefined)).toBe("RUB");
    expect(fleaCurrencyOf([])).toBe("RUB");
    expect(fleaCurrencyOf(["RUB", "EUR"])).toBe("RUB");
    expect(fleaCurrencyOf(["EUR"])).toBe("EUR");
    expect(fleaCurrencyOf(["USD"])).toBe("USD");
    expect(fleaCurrencyOf(["EUR", "USD"])).toBeNull();
    expect(fleaCurrencyOf(["GBP"])).toBeNull();
    expect(fleaCurrencyOf("EUR")).toBeNull();
  });

  it("converts at the cheapest trader price of the currency in the same data, or not at all", () => {
    const items = new Map([[EURO, { buyFromTrader: [{ priceRUB: 21 }, { priceRUB: 0 }, { priceRUB: 19 }] }]]);
    const terms = fleaTermsOf(["EUR"], (id) => items.get(id));
    expect(terms).toEqual({ currency: "EUR", rubPerUnit: 19 });
    expect(fleaRoubles(14, terms)).toBe(266);
    const unsold = fleaTermsOf(["EUR"], () => undefined);
    expect(unsold).toEqual({ currency: "EUR", rubPerUnit: null });
    expect(fleaRoubles(14, unsold)).toBeNull();
    expect(fleaTermsOf([], (id) => items.get(id))).toEqual({ currency: "RUB", rubPerUnit: null });
  });

  it("drops a 24-hour low and an offer count that can't be the market's own, and only outside roubles", () => {
    const item = () => ({ lastLowPrice: 10, avg24hPrice: 12, high24hPrice: 15, low24hPrice: 9, lastOfferCount: 2 });
    const consistent = item();
    expect(dropInconsistentFleaFields("EUR", [consistent])).toBe(0);
    expect(consistent.low24hPrice).toBe(9);

    const copied = { ...item(), low24hPrice: 48_000 };
    const noHigh = { ...item(), high24hPrice: null };
    const noListing = { ...item(), lastLowPrice: null };
    expect(dropInconsistentFleaFields("EUR", [copied, noHigh, noListing])).toBe(3);
    expect(copied.low24hPrice).toBeNull();
    expect(noHigh.low24hPrice).toBeNull();
    expect(noListing).toMatchObject({ lastOfferCount: null, low24hPrice: 9 });

    const rouble = { ...item(), low24hPrice: 48_000, lastLowPrice: null };
    expect(dropInconsistentFleaFields("RUB", [rouble])).toBe(0);
    expect(rouble.low24hPrice).toBe(48_000);

    const unknown = item();
    expect(dropInconsistentFleaFields(null, [unknown])).toBe(1);
    expect(unknown).toMatchObject({ lastLowPrice: null, avg24hPrice: null, low24hPrice: null, lastOfferCount: null });
  });
});

describe("euro flea prices", () => {
  it("stay in euros beside trader roubles, with no flea sale price or fee in roubles", async () => {
    const [rifle] = await read(() => getGroupItems("pvp-season", ["Test Rifle"]));
    expect(fleaOffers(rifle.sellFor)).toEqual([]);
    expect(bestSell(rifle)).toEqual({ vendor: "Tester", price: 20_000, flea: false });
    expect(rifle.fleaMarketFee).toBeNull();
    expect(rifle.foreignFlea).toEqual({ currency: "EUR", lowestListing: 120, avg24h: 130, rubPerUnit: 19 });
    expect(fleaPrices(rifle)).toEqual({ lowestListing: 120, avg24h: 130, currency: "EUR" });
    // Buying from the flea costs euros, which the mode's traders sell at 19 roubles each.
    expect(fleaOffers(rifle.buyFor)).toEqual([expect.objectContaining({ priceRUB: 130 * 19, price: 130, currency: "EUR" })]);
  });

  it("aren't bought in roubles when no trader in the mode sells the currency", async () => {
    delete fixtures.items.data.items.euro;
    const [rifle] = await read(() => getGroupItems("pvp-season", ["Test Rifle"]));
    expect(fleaOffers(rifle.buyFor)).toEqual([]);
    expect(rifle.foreignFlea).toMatchObject({ currency: "EUR", lowestListing: 120, rubPerUnit: null });
  });

  it("leave PVP and PVE in roubles, with the flea in the sell offers and its fee", async () => {
    for (const mode of ["regular", "pve"] as GameMode[]) {
      const [rifle] = await read(() => getGroupItems(mode, ["Test Rifle"]));
      expect(rifle.foreignFlea).toBeUndefined();
      expect(fleaOffers(rifle.sellFor)).toEqual([expect.objectContaining({ priceRUB: 50_000 })]);
      expect(rifle.fleaMarketFee).toEqual(expect.any(Number));
      expect(fleaPrices(rifle)?.currency).toBe("RUB");
    }
  });

  it("say their currency in the price feed, which carries no copied 24-hour low or stray offer count", async () => {
    const result = await fetchPriceRows("pvp-season");
    if (result.notModified) throw new Error("expected new rows");
    expect(result.rows.fleaCurrencies).toEqual(["EUR"]);
    expect(marketCurrency(result.rows)).toBe("EUR");
    const row = (id: string) => result.rows.items.find(([itemId]) => itemId === id)!;
    expect(row("weapon").slice(1, 6)).toEqual([120, 130, null, 150, 2]);
    expect(row("mod").slice(1, 6)).toEqual([null, null, null, null, null]);

    const regular = await fetchPriceRows("regular");
    if (regular.notModified) throw new Error("expected new rows");
    expect(regular.rows.fleaCurrencies).toEqual([]);
    expect(marketCurrency(regular.rows)).toBe("RUB");
  });

  it("keep their currency through the feed, and a list it can't carry reads as unknown", () => {
    const items: PricedItem[] = [{ id: "a", lastLowPrice: 5, sellToTrader: [] } as PricedItem];
    const euro = projectPriceRows(items, ["EUR"]);
    const wire = (rows: object) => ({
      format: PRICE_FEED_FORMAT,
      gameMode: "pvp-season",
      version: 1,
      nextCheckAt: null,
      fetchedAt: Date.now(),
      source: "tarkov.dev",
      stale: false,
      etag: null,
      lastModified: null,
      ...rows,
    });
    expect(parsePriceFeed(wire(euro), "pvp-season")?.fleaCurrencies).toEqual(["EUR"]);
    // A feed without the field is from an older format and never read.
    const { fleaCurrencies: _dropped, ...older } = euro;
    expect(parsePriceFeed(wire(older), "pvp-season")).toBeNull();
    expect(projectPriceRows(items, ["EUR", "not a code"]).fleaCurrencies).toEqual(["?"]);
    expect(fleaCurrencyOf(["?"])).toBeNull();
    expect(projectPriceRows(items, undefined).fleaCurrencies).toEqual([]);
  });

  it("are labelled in the MCP price summary, which keeps its sale verdict to traders", async () => {
    const [rifle] = await read(() => getGroupItems("pvp-season", ["Test Rifle"]));
    const summary = priceSummary(rifle);
    expect(summary.bestSell).toMatchObject({ vendor: "Tester", priceRUB: 20_000, afterFleaFee: false });
    expect(summary.fleaSale).toMatchObject({ currency: "EUR", lowestListing: 120, avg24h: 130 });
    expect(summary.flea.status).toBe("listed");
    expect(summary.fleaListingFeeRUB).toBeNull();
    expect(summary.cheapestBuy).toMatchObject({ vendor: "Flea Market", priceRUB: 120 * 19, price: 120, currency: "EUR", rubPerUnit: 19 });

    clearTarkovResourceCache();
    const [pvp] = await read(() => getGroupItems("regular", ["Test Rifle"]));
    expect(priceSummary(pvp).fleaSale).toBeUndefined();
  });

  it("name the currency on the seasonal price tables, which rank by trader prices", async () => {
    const highlights = await read(() => getPriceHighlights("pvp-season"));
    expect(highlights.fleaCurrency).toBe("EUR");
    expect([...highlights.byPrice, ...highlights.byPerSlot].some((row) => row.flea)).toBe(false);
  });
});

describe("the market history", () => {
  const point = (t: number, low: number | null, currency?: MarketPoint["currency"]): MarketPoint => ({
    t,
    low,
    avg24h: low,
    offers: low === null ? null : 1,
    trader: 1_000,
    ...(currency ? { currency } : {}),
  });

  it("never draws rouble and euro flea points on one line", () => {
    // Points recorded before currencies were stored are roubles.
    const points = [point(1, 48_000), point(2, 50_000, "RUB"), point(3, 120, "EUR"), point(4, 125, "EUR")];
    expect(marketSeries(marketPointsIn(points, "EUR")).points).toEqual([
      { t: 3, p: 120 },
      { t: 4, p: 125 },
    ]);
    expect(marketSeries(marketPointsIn(points, "RUB")).points).toEqual([
      { t: 1, p: 48_000 },
      { t: 2, p: 50_000 },
    ]);
    // Trader prices are roubles in every mode and stay.
    expect(marketPointsIn(points, "EUR").map((entry) => entry.trader)).toEqual([1_000, 1_000, 1_000, 1_000]);
  });
});
