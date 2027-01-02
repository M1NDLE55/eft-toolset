import type { ForeignCurrency } from "@/app/lib/prices/flea-currency";
import { getGroupItems, getMapDetails, getWikiQuestsByItem } from "@/app/lib/api/tarkov-server";
import type { GameMode } from "@/components/game-mode/mode";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { bestBuy, bestSell } from "@/app/lib/item-price";
import { isItemSlug } from "@/app/lib/item-links";
import { buildMapGuide } from "@/app/lib/seo/map";

export interface MapKeyRow {
  name: string;
  slug: string | null;
  gridImageLink: string | null;
  /** Locks on this map the key opens. */
  locks: number;
  /** Cheapest way to buy it, in roubles: a trader, or the flea market's 24-hour average. */
  buyPrice: number | null;
  buySource: string | null;
  /** A flea buy price in another currency: what it costs in it; buyPrice is it at the mode's trader rate. */
  buyForeign?: { amount: number; currency: ForeignCurrency };
  /** Best sell price, after the flea fee (traders only where the flea trades in another currency). */
  sellPrice: number | null;
  /** Tasks that use the key, then quests only the wiki has so far that name it. */
  tasks: string[];
}

export interface MapKeys {
  key: string;
  name: string;
  keys: MapKeyRow[];
  /** Page slugs of the quests in `tasks` that only the wiki has so far, by name. */
  wikiQuestSlugs: Record<string, string>;
}

/** Every key that opens a lock on the map, with prices and the tasks that need it. */
export async function getMapKeys(gameMode: GameMode, mapKey: string): Promise<MapKeys | null> {
  const config = mapConfigs.find((map) => map.key === mapKey);
  if (!config) return null;
  const details = await getMapDetails(gameMode, mapKey);
  if (!details) return null;
  const guide = buildMapGuide(details);
  const [items, wikiQuests] = await Promise.all([getGroupItems(gameMode, guide.keys.map((key) => key.name)), getWikiQuestsByItem(gameMode)]);
  const wikiQuestSlugs: Record<string, string> = {};
  const byName = new Map(items.map((item) => [item.name, item]));
  const keys = guide.keys.map((key): MapKeyRow => {
    const item = byName.get(key.name);
    const buy = item ? bestBuy(item) : null;
    const sell = item ? bestSell(item) : null;
    const fromWiki = (item && wikiQuests.get(item.id)) ?? [];
    for (const quest of fromWiki) wikiQuestSlugs[quest.name] = quest.slug;
    return {
      name: key.name,
      slug: key.normalizedName && isItemSlug(key.normalizedName) ? key.normalizedName : null,
      gridImageLink: item?.gridImageLink ?? null,
      locks: key.locks,
      buyPrice: buy?.priceRUB ?? null,
      buySource: buy ? buy.vendor.name : null,
      ...(buy?.currency && buy.price !== undefined ? { buyForeign: { amount: buy.price, currency: buy.currency } } : {}),
      sellPrice: sell?.price ?? null,
      tasks: Array.from(new Set([...(item?.usedInTasks ?? []), ...fromWiki].map((quest) => quest.name))),
    };
  });
  keys.sort((a, b) => (b.buyPrice ?? b.sellPrice ?? 0) - (a.buyPrice ?? a.sellPrice ?? 0) || a.name.localeCompare(b.name));
  return { key: config.key, name: config.name, keys, wikiQuestSlugs };
}

export interface MapKeyIndexEntry {
  name: string;
  slug: string | null;
  locks: number;
}

export interface KeyCount {
  key: string;
  name: string;
  keys: number;
  /** Total locks opened by keys on this map, for hub summaries. */
  locks?: number;
  /** Locks on this map that also require power. */
  powerLocks?: number;
  /** Every key on this map, for cross-map key search on /keys. */
  keyList?: MapKeyIndexEntry[];
}

/** How many keys each map has, plus each map's key list for search on the keys hub. */
export async function getKeyCounts(gameMode: GameMode): Promise<KeyCount[]> {
  const counts = await Promise.all(
    mapConfigs.map(async (config) => {
      const details = await getMapDetails(gameMode, config.key);
      if (!details) return { key: config.key, name: config.name, keys: 0 };
      const guide = buildMapGuide(details);
      return {
        key: config.key,
        name: config.name,
        keys: guide.keys.length,
        locks: guide.keys.reduce((sum, entry) => sum + entry.locks, 0),
        powerLocks: guide.powerLocks,
        keyList: guide.keys.map((entry) => ({
          name: entry.name,
          slug: entry.normalizedName && isItemSlug(entry.normalizedName) ? entry.normalizedName : null,
          locks: entry.locks,
        })),
      };
    })
  );
  return counts.filter((entry) => entry.keys > 0);
}
