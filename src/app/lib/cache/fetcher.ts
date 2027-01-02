import type { GameMode } from "@/components/game-mode/context";
import { apiFetch } from "@/app/lib/api/transport";
import { TARKOV_OPERATIONS } from "@/app/lib/api/operations";
import type { QueryDefinition } from "@/app/lib/api/queryClient";
import { isForeignCurrency } from "@/app/lib/prices/flea-currency";
import type {
  CachedItem,
  ForeignFlea,
  CachedItemInfo,
  CachedKeyInfo,
  CachedVendorPrice,
  CatalogEntry,
  CatalogItem,
  ComposedItem,
  MarketBoard,
  MarketRow,
} from "./types";
import { isTaskUnlock as isOfferUnlock } from "./gunBuilder";
import { MAX_GROUP_ITEMS } from "@/app/lib/item-groups/limits";
import { isItemSlug } from "@/app/lib/item-links";

const NAME_BATCH_SIZE = 100;
const BATCH_CONCURRENCY = 2;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

interface ModeVariables {
  gameMode: GameMode;
}

interface GroupVariables extends ModeVariables {
  names: string[];
}

export type ItemReference = { name: string; slug?: never } | { slug: string; name?: never };

type DetailVariables = ModeVariables & ItemReference;

const ASSET_ORIGIN = "https://assets.tarkov.dev/";

export const itemCatalogQuery: QueryDefinition<ModeVariables, CatalogItem[]> = {
  id: "item-catalog",
  version: 4,
  staleTime: DAY,
  maxAge: 30 * DAY,
  persist: true,
  validate: isCatalog,
  fetch: async ({ gameMode }, signal) => {
    const entries = await apiFetch<unknown>(TARKOV_OPERATIONS.itemCatalog, { gameMode }, { signal });
    if (!Array.isArray(entries) || entries.length > 100_000) {
      throw new Error("The item catalog response was invalid.");
    }
    return entries.flatMap((entry) => (isCatalogEntry(entry) ? [expandCatalogEntry(entry)] : []));
  },
};

function isCatalogEntry(value: unknown): value is CatalogEntry {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    typeof value[0] === "string" &&
    /^[A-Za-z0-9_-]{1,64}$/.test(value[0]) &&
    typeof value[1] === "string" &&
    value[1].length > 0 &&
    value[1].length <= 500 &&
    (value[2] === null || (typeof value[2] === "string" && value[2].length <= 500)) &&
    (value[3] === null || (typeof value[3] === "string" && /^[A-Za-z0-9._-]{0,200}$/.test(value[3]))) &&
    (value[4] === null || (typeof value[4] === "string" && isItemSlug(value[4])))
  );
}

function expandCatalogEntry([id, name, shortName, image, normalizedName]: CatalogEntry): CatalogItem {
  return {
    id,
    normalizedName,
    name,
    shortName,
    gridImageLink: image === null ? null : `${ASSET_ORIGIN}${image || `${id}-grid-image.webp`}`,
  };
}

export const groupItemsQuery: QueryDefinition<GroupVariables, CachedItem[]> = {
  id: "group-items",
  // 4: a flea that trades in another currency is in foreignFlea, not in sellFor.
  version: 4,
  staleTime: 10 * MINUTE,
  maxAge: DAY,
  persist: true,
  validate: isCachedItems,
  fetch: async ({ names, gameMode }, signal, prices) => {
    const uniqueNames = Array.from(new Set(names.filter(Boolean))).sort();
    if (uniqueNames.length === 0) return [];
    if (uniqueNames.length > MAX_GROUP_ITEMS) {
      throw new Error(`A group can contain at most ${MAX_GROUP_ITEMS} items.`);
    }
    const batches = chunk(uniqueNames, NAME_BATCH_SIZE);
    const results: CachedItem[] = [];
    for (let index = 0; index < batches.length; index += BATCH_CONCURRENCY) {
      const responses = await Promise.all(
        batches.slice(index, index + BATCH_CONCURRENCY).map((batch) =>
          apiFetch<CachedItem[]>(
            TARKOV_OPERATIONS.groupItems,
            { names: batch, gameMode },
            { signal, prices }
          )
        )
      );
      for (const response of responses) results.push(...response);
    }
    return results;
  },
};

