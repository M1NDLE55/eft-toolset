import {
  getAmmoItems,
  getGunList,
  getGunPartLookup,
  getItemCatalog,
  getItemFacets,
  getMapDetails,
  getPreset,
} from "@/app/lib/api/tarkov-server";
import type { BuildSource } from "@/app/lib/builds/resolve";
import type { CatalogItem } from "@/app/lib/cache/types";
import { itemHref } from "@/app/lib/item-links";
import type { MapConfig } from "@/app/lib/maps/types";
import { indexCatalog, type CatalogIndex } from "@/app/lib/search/item-reference";
import type { MapDetails } from "@/app/lib/types/raidPlanner";
import { InputError, type GameMode, type Read, type ToolContext } from "./context";
import { readAccountQuestProgress } from "@/app/lib/quests/account-progress";
import { platform } from "@/app/lib/server/platform";
import { fuzzyBudget } from "./item-match";

// Data loaders and links shared by the tool modules. Loaders read through the tool's reader
// so cancellation and freshness tracking apply.

/** Public tools omit personalization when signed out or when accounts are unavailable. */
export function optionalProgress(context: ToolContext, gameMode: GameMode) {
  if (!context.userId) return null;
  const { durable } = platform();
  return durable ? readAccountQuestProgress(durable, context.userId, gameMode) : null;
}

export async function loadCatalogIndex(read: Read, gameMode: GameMode): Promise<CatalogIndex> {
  return indexCatalog(await read(() => getItemCatalog(gameMode)));
}

/**
 * The catalogue with each item's tarkov.dev types, for matching names players give: with the types, a
 * weapon's name means the weapon rather than its parts.
 */
export async function loadItemMatching(read: Read, gameMode: GameMode) {
  const [index, facets] = await Promise.all([loadCatalogIndex(read, gameMode), read(() => getItemFacets(gameMode))]);
  return { index, typesOf: (item: CatalogItem) => facets.byId.get(item.id)?.types };
}

/** Loads the part data a build needs, with loaders for presets and ammo. */
export async function loadBuildSource(read: Read, gameMode: GameMode): Promise<BuildSource> {
  const [lookup, guns] = await Promise.all([
    read(() => getGunPartLookup(gameMode)),
    read(() => getGunList(gameMode)),
  ]);
  return {
    gameMode,
    lookup,
    guns,
    loadPreset: (id) => read(() => getPreset(gameMode, id)),
    loadAmmo: (ids) => read(() => getAmmoItems(gameMode, [...ids], { barters: true })),
    budget: fuzzyBudget(),
  };
}

export async function loadMapDetails(read: Read, gameMode: GameMode, config: MapConfig): Promise<MapDetails> {
  const details = await read(() => getMapDetails(gameMode, config.key));
  if (!details) throw new InputError(`tarkov.dev has no data for ${config.name} in ${gameMode} mode.`);
  return details;
}

export function itemUrl(context: ToolContext, item: { name: string; normalizedName?: string | null }) {
  return `${context.origin}${itemHref(item)}`;
}
