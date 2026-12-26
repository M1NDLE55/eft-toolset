import { FLEA_SCAN_FIELDS, type FleaScanFields } from "./seasonal-market";

// What a game mode's flea prices are in. tarkov.dev's items file names the currencies the mode's
// flea market accepts (fleaMarket.allowedCurrencies: none listed for PVP and PVE, which trade in
// roubles; ["EUR"] for Season 2's seasonal market) but gives no currency per price, so every flea
// price of a mode is read in the one currency its market trades in. Trader offers stay in roubles
// (tarkov.dev's priceRUB). See DATA_ARCHITECTURE.md ("Price feed").

export type FleaCurrency = "RUB" | "EUR" | "USD";
export type ForeignCurrency = Exclude<FleaCurrency, "RUB">;

/** The items traders sell each currency as: their rouble price is the mode's own exchange rate. */
export const CURRENCY_ITEM_IDS: Record<ForeignCurrency, string> = {
  EUR: "569668774bdc2da2298b4568",
  USD: "5696686a4bdc2da3298b456a",
};

/**
 * The currency a mode's flea prices are in, from its items file's fleaMarket.allowedCurrencies:
 * roubles when it lists none (or none is given) or lists roubles, else the one currency it lists.
 * Null when it lists several others, or one this code doesn't know: the prices can't be labelled.
 */
export function fleaCurrencyOf(allowed: unknown): FleaCurrency | null {
  if (allowed === undefined || allowed === null) return "RUB";
  if (!Array.isArray(allowed)) return null;
  if (allowed.length === 0 || allowed.includes("RUB")) return "RUB";
  return allowed.length === 1 && (allowed[0] === "EUR" || allowed[0] === "USD") ? allowed[0] : null;
}

export function isForeignCurrency(value: unknown): value is ForeignCurrency {
  return value === "EUR" || value === "USD";
}

/** A mode's flea market as the projections read it. */
export interface FleaTerms {
  currency: FleaCurrency | null;
  /**
   * For a currency other than roubles: what one unit costs from the mode's own traders, in roubles
   * (the cheapest offer for the currency item). The only rate buy costs are converted at; null when
   * no trader sells the currency, and then flea prices are never turned into roubles.
   */
  rubPerUnit: number | null;
}

export const ROUBLE_FLEA: FleaTerms = Object.freeze({ currency: "RUB", rubPerUnit: null });

/** The flea terms of a mode, from its items file's fleaMarket and the currency item's trader offers. */
export function fleaTermsOf(
  allowed: unknown,
  currencyItem: (id: string) => { buyFromTrader?: { priceRUB?: number | null }[] | null } | undefined
): FleaTerms {
  const currency = fleaCurrencyOf(allowed);
  if (currency === null || currency === "RUB") return currency === "RUB" ? ROUBLE_FLEA : { currency, rubPerUnit: null };
  let rate: number | null = null;
  for (const offer of currencyItem(CURRENCY_ITEM_IDS[currency])?.buyFromTrader ?? []) {
    const price = offer.priceRUB;
    if (typeof price === "number" && Number.isFinite(price) && price > 0 && (rate === null || price < rate)) rate = price;
  }
  return { currency, rubPerUnit: rate };
}

/** A flea price in the currency the mode's flea market trades in, when that isn't roubles. */
export interface ForeignFleaPrice {
  amount: number;
  currency: ForeignCurrency;
  /** The mode's trader rate the rouble figure beside it was converted at (FleaTerms.rubPerUnit). */
  rubPerUnit: number;
}

/** A flea buy price in roubles at the mode's trader rate; null without a rate. */
export function fleaRoubles(amount: number | null, terms: FleaTerms): number | null {
  if (amount === null) return null;
  if (terms.currency === "RUB") return amount;
  return terms.rubPerUnit === null ? null : Math.round(amount * terms.rubPerUnit);
}

/**
 * Blanks, in place, flea fields that can't be from the mode's own market, where the items file comes
 * in (tarkov-server.ts), so the feed, the market history and every read agree:
 * - every flea field, when the mode's currency can't be told (fleaCurrencyOf is null);
 * - in a market that doesn't trade in roubles, a 24-hour low with no 24-hour high, or above it or the
 *   24-hour average (on Season 2's first day tarkov.dev filled it with PVP's rouble low), and a
 *   listing count with no lowest listing to go with it.
 * Each comes back by itself once tarkov.dev's figures agree. Rouble markets are left as they are.
 * Returns how many items it changed.
 */
export function dropInconsistentFleaFields(currency: FleaCurrency | null, items: Iterable<FleaScanFields>) {
  if (currency === "RUB") return 0;
  let changed = 0;
  for (const item of items) {
    let touched = false;
    const clear = (field: (typeof FLEA_SCAN_FIELDS)[number]) => {
      if (item[field] == null) return;
      item[field] = null;
      touched = true;
    };
    if (currency === null) {
      for (const field of FLEA_SCAN_FIELDS) clear(field);
    } else {
      const low = item.low24hPrice;
      const high = item.high24hPrice;
      const average = item.avg24hPrice;
      if (low != null && (high == null || low > high || (average != null && low > average))) clear("low24hPrice");
      if (item.lastLowPrice == null) clear("lastOfferCount");
    }
    if (touched) changed += 1;
  }
  return changed;
}

const positiveFinite = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;

/** For the browser caches' checks: a ForeignFleaPrice as the server sends it. */
export function isForeignFleaPrice(value: unknown): value is ForeignFleaPrice {
  if (!value || typeof value !== "object") return false;
  const price = value as Partial<ForeignFleaPrice>;
  return positiveFinite(price.amount) && isForeignCurrency(price.currency) && positiveFinite(price.rubPerUnit);
}