export const itemDetailQuery: QueryDefinition<DetailVariables, ComposedItem | null> = {
  id: "item-detail",
  // 8: a flea that trades in another currency is in foreignFlea, not in sellFor.
  version: 8,
  staleTime: 5 * MINUTE,
  maxAge: DAY,
  persist: true,
  validate: (value): value is ComposedItem | null => value === null || isComposedItem(value),
  fetch: async ({ gameMode, name, slug }, signal, prices) =>
    apiFetch<ComposedItem | null>(
      TARKOV_OPERATIONS.itemDetail,
      slug ? { gameMode, slug } : { gameMode, name },
      { signal, prices }
    ),
};

export const marketBoardQuery: QueryDefinition<ModeVariables, MarketBoard> = {
  id: "market-board",
  // 2: foreignFlea, for a flea that trades in another currency.
  version: 2,
  staleTime: 10 * MINUTE,
  maxAge: DAY,
  persist: true,
  validate: isMarketBoard,
  fetch: async ({ gameMode }, signal, prices) =>
    apiFetch<MarketBoard>(TARKOV_OPERATIONS.marketBoard, { gameMode }, { signal, prices }),
};

function isMarketBoard(value: unknown): value is MarketBoard {
  if (!value || typeof value !== "object") return false;
  const board = value as Partial<MarketBoard>;
  return [board.risers, board.fallers, board.perSlot].every(
    (rows) => Array.isArray(rows) && rows.length <= 50 && rows.every(isMarketRow)
  );
}

function isMarketRow(value: unknown): value is MarketRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<MarketRow>;
  return (
    typeof row.name === "string" &&
    row.name.length <= 500 &&
    (row.shortName === null || (typeof row.shortName === "string" && row.shortName.length <= 500)) &&
    (row.normalizedName === null || (typeof row.normalizedName === "string" && isItemSlug(row.normalizedName))) &&
    (row.gridImageLink === null || isSafeAssetUrl(row.gridImageLink)) &&
    typeof row.price === "number" &&
    Number.isFinite(row.price) &&
    typeof row.vendor === "string" &&
    row.vendor.length <= 100 &&
    typeof row.perSlot === "number" &&
    Number.isFinite(row.perSlot) &&
    (row.changeLast48hPercent === null ||
      (typeof row.changeLast48hPercent === "number" && Number.isFinite(row.changeLast48hPercent)))
  );
}

function chunk<T>(values: T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function isCatalog(value: unknown): value is CatalogItem[] {
  return Array.isArray(value) && value.length <= 100_000 && value.every(isCatalogItem);
}

function isCatalogItem(value: unknown): value is CatalogItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<CatalogItem>;
  return (
    typeof item.id === "string" &&
    (item.normalizedName === null || (typeof item.normalizedName === "string" && isItemSlug(item.normalizedName))) &&
    typeof item.name === "string" &&
    item.name.length <= 500 &&
    (item.shortName === null || typeof item.shortName === "string") &&
    (item.gridImageLink === null || isSafeAssetUrl(item.gridImageLink))
  );
}

function isCachedItems(value: unknown): value is CachedItem[] {
  return Array.isArray(value) && value.length <= 2_000 && value.every(isCachedItem);
}

function isCachedItem(value: unknown): value is CachedItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<CachedItem>;
  return (
    typeof item.id === "string" &&
    item.id.length <= 500 &&
    typeof item.normalizedName === "string" &&
    item.normalizedName.length <= 500 &&
    typeof item.name === "string" &&
    item.name.length <= 500 &&
    (item.shortName === null || typeof item.shortName === "string") &&
    (item.fleaMarketFee === null ||
      (typeof item.fleaMarketFee === "number" && Number.isFinite(item.fleaMarketFee))) &&
    typeof item.width === "number" &&
    Number.isFinite(item.width) &&
    item.width > 0 &&
    typeof item.height === "number" &&
    Number.isFinite(item.height) &&
    item.height > 0 &&
    (item.gridImageLink === null || item.gridImageLink === undefined || isSafeAssetUrl(item.gridImageLink)) &&
    (item.wikiLink === null || item.wikiLink === undefined || isSafeHttpsUrl(item.wikiLink)) &&
    Array.isArray(item.buyFor) &&
    item.buyFor.length <= 1_000 &&
    item.buyFor.every(isVendorPrice) &&
    Array.isArray(item.sellFor) &&
    item.sellFor.length <= 1_000 &&
    item.sellFor.every(isVendorPrice) &&
    Array.isArray(item.usedInTasks) &&
    item.usedInTasks.length <= 1_000 &&
    item.usedInTasks.every(
      (task) => typeof task?.name === "string" && task.name.length <= 500
    ) &&
    (item.changeLast48hPercent === null ||
      (typeof item.changeLast48hPercent === "number" &&
        Number.isFinite(item.changeLast48hPercent))) &&
    (item.foreignFlea === undefined || isForeignFlea(item.foreignFlea))
  );
}

