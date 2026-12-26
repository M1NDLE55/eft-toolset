import type { CachedItem, CachedVendorPrice } from "@/app/lib/cache/types";
import { formatMoney } from "@/app/lib/currency";
import type { FleaCurrency } from "@/app/lib/prices/flea-currency";

export const FLEA_MARKET = "Flea Market";

/**
 * Why an item has no flea price, worded once for the item tools and the gun builder. Whether an
 * item is banned comes from one place too: the fleaBanned flag tarkov-server.ts sets.
 */
export const NO_FLEA_PRICE = {
  banned: "it is banned from the flea market",
  noListings: "it has no current flea listings",
  noPrice: "it has no flea price",
  turnedOff: "flea prices are turned off",
} as const;

/** Said of a flea-banned item no trader sells for roubles. */
export const LOOT_ONLY = "Only found in raid, bartered, or crafted.";

export interface BestSell {
  vendor: string;
  price: number;
  flea: boolean;
}

/**
 * The best sell price in roubles: the flea after its fee, or the best trader. In a mode whose flea
 * trades in another currency the flea isn't in sellFor, so this is the best trader only, and pages
 * show the flea price beside it without a verdict (see fleaCurrency).
 */
export function bestSell(item: Pick<CachedItem, "sellFor" | "fleaMarketFee">): BestSell | null {
  let best: BestSell | null = null;
  for (const offer of item.sellFor) {
    const flea = offer.vendor.name === FLEA_MARKET;
    if (flea && item.fleaMarketFee === null) continue;
    const price = flea ? offer.priceRUB - (item.fleaMarketFee ?? 0) : offer.priceRUB;
    if (price > 0 && (!best || price > best.price)) best = { vendor: offer.vendor.name, price, flea };
  }
  return best;
}

/** The cheapest buy offer, trader or flea (the flea's is its 24-hour average or lowest listing). */
export function bestBuy(item: Pick<CachedItem, "buyFor">): CachedVendorPrice | null {
  let best: CachedVendorPrice | null = null;
  for (const offer of item.buyFor) if (!best || offer.priceRUB < best.priceRUB) best = offer;
  return best;
}

/** Where the best sell price is from, as the item page labels it. */
export function sellSourceLabel(best: BestSell) {
  return best.flea ? "Flea, after fee" : best.vendor;
}

export interface FleaPrices {
  /** The lowest current listing (tarkov.dev lastLowPrice). */
  lowestListing: number;
  /** The 24-hour average, or null when tarkov.dev has none (or it equals the lowest listing). */
  avg24h: number | null;
  /** What both are in: the currency the mode's flea market trades in. */
  currency: FleaCurrency;
}

/** What an item's flea prices (and its info's flea figures) are in. */
export function fleaCurrency(item: Pick<CachedItem, "foreignFlea">): FleaCurrency {
  return item.foreignFlea?.currency ?? "RUB";
}

/**
 * An item's flea prices. The cached item's flea sell offer is the lowest current listing and its
 * flea buy offer is the 24-hour average, falling back to the lowest listing when there is no average.
 * In a mode whose flea trades in another currency they come from foreignFlea, in that currency.
 */
export function fleaPrices(item: Pick<CachedItem, "buyFor" | "sellFor" | "foreignFlea">): FleaPrices | null {
  const foreign = item.foreignFlea;
  if (foreign) {
    if (foreign.lowestListing === null) return null;
    const average = foreign.avg24h;
    return { lowestListing: foreign.lowestListing, avg24h: average !== null && average !== foreign.lowestListing ? average : null, currency: foreign.currency };
  }
  const listing = item.sellFor.find((offer) => offer.vendor.name === FLEA_MARKET)?.priceRUB;
  if (listing === undefined) return null;
  const buy = item.buyFor.find((offer) => offer.vendor.name === FLEA_MARKET)?.priceRUB;
  return { lowestListing: listing, avg24h: buy !== undefined && buy !== listing ? buy : null, currency: "RUB" };
}

/** What an item's flea buy price is: its 24-hour average, or the lowest listing without one. */
export function fleaBuyBasis(item: Pick<CachedItem, "buyFor" | "sellFor" | "foreignFlea">) {
  return fleaPrices(item)?.avg24h != null ? "24h avg" : "lowest listing";
}

/** An offer's price as pages show it: a flea offer in another currency in that currency, else roubles. */
export function offerPriceText(offer: Pick<CachedVendorPrice, "priceRUB" | "price" | "currency">) {
  return offer.currency && offer.price !== undefined ? formatMoney(offer.price, offer.currency) : formatMoney(offer.priceRUB);
}

/** Said where a flea price in another currency stands beside trader prices instead of being compared with them. */
export function foreignFleaNote(currency: Exclude<FleaCurrency, "RUB">) {
  return `This mode's flea market trades in ${CURRENCY_NAME[currency]}, so flea prices aren't compared with trader prices in roubles.`;
}

export const CURRENCY_NAME: Record<FleaCurrency, string> = { RUB: "roubles", EUR: "euros", USD: "dollars" };
