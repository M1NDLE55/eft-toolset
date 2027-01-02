import type { GameMode } from "@/components/game-mode/context";

// Seasonal PVP's flea market starts empty each season, but tarkov.dev keeps publishing each item's
// last flea prices until it scans the new market, so at a season's start every seasonal flea price
// is from the season before. Only `lastScan` (when tarkov.dev last scanned the item's flea listings)
// tells them apart: `updated` moves with every publish. See DATA_ARCHITECTURE.md ("Price feed").

/** The season seasonal PVP is in, and its flea market's. Update every field for the next season. */
export const CURRENT_SEASON = {
  name: "Season 2",
  /** Keeps what this browser recorded of each season's prices apart (price-history.ts). */
  number: 2,
  /**
   * When its market opened: the start of update 1.4.0.0's installation, which starts the season
   * (https://t.me/escapefromtarkovEN/7081). tarkov.dev's season feed gives an earlier start, which is wrong.
   */
  marketOpenedAt: Date.UTC(2026, 11, 26, 7),
  /** Whether co-op extracts work in it. Season 2 has them disabled (the wiki's map pages), though tarkov.dev lists them. */
  coopExtracts: false,
} as const;

/** Said over seasonal price tables while no item has a flea price from the current season. */
export const SEASON_FLEA_PENDING = `${CURRENT_SEASON.name} flea prices appear once tarkov.dev has scanned the new market.`;

/**
 * How far back a mode's recorded prices can be read from `since`: in seasonal PVP never past the
 * current season's opening, as the season before had its own economy, and maybe another currency.
 */
export function historyStart(gameMode: GameMode, since: number, opensAt: number = CURRENT_SEASON.marketOpenedAt) {
  return gameMode === "pvp-season" ? Math.max(since, opensAt) : since;
}

/** An item's flea fields as tarkov.dev's items file has them, all from the scan at `lastScan`. */
export interface FleaScanFields {
  lastLowPrice?: number | null;
  avg24hPrice?: number | null;
  low24hPrice?: number | null;
  high24hPrice?: number | null;
  lastOfferCount?: number | null;
  changeLast48hPercent?: number | null;
  changeLast48h?: number | null;
  lastScan?: string | null;
}

/** Every flea field of an item, all from one scan. */
export const FLEA_SCAN_FIELDS = ["lastLowPrice", "avg24hPrice", "low24hPrice", "high24hPrice", "lastOfferCount", "changeLast48hPercent", "changeLast48h"] as const;

/** Whether an item's flea prices are from the current market: always outside seasonal PVP. */
export function isCurrentFleaScan(gameMode: GameMode, lastScan: string | null | undefined, opensAt = CURRENT_SEASON.marketOpenedAt) {
  if (gameMode !== "pvp-season") return true;
  const time = lastScan ? Date.parse(lastScan) : Number.NaN;
  return Number.isFinite(time) && time >= opensAt;
}

/**
 * Blanks, in place, the flea prices of seasonal items tarkov.dev hasn't scanned since the current
 * season opened, so they read as unpriced on the flea everywhere. Trader offers stay. Each item's
 * prices come back with its first scan of the new market. Does nothing in other modes. Returns how
 * many items it blanked.
 */
export function dropPastSeasonFleaPrices(gameMode: GameMode, items: Iterable<FleaScanFields>, opensAt = CURRENT_SEASON.marketOpenedAt) {
  if (gameMode !== "pvp-season") return 0;
  let dropped = 0;
  for (const item of items) {
    if (isCurrentFleaScan(gameMode, item.lastScan, opensAt) || !FLEA_SCAN_FIELDS.some((field) => item[field] != null)) continue;
    for (const field of FLEA_SCAN_FIELDS) if (field in item) item[field] = null;
    dropped += 1;
  }
  return dropped;
}