function isComposedItem(value: unknown): value is ComposedItem {
  if (!isCachedItem(value)) return false;
  const item = value as Partial<ComposedItem>;
  const tasks = item.usedInTasks;
  if (!tasks) return false;
  return (
    tasks.length <= 1_000 &&
    tasks.every(
      (task) =>
        typeof task.name === "string" &&
        task.name.length <= 500 &&
        typeof task.minPlayerLevel === "number" &&
        (task.wikiLink === null || task.wikiLink === undefined || isSafeHttpsUrl(task.wikiLink)) &&
        Boolean(task.trader) &&
        typeof task.trader.name === "string" &&
        Array.isArray(task.objectives) &&
        task.objectives.length <= 1_000 &&
        task.objectives.every(
          (objective) =>
            objective.description === null ||
            (typeof objective.description === "string" && objective.description.length <= 10_000)
        )
    ) &&
    Array.isArray(item.hideoutRequirements) &&
    item.hideoutRequirements.length <= 1_000 &&
    item.hideoutRequirements.every(
      (entry) => isStationLevel(entry) && isFiniteNumber(entry.count) && typeof entry.foundInRaid === "boolean"
    ) &&
    Array.isArray(item.hideoutSlots) &&
    item.hideoutSlots.length <= 1_000 &&
    item.hideoutSlots.every((entry) => isStationLevel(entry) && isFiniteNumber(entry.slots)) &&
    (item.wikiQuests === undefined ||
      (Array.isArray(item.wikiQuests) &&
        item.wikiQuests.length <= 1_000 &&
        item.wikiQuests.every(
          (quest) =>
            typeof quest?.name === "string" &&
            quest.name.length <= 500 &&
            typeof quest.slug === "string" &&
            isItemSlug(quest.slug) &&
            (quest.trader === null || typeof quest.trader === "string")
        ))) &&
    Array.isArray(item.bartersUsing) &&
    item.bartersUsing.length <= 5_000 &&
    item.bartersUsing.every(isBarter) &&
    Array.isArray(item.craftsUsing) &&
    item.craftsUsing.length <= 5_000 &&
    item.craftsUsing.every(isCraft) &&
    (item.bartersGiving === undefined ||
      (Array.isArray(item.bartersGiving) && item.bartersGiving.length <= 5_000 && item.bartersGiving.every(isBarter))) &&
    (item.craftsGiving === undefined ||
      (Array.isArray(item.craftsGiving) && item.craftsGiving.length <= 5_000 && item.craftsGiving.every(isCraft))) &&
    (item.info === undefined || isItemInfo(item.info)) &&
    (item.key === undefined || isKeyInfo(item.key))
  );
}

/** Exported for tests. */
export function isKeyInfo(value: unknown): value is CachedKeyInfo {
  if (!value || typeof value !== "object") return false;
  const key = value as Partial<Record<keyof CachedKeyInfo, unknown>>;
  return (
    Array.isArray(key.maps) &&
    key.maps.length <= 50 &&
    key.maps.every((entry: unknown) => {
      if (!entry || typeof entry !== "object") return false;
      const map = entry as Partial<Record<"key" | "name" | "locks", unknown>>;
      return (
        typeof map.key === "string" &&
        map.key.length <= 80 &&
        /^[a-z0-9][a-z0-9-]*$/.test(map.key) &&
        typeof map.name === "string" &&
        map.name.length <= 200 &&
        isFiniteNumber(map.locks) &&
        map.locks >= 1 &&
        map.locks <= 1_000
      );
    }) &&
    (key.opens === null || (typeof key.opens === "string" && key.opens.length <= 1_000))
  );
}

