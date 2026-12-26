import type { PriceFeedRows } from "@/app/lib/api/price-feed";
import { fleaCurrencyOf, type FleaCurrency } from "./flea-currency";

// Market history: every item's prices, recorded by the refresher (data-refresh-do.ts) at most once an
// hour from the price checks visitors' requests already cause, and at least once a day by its alarm,
// kept for 30 days. Unlike the per-device history (price-history.ts), it is the same for everyone and
// doesn't depend on who looked at what. See DATA_ARCHITECTURE.md ("Market history").

const HOUR_MS = 60 * 60_000;

/** GET ?mode=<regular|pve|pvp-season>&item=<id>: one item's market history (history-route.ts). */
export const MARKET_HISTORY_PATH = "/api/prices/history";

/** How long recorded prices are kept, and how far back a read goes. */
export const MARKET_HISTORY_DAYS = 30;
export const MARKET_HISTORY_WINDOW_MS = MARKET_HISTORY_DAYS * 24 * HOUR_MS;
/** One recording per hour, at most: the first new prices published in each hour. */
export const MARKET_HISTORY_BUCKET_MS = HOUR_MS;
/** With nobody asking, the refresher still checks prices once this long after its last confirmed check. */
export const MARKET_HISTORY_FLOOR_MS = 24 * HOUR_MS;

/** One item's prices at one recorded hour. */
export interface MarketPoint {
  /** The start of the hour the prices were published in (ms). */
  t: number;
  /** The lowest flea listing (tarkov.dev lastLowPrice). */
  low: number | null;
  /** The flea's 24-hour average. */
  avg24h: number | null;
  /** How many flea listings there were. */
  offers: number | null;
  /** The best trader sell price, in roubles. */
  trader: number | null;
  /**
   * What low and avg24h are in. Recordings from before it was kept have none: they were read as
   * roubles, which held for PVP and PVE but not for seasonal PVP's euro market (see marketPointsIn).
   */
  currency?: FleaCurrency;
}

/** GET /api/prices/history's answer. */
export interface MarketHistoryAnswer {
  item: string;
  /** Oldest first, one per recorded hour within the last 30 days. */
  points: MarketPoint[];
}

/** The values one recording keeps for an item: [id, low, avg24h, offers, trader]. */
export type MarketRow = [string, number | null, number | null, number | null, number | null];

/** The hour bucket a publish time falls in. */
export function marketBucket(ms: number): number {
  return Math.floor(ms / MARKET_HISTORY_BUCKET_MS);
}

/** What a recording's flea prices are in: the currency the feed's rows say the mode's flea trades in. */
export function marketCurrency(rows: Pick<PriceFeedRows, "fleaCurrencies">): FleaCurrency | null {
  return fleaCurrencyOf(rows.fleaCurrencies);
}

/** What a recording keeps from the feed's rows: items with any price, flea or trader. */
export function marketRows(rows: PriceFeedRows): MarketRow[] {
  const result: MarketRow[] = [];
  for (const row of rows.items) {
    const [id, low, avg24h, , , offers] = row;
    const sell = row[8];
    let trader: number | null = null;
    for (let i = 1; i < sell.length; i += 2) {
      const price = sell[i];
      if (typeof price === "number" && price > 0 && (trader === null || price > trader)) trader = price;
    }
    const positive = (value: number | null) => (typeof value === "number" && value > 0 ? value : null);
    const entry: MarketRow = [id, positive(low), positive(avg24h), typeof offers === "number" && offers >= 0 ? offers : null, trader];
    if (entry[1] !== null || entry[2] !== null || entry[4] !== null) result.push(entry);
  }
  return result;
}

/** An item id as the history endpoint accepts it. */
export function isMarketItemId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

/**
 * The points as they read in a flea market trading in `currency` (the item's own, now): flea prices
 * recorded in another currency, or before currencies were recorded (read as roubles), are left out,
 * so one series never mixes roubles with euros. Trader prices are roubles throughout and stay.
 */
export function marketPointsIn(points: readonly MarketPoint[], currency: FleaCurrency): MarketPoint[] {
  return points.map((point) =>
    (point.currency ?? "RUB") === currency ? point : { ...point, low: null, avg24h: null, offers: null, currency }
  );
}

/**
 * The line a chart draws: the lowest flea listing, or for items never listed on the flea, the best
 * trader sell. Pass points already in one currency (marketPointsIn).
 */
export function marketSeries(points: readonly MarketPoint[]): { basis: "flea" | "trader"; points: { t: number; p: number }[] } {
  const flea = points.flatMap((point) => (point.low !== null ? [{ t: point.t, p: point.low }] : []));
  if (flea.length > 0) return { basis: "flea", points: flea };
  return { basis: "trader", points: points.flatMap((point) => (point.trader !== null ? [{ t: point.t, p: point.trader }] : [])) };
}
