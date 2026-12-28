// Read by the Worker entry's page cache (page-cache.ts); set by routes and server functions.

/** A GET response carrying this header is kept at the edge for that many seconds. Never reaches clients. */
export const EDGE_TTL_HEADER = "X-EFT-Edge-TTL";

/**
 * How long each kind of page is kept before it renders again (served stale meanwhile), as the old
 * site's ISR `revalidate` values. See DATA_ARCHITECTURE.md ("Page caching").
 */
export const EDGE_TTL = {
  /** Prices are the content: item prices, PVE flea market, ammo, map keys. Open pages get newer prices pushed (live-prices.ts). */
  prices: 300,
  /** A page rendered without the data it wants (a price version not out yet, the season with tarkov.dev down): kept only until it can have it. */
  behind: 15,
  /**
   * Item pages. Their prices are pushed to the open page (live-prices.ts) and aren't marked up for
   * search engines, so the HTML's own prices only matter until the page is up.
   */
  items: 86_400,
  /** An item's market history (/api/prices/history): it gains a recording at most hourly. */
  marketHistory: 900,
  /** Best and Gunsmith builds: picked by price, so a build can change when prices do. */
  builds: 21_600,
  /** Quests, the keys hub, raid-planner maps, the season, the sitemap. */
  daily: 86_400,
  /** Pages whose HTML depends only on the code: kept until the next deployment, a year at most. */
  static: 31_536_000,
  /** A permanent redirect a page answers with (an item's old name link): changes only when the item is renamed. */
  redirect: 7 * 86_400,
  /** The longest a page's 404 is kept, never served stale, so an item tarkov.dev adds gets its page soon. */
  notFound: 600,
} as const;

export function edgeCacheHeaders(seconds: number): Record<string, string> {
  return { [EDGE_TTL_HEADER]: String(seconds) };
}