function isItemInfo(value: unknown): value is CachedItemInfo {
  if (!value || typeof value !== "object") return false;
  const info = value as Partial<Record<keyof CachedItemInfo, unknown>>;
  const numbers = [
    info.weight,
    info.basePrice,
    info.avg24hPrice,
    info.low24hPrice,
    info.high24hPrice,
    info.lastLowPrice,
    info.lastOfferCount,
    info.stackMaxSize,
  ];
  return (
    (info.description === null || (typeof info.description === "string" && info.description.length <= 4_000)) &&
    numbers.every((entry) => entry === null || isFiniteNumber(entry)) &&
    Array.isArray(info.categories) &&
    info.categories.length <= 10 &&
    info.categories.every((entry) => typeof entry === "string" && entry.length <= 200)
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStationLevel(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const entry = value as { station?: { name?: unknown }; level?: unknown };
  return (
    typeof entry.station?.name === "string" && entry.station.name.length <= 500 && isFiniteNumber(entry.level)
  );
}

function isVendorPrice(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const price = value as Partial<Record<keyof CachedVendorPrice, unknown>> & { vendor?: { name?: unknown } };
  return (
    typeof price.priceRUB === "number" &&
    Number.isFinite(price.priceRUB) &&
    Boolean(price.vendor) &&
    typeof price.vendor?.name === "string" &&
    price.vendor.name.length <= 500 &&
    (price.minTraderLevel === undefined || (typeof price.minTraderLevel === "number" && Number.isFinite(price.minTraderLevel))) &&
    (price.taskUnlock === undefined || isOfferUnlock(price.taskUnlock)) &&
    (price.preset === undefined || (typeof price.preset === "string" && price.preset.length <= 500)) &&
    (price.currency === undefined || (isForeignCurrency(price.currency) && typeof price.price === "number" && Number.isFinite(price.price)))
  );
}

function isForeignFlea(value: unknown): value is ForeignFlea {
  if (!value || typeof value !== "object") return false;
  const flea = value as Partial<Record<keyof ForeignFlea, unknown>>;
  const nullableNumber = (field: unknown) => field === null || (typeof field === "number" && Number.isFinite(field));
  return isForeignCurrency(flea.currency) && nullableNumber(flea.lowestListing) && nullableNumber(flea.avg24h) && nullableNumber(flea.rubPerUnit);
}

function isContainedItems(value: unknown) {
  return (
    Array.isArray(value) &&
    value.length <= 1_000 &&
    value.every(
      (entry: unknown) =>
        Boolean(entry) &&
        typeof (entry as { quantity?: unknown }).quantity === "number" &&
        Number.isFinite((entry as { quantity: number }).quantity) &&
        typeof (entry as { item?: { name?: unknown } }).item?.name === "string" &&
        ((entry as { item: { name: string } }).item.name.length <= 500)
    )
  );
}

function isBarter(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const barter = value as Partial<ComposedItem["bartersUsing"][number]>;
  return (
    typeof barter.level === "number" &&
    typeof barter.trader?.name === "string" && barter.trader.name.length <= 500 &&
    isTaskUnlock(barter.taskUnlock) &&
    isContainedItems(barter.requiredItems) &&
    isContainedItems(barter.rewardItems) &&
    Boolean(barter.rewardItems?.length)
  );
}

function isCraft(value: unknown) {
  if (!value || typeof value !== "object") return false;
  const craft = value as Partial<ComposedItem["craftsUsing"][number]>;
  return (
    typeof craft.level === "number" &&
    typeof craft.station?.name === "string" && craft.station.name.length <= 500 &&
    isTaskUnlock(craft.taskUnlock) &&
    isContainedItems(craft.requiredItems) &&
    isContainedItems(craft.rewardItems) &&
    Boolean(craft.rewardItems?.length)
  );
}

function isTaskUnlock(value: unknown) {
  if (value === null || value === undefined) return true;
  if (!value || typeof value !== "object") return false;
  const unlock = value as { name?: unknown; wikiLink?: unknown };
  return (
    typeof unlock.name === "string" && unlock.name.length <= 500 &&
    (unlock.wikiLink === null || unlock.wikiLink === undefined || isSafeHttpsUrl(unlock.wikiLink))
  );
}

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isSafeAssetUrl(value: unknown): value is string {
  if (!isSafeHttpsUrl(value)) return false;
  return new URL(value).hostname === "assets.tarkov.dev";
}
