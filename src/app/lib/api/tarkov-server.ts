import { itemIndexing, type IndexableItem, type ItemIndexing } from "@/app/lib/seo/item-index";
import type { GameMode } from "@/components/game-mode/context";
import { GAME_MODES, isGameMode } from "@/components/game-mode/mode";
import type {
  CachedBarter,
  CachedContainedItem,
  CachedCraft,
  CachedHideoutRequirement,
  CachedHideoutSlot,
  CachedItem,
  CachedTask,
  CachedVendorPrice,
  CatalogEntry,
  ComposedItem,
  MarketBoard,
  MarketRow,
  ItemUses,
  ItemWikiQuest,
  CachedItemInfo,
  CachedKeyInfo,
} from "@/app/lib/cache/types";
import type {
  AmmoItemData,
  BarterOffer,
  BuildItemData,
  GunListItem,
  ModSlotDef,
  PickItemData,
  PresetContents,
  SightKind,
  TaskUnlock,
  TraderOffer,
} from "@/app/lib/types/gunBuilder";
import type { TaskIndex, TaskNode } from "@/app/lib/builds/quests";
import { chainAfter, chainBefore, questGraph } from "@/app/lib/quests/graph";
import { mapPageKey } from "@/app/lib/quests/maps";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { readableMobName } from "@/app/lib/maps/mob-names";
import { isDisabledExtract } from "@/app/lib/maps/extract-rules";
import { untarSpawnPoints } from "@/app/lib/maps/untar-spawns";
import { infoboxFact } from "@/app/lib/wiki/item-wiki";
import { findItemWikiPage } from "@/app/lib/wiki/snapshot";
import {
  isFaction,
  type Faction,
  type PricedQuestItem,
  type QuestDetail,
  type QuestItem,
  type QuestItemNeed,
  type QuestKeys,
  type QuestList,
  type QuestMap,
  type QuestObjective,
  type QuestObjectiveCondition,
  type QuestObjectiveLocation,
  type QuestRef,
  type QuestRequirement,
  type QuestRewards,
  type QuestSummary,
  type WikiQuest,
  type WikiQuestSummary,
  type RequirementStatus,
} from "@/app/lib/quests/types";
import { isItemSlug } from "@/app/lib/item-links";
import { barterCost } from "@/app/lib/builds/price";
import { bestSell, FLEA_MARKET } from "@/app/lib/item-price";
import type {
  ExtractFaction,
  MapBoss,
  MapDetails,
  MapSpawn,
  SpawnKind,
} from "@/app/lib/types/raidPlanner";
import { orderQuests, orderTraders } from "@/app/lib/quests/order";
import { isSameQuest, itemsNamedBy, readWikiQuests } from "@/app/lib/quests/wiki-quests";
import { projectSeason, type RawSeason, type Season } from "@/app/lib/season/season";
import { TARKOV_OPERATIONS, type TarkovOperation } from "./operations";
import { regionalCache } from "./shared-cache";
import {
  clearItemIndexCache,
  deriveItemIndex,
  forgetDerivedItemIndex,
  loadItemIndex,
  type ExpandedItemIndex,
  type ItemCopies,
} from "./item-index";
import {
  clearPriceFeedCache,
  isCurrentPriceFeed,
  latestPriceFeed,
  NO_PRICES,
  PRICE_FEED_FORMAT,
  priceFeedOrigin,
  priceFeedRefreshes,
  priceVersionOf,
  projectPriceRows,
  readPriceFeed,
  type PriceFeed,
  type PriceFeedRows,
  type PriceFeedWire,
} from "./price-feed";
import { devTimeScale, refresher } from "./refresher";
import { clearMapLookupCache, deriveMapLookup, forgetDerivedMapLookup, loadMapLookup, type MapCopies, type MapLookup } from "./map-lookup";
import { readSnapshot } from "./tarkov-snapshot";
import { dropPastSeasonFleaPrices } from "@/app/lib/prices/seasonal-market";
import {
  dropInconsistentFleaFields,
  fleaCurrencyOf,
  fleaRoubles,
  fleaTermsOf,
  type FleaCurrency,
  type FleaTerms,
  type ForeignFleaPrice,
} from "@/app/lib/prices/flea-currency";
import { isRecord, isShortString, MAX_OBJECTIVE_NODES, validateResourceData } from "./tarkov-validate";
import { hasValidationStamp, validationStampOf } from "./validation-stamp";
import { USER_AGENT } from "./user-agent";
import { AsyncLocalStorage } from "node:async_hooks";
import { sharedAcrossRequests, type SharedStore } from "@/app/lib/server/platform";
import { RequestSlots } from "@/app/lib/server/request-slots";
import { isLoading, LONG_LOAD_MS, shareLoad, type LoadCell } from "@/app/lib/server/shared-load";

// TARKOV_UPSTREAM_URL points a local build at a stand-in upstream (scripts/mcp-load.mjs); production never sets it.
const UPSTREAM_BASE_URL = process.env.TARKOV_UPSTREAM_URL?.replace(/\/+$/, "") || "https://json.tarkov.dev";
// tarkov.dev answers in well under a second; a request still going after this won't help.
const UPSTREAM_TIMEOUT_MS = 12_000;
const UPSTREAM_MAX_BYTES = 32 * 1024 * 1024;
const MAX_UPSTREAM_REQUESTS = 4;
/**
 * Requests per refresh for a caller with no copy at all: quick failures (a reset connection, a 5xx)
 * are tried again after a short wait. Refreshes of a copy make one request; the copy is served if it fails.
 */
const UPSTREAM_ATTEMPTS = 3;
const UPSTREAM_RETRY_DELAYS_MS = [250, 1_000];
/** A 429 asking for a longer wait than this ends the refresh instead of being waited out. */
const UPSTREAM_RETRY_AFTER_WAIT_MS = 2_000;
// After a refresh fails, the dataset isn't requested again for a while (doubling up to the max),
// so a tarkov.dev outage costs one request per dataset per wait (about ten an hour). Callers holding
// a copy get the copy meanwhile; only a caller with no copy at all gets an error, with the time left
// as retryAfter.
const RETRY_BASE_MS = 10_000;
const RETRY_MAX_MS = 10 * 60_000;
const RETRY_AFTER_MAX_MS = 60 * 60_000;
/** The wait to report for a dataset still being tried: its retries, then the longest first wait. */
const UNSETTLED_WAIT_MS = 1.5 * UPSTREAM_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0) + 1.2 * RETRY_BASE_MS;
/** How long an MCP tool holding a stale copy waits for its refresh before taking the copy (see staleWaitMs). */
export const MCP_STALE_WAIT_MS = 2_500;
/** The oldest copy a read accepts when tarkov.dev can't be reached, unless the read asks otherwise. */
export const RESOURCE_MAX_STALE_MS = 6 * 60 * 60_000;
/** How long the price feed's origin waits for its items refresh before serving the copy it has, marked stale. */
export const PRICE_FEED_ORIGIN_WAIT_MS = 5_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const SHARED_KEY_VERSION = 1;
/** KV takes values up to 25 MiB; leave room for multi-byte characters (as shared-cache.ts). */
const SHARED_MAX_CHARS = 12_000_000;
// Bodies are written once per version. One that expires while still current is written again by
// the refresher when an instance finds it missing.
const SHARED_BODY_TTL_SECONDS = 7 * 24 * 60 * 60;
// tarkov.dev expands "any item" objectives (e.g. "Sell any items to Prapor") into
// every eligible item: 3,000+ IDs. The largest real category objective is ~110.
const MAX_ITEM_SPECIFIC_OBJECTIVE_IDS = 1_000;
const MAX_NAMES = 100;
const MAX_IDS = 100;

export type Resource =
  | "items"
  | "items_en"
  | "tasks"
  | "tasks_en"
  | "traders"
  | "traders_en"
  | "barters"
  | "crafts"
  | "hideout"
  | "hideout_en"
  | "maps"
  | "maps_en"
  | "season"
  | "season_en";

interface ResourcePolicy {
  freshMs: number;
  /** Until this age a stale copy is served while it refreshes; after it, callers wait. */
  revalidateMs: number;
  shared: boolean;
}

/** How often a shared dataset is checked with tarkov.dev, at most: hourly (faster only in local simulations). */
const SHARED_FRESH_MS = HOUR_MS / devTimeScale();

const RESOURCE_POLICIES: Record<Resource, ResourcePolicy> = {
  // The largest file. Its prices change about every 10 minutes, but instances read prices from the
  // price feed (price-feed.ts) and the rest from the copy they hold, so this freshness only applies
  // while the feed can't be read. The file stays per isolate.
  items: { freshMs: 5 * MINUTE_MS, revalidateMs: 30 * MINUTE_MS, shared: false },
  // Everything else is shared: the refresher (data-refresh-do.ts) checks it with tarkov.dev at most
  // hourly, only while it is asked for, and writes changed copies to KV for every instance. A copy
  // past the hour is served while the instance asks the refresher in the background.
  maps: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  tasks: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  items_en: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  barters: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  crafts: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  hideout: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  hideout_en: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  maps_en: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  tasks_en: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  traders: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  traders_en: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  season: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
  season_en: { freshMs: SHARED_FRESH_MS, revalidateMs: RESOURCE_MAX_STALE_MS, shared: true },
};

/** The mode tarkov.dev publishes the season under; the other modes have no season files. */
const SEASON_MODE: GameMode = "pvp-season";
const SEASON_RESOURCES: ReadonlySet<Resource> = new Set(["season", "season_en"]);

type Dictionary<T> = Record<string, T>;
type TranslationDictionary = Dictionary<string>;

interface UpstreamEnvelope<T> {
  data: T;
}

export interface RawContainedItem {
  item?: string;
  count?: number;
  attributes?: { tool?: boolean | null } | null;
}

export interface RawTraderOffer {
  trader?: string;
  priceRUB?: number | null;
  minTraderLevel?: number | null;
  /** Buy offers only: the task that unlocks the offer. */
  taskUnlock?: string | null;
}

export interface RawSlot {
  id?: string;
  name?: string;
  nameId?: string;
  required?: boolean;
  filters?: {
    allowedItems?: string[];
  };
}

export interface RawItemProperties {
  propertiesType?: string;
  caliber?: string | null;
  ergonomics?: number | null;
  recoilModifier?: number | null;
  recoilVertical?: number | null;
  recoilHorizontal?: number | null;
  fireRate?: number | null;
  fireModes?: string[] | null;
  defaultAmmo?: string | null;
  defaultPreset?: string | null;
  defaultWidth?: number | null;
  defaultHeight?: number | null;
  presets?: string[] | null;
  slots?: RawSlot[] | null;
  baseItem?: string | null;
  capacity?: number | null;
  allowedAmmo?: string[] | null;
  damage?: number | null;
  armorDamage?: number | null;
  penetrationPower?: number | null;
  fragmentationChance?: number | null;
  projectileCount?: number | null;
  initialSpeed?: number | null;
  accuracyModifier?: number | null;
  /** Sights and weapons: how far the sight can be zeroed, in metres. */
  sightingRange?: number | null;
}

export interface RawItem {
  id?: string;
  normalizedName?: string;
  name?: string;
  shortName?: string | null;
  gridImageLink?: string | null;
  wikiLink?: string | null;
  fleaMarketFee?: number | null;
  minLevelForFlea?: number | null;
  width?: number | null;
  height?: number | null;
  weight?: number | null;
  basePrice?: number | null;
  lastLowPrice?: number | null;
  avg24hPrice?: number | null;
  low24hPrice?: number | null;
  high24hPrice?: number | null;
  lastOfferCount?: number | null;
  stackMaxSize?: number | null;
  /** A translation key, like name. */
  description?: string | null;
  changeLast48hPercent?: number | null;
  types?: string[] | null;
  categories?: string[] | null;
  handbookCategories?: string[] | null;
  /** When tarkov.dev last updated the item's data (its prices, mostly), as an ISO time. */
  updated?: string | null;
  /** When tarkov.dev last scanned the item's flea listings, as an ISO time (see seasonal-market.ts). */
  lastScan?: string | null;
  buyFromTrader?: RawTraderOffer[] | null;
  sellToTrader?: RawTraderOffer[] | null;
  conflictingItems?: string[] | null;
  conflictingSlotIds?: string[] | null;
  properties?: RawItemProperties | null;
  containsItems?: RawContainedItem[] | null;
}

export interface RawTaskObjective {
  id?: string | null;
  description?: string | null;
  type?: string | null;
  count?: number | null;
  foundInRaid?: boolean | null;
  optional?: boolean | null;
  item?: string | null;
  items?: string[] | null;
  markerItem?: string | null;
  containsAll?: unknown;
  containsOne?: unknown;
  wearing?: unknown;
  usingWeapon?: unknown;
  usingWeaponMods?: unknown;
  notWearing?: unknown;
  /** buildWeapon objectives: item categories the build must contain one of each. */
  containsCategory?: unknown;
  /** buildWeapon objectives: stat requirements, such as {ergonomics: {compareMethod: ">=", value: 40}}. */
  buildAttributes?: unknown;
  /** Map ids. */
  maps?: string[] | null;
  /** Keys the objective needs: every group, any one key of each. */
  requiredKeys?: string[][] | null;
  /** findQuestItem, giveQuestItem, and plantQuestItem objectives: an id in the tasks data's questItems. */
  questItem?: string | null;
  /** useItem objectives: items any of which can be used. */
  useAny?: string[] | null;
  /** taskStatus objectives and fail conditions: the other task and the statuses that count. */
  task?: string | null;
  status?: string[] | null;
  /** visit, mark, plant and similar objectives: where. Not shape-checked; read with `objectiveLocations`. */
  zones?: unknown;
  /** findQuestItem objectives: the spots the item can be. Not shape-checked; read with `objectiveLocations`. */
  possibleLocations?: unknown;
}

export interface RawTaskRewards {
  traderStanding?: { trader?: string | null; standing?: number | null }[] | null;
  items?: RawContainedItem[] | null;
  offerUnlock?: { trader?: string | null; level?: number | null; item?: string | null }[] | null;
  skillLevelReward?: { skill?: string | null; level?: number | null }[] | null;
  /** Trader ids. */
  traderUnlock?: string[] | null;
  craftUnlock?: { station?: string | null; level?: number | null; item?: string | null; count?: number | null }[] | null;
}

interface RawQuestItem {
  name?: string | null;
  shortName?: string | null;
  gridImageLink?: string | null;
}

export interface RawTask {
  id?: string;
  name?: string;
  normalizedName?: string;
  minPlayerLevel?: number | null;
  wikiLink?: string | null;
  trader?: string | null;
  factionName?: string | null;
  objectives?: RawTaskObjective[] | null;
  /** Tasks this one needs, and the statuses (complete, active, failed) that satisfy each. */
  taskRequirements?: { task?: string | null; status?: string[] | null }[] | null;
  traderRequirements?: {
    trader?: string | null;
    requirementType?: string | null;
    compareMethod?: string | null;
    value?: number | null;
  }[] | null;
  experience?: number | null;
  kappaRequired?: boolean | null;
  lightkeeperRequired?: boolean | null;
  restartable?: boolean | null;
  taskImageLink?: string | null;
  /** The task's map id, when it has one. */
  map?: string | null;
  neededKeys?: { map?: string | null; keys?: string[] | null }[] | null;
  failConditions?: RawTaskObjective[] | null;
  startRewards?: RawTaskRewards | null;
  finishRewards?: RawTaskRewards | null;
  /** The id of a prestige the task needs, in the tasks data's prestige list. */
  requiredPrestige?: string | null;
}

export interface RawBarter {
  trader?: string;
  taskUnlock?: string | null;
  minTraderLevel?: number | null;
  requiredItems?: RawContainedItem[] | null;
  offeredItem?: RawContainedItem | null;
}

export interface RawCraft {
  station?: string;
  taskUnlock?: string | null;
  level?: number | null;
  requiredItems?: RawContainedItem[] | null;
  productItem?: RawContainedItem | null;
}

export interface RawNamedEntity {
  id?: string;
  name?: string;
  normalizedName?: string;
}

export interface RawHideoutStation extends RawNamedEntity {
  levels?: {
    level?: number | null;
    itemRequirements?: {
      item?: string | null;
      count?: number | null;
      attributes?: { foundInRaid?: boolean | null } | null;
    }[] | null;
    bonuses?: { type?: string | null; value?: number | null; slotItems?: string[] | null }[] | null;
  }[] | null;
}

export interface RawPosition {
  x: number;
  y: number;
  z: number;
}

export interface RawMap {
  normalizedName?: string;
  name?: string;
  players?: string | null;
  raidDuration?: number | null;
  coordinateToCardinalRotation?: number | null;
  wiki?: string | null;
  /** Item ids of the keys needed to enter the map. */
  accessKeys?: unknown;
  extracts?: {
    id?: string;
    name?: string | null;
    faction?: string | null;
    position?: RawPosition | null;
    outline?: { x: number; z: number }[] | null;
    top?: number | null;
    bottom?: number | null;
    transferItem?: { item?: unknown; count?: unknown } | null;
  }[];
  transits?: {
    id?: string;
    description?: string | null;
    conditions?: string | null;
    /** The id of the map it leads to. */
    map?: string | null;
    position?: RawPosition | null;
    outline?: { x: number; z: number }[] | null;
    top?: number | null;
    bottom?: number | null;
  }[];
  spawns?: {
    zoneName?: string | null;
    position?: RawPosition | null;
    sides?: string[] | null;
    categories?: string[] | null;
  }[];
  locks?: {
    lockType?: string | null;
    needsPower?: boolean | null;
    position?: RawPosition | null;
    key?: string | null;
  }[];
  hazards?: {
    name?: string | null;
    hazardType?: string | null;
    position?: RawPosition | null;
    outline?: { x: number; z: number }[] | null;
    top?: number | null;
    bottom?: number | null;
  }[];
  lootContainers?: {
    position?: RawPosition | null;
    lootContainer?: string | null;
  }[];
  switches?: {
    id?: string;
    name?: string | null;
    position?: RawPosition | null;
    // Read defensively in projectSwitchLinks, so a format change drops the links rather than the map.
    activatedBy?: unknown;
    activates?: unknown;
  }[];
  stationaryWeapons?: {
    position?: RawPosition | null;
    stationaryWeapon?: string | null;
  }[];
  // Read defensively in projectBosses, so a format change drops bosses rather than the map.
  bosses?: Record<string, unknown>[];
}

export interface RawCategory {
  name?: string;
  normalizedName?: string;
  parent?: string | null;
}

interface ItemsData {
  items?: Dictionary<RawItem>;
  itemCategories?: Dictionary<RawCategory>;
  handbookCategories?: Dictionary<RawCategory>;
  fleaMarket?: {
    sellOfferFeeRate?: number | null;
    sellRequirementFeeRate?: number | null;
    /** The player level the mode's flea market opens at. */
    minPlayerLevel?: number | null;
    /** The currencies the mode's flea market trades in; none listed means roubles (flea-currency.ts). */
    allowedCurrencies?: unknown;
  };
}

interface TasksData {
  tasks?: Dictionary<RawTask>;
  questItems?: Dictionary<RawQuestItem>;
  prestige?: { id?: string | null; prestigeLevel?: number | null }[] | null;
}

interface MapsData {
  maps?: Dictionary<RawMap>;
  lootContainers?: Dictionary<RawNamedEntity>;
  stationaryWeapons?: Dictionary<RawNamedEntity>;
  mobs?: Record<string, unknown>;
}

interface ResourceCacheEntry {
  /** Last confirmed with tarkov.dev, here, by another instance, or by the build (source "deployment"). */
  fetchedAt: number;
  value?: UpstreamEnvelope<unknown>;
  /** Where value came from: tarkov.dev (directly or through the shared cache), or the deployment's snapshot. */
  source?: DataSource;
  etag?: string;
  lastModified?: string;
  /** The refresh in flight; absent before the first. */
  refresh?: LoadCell<UpstreamEnvelope<unknown>>;
  /** Reading the deployment's snapshot: started once per entry. */
  seed?: LoadCell<void>;
  /** A caller gave up waiting for the refresh in flight, so later ones don't wait for it either. */
  slowRefresh?: boolean;
  failedAt?: number;
  failures?: number;
  retryAt?: number;
  lastError?: string;
  /** The copy's size as JSON characters, for the memory guard. */
  sizeChars?: number;
}

export type DataSource = "tarkov.dev" | "deployment";

interface Refreshed {
  value: UpstreamEnvelope<unknown>;
  etag?: string;
  lastModified?: string;
  checkedAt: number;
  /** The copy's size as JSON characters, when known. */
  chars?: number;
}

interface ItemsContext {
  items: RawItem[];
  byId: Map<string, RawItem>;
  byName: Map<string, RawItem>;
  bySlug: Map<string, RawItem>;
  nameById: Map<string, string>;
  translations: TranslationDictionary;
  fleaMarket?: ItemsData["fleaMarket"];
  /** What the mode's flea prices are in, and the mode's trader rate for that currency. */
  flea: FleaTerms;
  /** Item category id to its English name. */
  categoryNames: Map<string, string>;
}

interface TasksContext {
  tasks: RawTask[];
  byId: Map<string, RawTask>;
  byItem: Map<string, TaskItemUse[]>;
  questItems: Dictionary<RawQuestItem>;
  /** Prestige id to its level. */
  prestigeLevels: Map<string, number>;
  translations: TranslationDictionary;
}

interface TaskItemUse {
  task: RawTask;
  /** The task's objectives that involve the indexed item. */
  objectives: RawTaskObjective[];
}

interface HideoutContext {
  stationNames: Map<string, string>;
  requirementsByItem: Map<string, CachedHideoutRequirement[]>;
  slotsByItem: Map<string, CachedHideoutSlot[]>;
}

interface RelationsContext {
  bartersByItem: Map<string, RawBarter[]>;
  bartersByReward: Map<string, RawBarter[]>;
  craftsByItem: Map<string, RawCraft[]>;
  craftsByReward: Map<string, RawCraft[]>;
}

interface OfferContext {
  traderNames: Map<string, string>;
  itemById: Map<string, RawItem>;
  translations: TranslationDictionary;
  taskUnlock: (taskId: string | null | undefined) => TaskUnlock | null;
  bartersByReward?: Map<string, RawBarter[]>;
  flea: FleaTerms;
}

interface MemoEntry {
  inputs: readonly unknown[];
  value: unknown;
}

export class TarkovUpstreamError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** When asking again could succeed: tarkov.dev's Retry-After, or the time left before the next refresh. */
    readonly retryAfterMs?: number,
    /** A bad payload rather than a failed request: asking again right away won't help. */
    readonly permanent = false,
    /** The request ran out of time: tarkov.dev is slow, so it isn't asked again within the refresh. */
    readonly timedOut = false
  ) {
    super(message);
    this.name = "TarkovUpstreamError";
  }

  // This module is bundled into several server chunks that share one resource cache through
  // globalThis, so a refresh started by one chunk (the boot-time warm-up, say) rejects with another
  // copy of this class. Recognise every copy by name, so instanceof works wherever the error lands.
  static [Symbol.hasInstance](value: unknown) {
    return value instanceof Error && value.name === "TarkovUpstreamError";
  }
}

export class TarkovRequestError extends Error {
  constructor(message: string, readonly code = "INVALID_REQUEST") {
    super(message);
    this.name = "TarkovRequestError";
  }
}

const CACHE_KEY = "__eftTarkovCache:3";
const sharedCache = globalThis as typeof globalThis & {
  [CACHE_KEY]?: { resources: Map<string, ResourceCacheEntry>; memos: Map<string, MemoEntry> };
};
sharedCache[CACHE_KEY] ??= { resources: new Map(), memos: new Map() };
const resourceCache = sharedCache[CACHE_KEY].resources;
const memoCache = sharedCache[CACHE_KEY].memos;
/** A copy a read used, with when it was confirmed and where it came from at the time. */
interface UsedCopy {
  entry: ResourceCacheEntry;
  value: unknown;
  fetchedAt: number;
  source: DataSource;
  /** Its refresh had failed, or didn't arrive within the read's wait. */
  stale: boolean;
  /**
   * Only its static data (names, stats, slots) was used, with prices from a newer copy, so its age
   * and freshness don't count for the read.
   */
  staticOnly?: boolean;
}

/** A read's use of the price feed is noted under `<gameMode>/prices`. */
const PRICES_SUFFIX = "/prices";
/** Marks a snapshot entry for a copy whose static data alone the read used. */
const STATIC_SUFFIX = "#static";
/** Stands in for the feed's cache entry in a read's notes; price-feed.ts keeps the feed's state. */
const FEED_ENTRY: ResourceCacheEntry = { fetchedAt: 0 };

const operationContext = new AsyncLocalStorage<{
  resources: Set<ResourceCacheEntry>;
  used: Map<string, UsedCopy>;
  maxStaleMs: number;
  staleWaitMs: number;
  minPricesVersion?: { gameMode: GameMode; version: number };
  signal?: AbortSignal;
}>();
/** Stands in for a dataset a read saw two different copies of, so its snapshot never matches. */
const MIXED_COPIES = Symbol("mixed copies");

const MAX_CONCURRENT_OPERATIONS = 16;
/** Longer than any operation runs: an MCP tool call has 40 seconds (MCP_TOOL_DEADLINE_MS). */
const OPERATION_MAX_HOLD_MS = 60_000;
const operationSlots = new RequestSlots(MAX_CONCURRENT_OPERATIONS, OPERATION_MAX_HOLD_MS);

export function tryAcquireOperationSlot() {
  return operationSlots.tryAcquire();
}

export function releaseOperationSlot() {
  operationSlots.release();
  // A render may have been waiting for this one rather than for another render.
  renderSlots.wakeNext();
}

// Page renders queue for a slot instead of giving up: a cached page waits for its data. They hold
// at most RENDER_SLOTS at once, so /api/tarkov and MCP, which take a slot or answer busy, always
// have some left.
const RENDER_SLOTS = 12;
/** Longer than a render holds one: RENDER_TIMEOUT_MS (server-render.ts). */
const RENDER_MAX_HOLD_MS = 30_000;
const renderSlots = new RequestSlots(RENDER_SLOTS, RENDER_MAX_HOLD_MS, operationSlots);

/** Waits for a render slot, for `inRenderSlot`, which releases it. Rejects when the signal aborts first. */
export function waitForRenderSlot(signal: AbortSignal): Promise<void> {
  return renderSlots.acquire(signal);
}

/**
 * Runs a render's read in the slot it waited for, then releases it. The request stays alive until then:
 * if its visitor leaves first, the runtime would stop it where it is and the slot would stay taken.
 */
export function inRenderSlot<T>(read: () => Promise<T>): Promise<T> {
  return sharedAcrossRequests((async () => read())().finally(releaseRenderSlot));
}

export function releaseRenderSlot() {
  renderSlots.release();
}

const OPERATION_VARIABLES: Record<TarkovOperation, readonly string[]> = {
  [TARKOV_OPERATIONS.itemCatalog]: ["gameMode"],
  [TARKOV_OPERATIONS.groupItems]: ["gameMode", "names"],
  [TARKOV_OPERATIONS.itemDetail]: ["gameMode", "name", "slug"],
  [TARKOV_OPERATIONS.gunList]: ["gameMode"],
  [TARKOV_OPERATIONS.buildItems]: ["gameMode", "ids"],
  [TARKOV_OPERATIONS.pickItems]: ["gameMode", "ids"],
  [TARKOV_OPERATIONS.preset]: ["gameMode", "id"],
  [TARKOV_OPERATIONS.ammoItems]: ["gameMode", "ids"],
  [TARKOV_OPERATIONS.mapDetails]: ["gameMode", "mapKey"],
  [TARKOV_OPERATIONS.marketBoard]: ["gameMode"],
  [TARKOV_OPERATIONS.questList]: ["gameMode"],
  [TARKOV_OPERATIONS.priceFeed]: ["gameMode"],
};

export interface TarkovReadOptions {
  signal?: AbortSignal;
  /**
   * The oldest copy to take when tarkov.dev can't be reached in time (default RESOURCE_MAX_STALE_MS).
   * Cached pages keep the default, so a failed background render keeps the previous page rather
   * than caching older data; MCP tools take any copy and say how old it is.
   */
  maxStaleMs?: number;
  /**
   * How long to wait for a due refresh before taking the copy in hand (default: until the refresh
   * ends). Page renders wait, so they don't cache an older copy when tarkov.dev is merely slow; MCP
   * tools wait MCP_STALE_WAIT_MS and say the data is stale.
   */
  staleWaitMs?: number;
  /**
   * The price feed version the read must have at least (a page refetching after the refresher's push,
   * see live-prices.ts): an older copy is refreshed first, waiting a few seconds at most.
   */
  minPricesVersion?: { gameMode: GameMode; version: number };
  /** Called when the result was built from a copy whose refresh failed or didn't finish in time. */
  onStale?: (info: { source: DataSource }) => void;
  onDataAge?: (ageMs: number) => void;
  /** Called when the read used item prices: where the oldest it used came from, its age, and whether it was stale. */
  onPriceSource?: (info: PriceSourceInfo) => void;
  onSnapshot?: (snapshot: DataSnapshot) => void;
}

export interface PriceSourceInfo {
  gameMode: GameMode;
  /** Our price feed, tarkov.dev's items file loaded by this instance, or the copy bundled with the deployment. */
  source: "feed" | "items-file" | "snapshot";
  /** Since the prices were last confirmed with tarkov.dev. */
  ageMs: number;
  stale: boolean;
  /** The feed's version, which live pages compare with the refresher's; null for prices from the items file. */
  version: number | null;
}

export type DataSnapshot = ReadonlyArray<readonly [key: string, entry: object, value: unknown]>;

/** Whether a result built from these copies can stand in for a fresh read. Due datasets start refreshing, as in a read. */
export function canReuseSnapshot(snapshot: DataSnapshot) {
  if (snapshot.length === 0) return false;
  const now = Date.now();
  const due: [string, ResourceCacheEntry][] = [];
  for (const [key, entry, value] of snapshot) {
    if (key.endsWith(PRICES_SUFFIX)) {
      if (!isCurrentPriceFeed(key.slice(0, -PRICES_SUFFIX.length) as GameMode, value)) return false;
      continue;
    }
    if (key.endsWith(STATIC_SUFFIX)) {
      const base = key.slice(0, -STATIC_SUFFIX.length);
      const current = derivedCopies.get(base) ?? resourceCache.get(base);
      if (current !== entry || current.value !== value) return false;
      continue;
    }
    const current = resourceCache.get(key);
    if (current !== entry || current.value !== value || current.failedAt !== undefined) return false;
    const policy = RESOURCE_POLICIES[resourceOf(key)];
    if (now - current.fetchedAt >= policy.revalidateMs) return false;
    if (now - current.fetchedAt >= policy.freshMs) due.push([key, current]);
  }
  for (const [key, entry] of due) {
    const [gameMode] = key.split("/") as [GameMode];
    void refreshResource(gameMode, resourceOf(key), entry).catch(() => undefined);
  }
  return true;
}

function resourceOf(key: string) {
  return key.slice(key.indexOf("/") + 1) as Resource;
}

// Track cancellation and freshness for server-side reads.
export async function runTarkovRead<T>(
  work: () => Promise<T>,
  options: TarkovReadOptions = {}
): Promise<T> {
  const context = {
    resources: new Set<ResourceCacheEntry>(),
    used: new Map<string, UsedCopy>(),
    maxStaleMs: options.maxStaleMs ?? RESOURCE_MAX_STALE_MS,
    staleWaitMs: options.staleWaitMs ?? Number.POSITIVE_INFINITY,
    minPricesVersion: options.minPricesVersion,
    signal: options.signal,
  };
  return operationContext.run(context, async () => {
    options.signal?.throwIfAborted();
    const data = await waitForCaller(work(), options.signal).catch((error: unknown) => {
      throw error instanceof TarkovUpstreamError ? withLongestWait(error, context.resources, context.maxStaleMs) : error;
    });
    // From the copies the read used, not the entries now: a refresh may have landed since.
    const used = Array.from(context.used.values()).filter((copy) => !copy.staticOnly);
    const isStale = (copy: UsedCopy) => copy.stale || copy.entry.failedAt !== undefined;
    const stale = used.filter(isStale);
    if (stale.length > 0) {
      options.onStale?.({ source: stale.some((copy) => copy.source === "deployment") ? "deployment" : "tarkov.dev" });
    }
    const oldest = Math.min(...used.map((copy) => copy.fetchedAt));
    if (Number.isFinite(oldest)) options.onDataAge?.(Math.max(0, Date.now() - oldest));
    const prices = Array.from(context.used)
      .filter(([key, copy]) => key.endsWith(PRICES_SUFFIX) || (key.endsWith("/items") && !copy.staticOnly))
      .sort(([, a], [, b]) => a.fetchedAt - b.fetchedAt)[0];
    if (prices) {
      const [key, copy] = prices;
      options.onPriceSource?.({
        gameMode: key.slice(0, key.indexOf("/")) as GameMode,
        source: copy.source === "deployment" ? "snapshot" : key.endsWith(PRICES_SUFFIX) ? "feed" : "items-file",
        ageMs: Math.max(0, Date.now() - copy.fetchedAt),
        stale: isStale(copy),
        version: key.endsWith(PRICES_SUFFIX) && copy.value !== MIXED_COPIES ? (copy.value as unknown as PriceFeed).version : null,
      });
    }
    options.onSnapshot?.(
      Array.from(context.used, ([key, { entry, value, staticOnly }]) => [staticOnly ? key + STATIC_SUFFIX : key, entry, value] as const)
    );
    return data;
  });
}

/**
 * A read fails as soon as one dataset does, while others may still be failing or about to; retrying
 * after the first one's wait would only meet the next. So the error carries the longest wait.
 */
function withLongestWait(error: TarkovUpstreamError, entries: Iterable<ResourceCacheEntry>, maxStaleMs: number) {
  const now = Date.now();
  let waitMs = error.retryAfterMs ?? 0;
  for (const entry of entries) {
    // Datasets the read had a copy of didn't make it fail.
    if (entry.value && now - entry.fetchedAt < maxStaleMs) continue;
    if (entry.retryAt !== undefined) waitMs = Math.max(waitMs, entry.retryAt - now);
    // Still trying with nothing to fall back on: it may fail and start a wait of its own.
    else if (isRefreshing(entry)) waitMs = Math.max(waitMs, UNSETTLED_WAIT_MS);
  }
  return waitMs === error.retryAfterMs
    ? error
    : new TarkovUpstreamError(error.message, error.status, waitMs, error.permanent, error.timedOut);
}

export async function executeTarkovOperation(
  operation: TarkovOperation,
  variables: unknown,
  options: TarkovReadOptions = {}
): Promise<unknown> {
  const allowed = OPERATION_VARIABLES[operation];
  if (!allowed) throw new TarkovRequestError("Unknown query operation.", "INVALID_OPERATION");
  const input = asRecord(variables);
  if (Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new TarkovRequestError("Variables contain unsupported fields.");
  }
  const gameMode = readGameMode(input);
  return runTarkovRead<unknown>(() => {
    switch (operation) {
      case TARKOV_OPERATIONS.itemCatalog:
        return getItemCatalog(gameMode);
      case TARKOV_OPERATIONS.groupItems:
        return getGroupItems(gameMode, readStringList(input.names, "names", MAX_NAMES));
      case TARKOV_OPERATIONS.itemDetail:
        return getItemDetail(gameMode, readItemReference(input));
      case TARKOV_OPERATIONS.gunList:
        return getGunList(gameMode);
      case TARKOV_OPERATIONS.buildItems:
        return getBuildItems(gameMode, readStringList(input.ids, "ids", MAX_IDS));
      case TARKOV_OPERATIONS.pickItems:
        return getPickItems(gameMode, readStringList(input.ids, "ids", MAX_IDS));
      case TARKOV_OPERATIONS.ammoItems:
        return getAmmoItems(gameMode, readStringList(input.ids, "ids", MAX_IDS));
      case TARKOV_OPERATIONS.preset:
        return getPreset(gameMode, readString(input.id, "id", 80));
      case TARKOV_OPERATIONS.mapDetails:
        return getMapDetails(gameMode, readString(input.mapKey, "mapKey", 80));
      case TARKOV_OPERATIONS.marketBoard:
        return getMarketBoard(gameMode);
      case TARKOV_OPERATIONS.questList:
        return getQuestList(gameMode);
      case TARKOV_OPERATIONS.priceFeed:
        return getPriceFeed(gameMode);
    }
  }, options);
}

function waitForCaller<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason ?? new DOMException("The request was aborted.", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function throwIfRequestAborted() {
  operationContext.getStore()?.signal?.throwIfAborted();
}

function memo<T>(key: string, inputs: readonly unknown[], compute: () => T): T {
  const cached = memoCache.get(key);
  if (
    cached &&
    cached.inputs.length === inputs.length &&
    cached.inputs.every((input, index) => input === inputs[index])
  ) {
    return cached.value as T;
  }
  const value = compute();
  memoCache.set(key, { inputs, value });
  return value;
}

/** The player level the mode's flea market opens at, from its data; null when the data has none. */
export async function getFleaUnlockLevel(gameMode: GameMode): Promise<number | null> {
  const level = finiteNumber((await loadItems(gameMode)).fleaMarket?.minPlayerLevel);
  return level !== null && level >= 0 ? level : null;
}

export async function getItemCatalog(gameMode: GameMode): Promise<CatalogEntry[]> {
  return (await itemIndex(gameMode)).catalog;
}

export interface ItemFacet {
  /** tarkov.dev item types, such as "ammo", "keys", or "injectors". */
  types: string[];
  /** Lower-case names and slugs of the item's handbook and item categories and their parents. */
  categories: string[];
  /** Ammo caliber as tarkov.dev names it, such as "Caliber556x45NATO". */
  caliber: string | null;
}

export interface ItemFacets {
  byId: ReadonlyMap<string, ItemFacet>;
  /** Handbook category names: the tree the trader and flea market screens use. */
  categoryNames: string[];
  /** The game's own item category names, such as "Stimulant" or "Keycard". */
  itemCategoryNames: string[];
}

/** Types, categories, and calibers per item id, for filtering item lists. */
export async function getItemFacets(gameMode: GameMode): Promise<ItemFacets> {
  return (await itemIndex(gameMode)).facets;
}

/**
 * The item index (src/app/lib/api/item-index.ts): bundled with the deployment, or derived from a newer
 * items copy in hand, so search and name matching don't load the items file. Without a bundled index
 * (local runs, tests, a failed snapshot), it's derived from the items file loaded as for any read.
 */
async function itemIndex(gameMode: GameMode): Promise<ExpandedItemIndex> {
  const found = await loadItemIndex(gameMode, peekItemCopies(gameMode));
  if (found) return recordDerivedUse(`${gameMode}/item-index`, found.index, found.fetchedAt, found.source);
  const [itemsEnvelope, translationsEnvelope] = await Promise.all([
    loadResource<ItemsData>(gameMode, "items"),
    loadResource<TranslationDictionary>(gameMode, "items_en"),
  ]);
  return deriveItemIndex(gameMode, itemsEnvelope, translationsEnvelope);
}

/**
 * The map lookup (src/app/lib/api/map-lookup.ts): bundled with the deployment, or derived from a newer
 * maps copy in hand, so map names and key locks don't load the maps file. Without a bundled lookup
 * (local runs, tests, a failed snapshot), it's derived from the maps file loaded as for any read.
 */
async function mapLookup(gameMode: GameMode): Promise<MapLookup> {
  const found = await loadMapLookup(gameMode, peekMapCopies(gameMode));
  if (found) return recordDerivedUse(`${gameMode}/map-lookup`, found.lookup, found.fetchedAt, found.source);
  const [mapsEnvelope, translationsEnvelope] = await Promise.all([
    loadResource<MapsData>(gameMode, "maps"),
    loadResource<TranslationDictionary>(gameMode, "maps_en"),
  ]);
  return deriveMapLookup(gameMode, mapsEnvelope, translationsEnvelope);
}

/** The maps and maps_en copies this instance holds, without loading or refreshing anything; null unless it has both. */
function peekMapCopies(gameMode: GameMode): MapCopies | null {
  const maps = resourceCache.get(`${gameMode}/maps`);
  const translations = resourceCache.get(`${gameMode}/maps_en`);
  if (!maps?.value || !translations?.value) return null;
  return {
    maps: { value: maps.value, fetchedAt: maps.fetchedAt, etag: maps.etag },
    translations: { value: translations.value, fetchedAt: translations.fetchedAt, etag: translations.etag },
  };
}

/** The items and items_en copies this instance holds, without loading or refreshing anything; null unless it has both. */
export function peekItemCopies(gameMode: GameMode): ItemCopies | null {
  const items = resourceCache.get(`${gameMode}/items`);
  const translations = resourceCache.get(`${gameMode}/items_en`);
  if (!items?.value || !translations?.value) return null;
  return {
    items: { value: items.value, fetchedAt: items.fetchedAt, etag: items.etag },
    translations: { value: translations.value, fetchedAt: translations.fetchedAt, etag: translations.etag },
  };
}

export async function getGroupItems(gameMode: GameMode, names: string[]): Promise<CachedItem[]> {
  if (names.length === 0) return [];
  const [itemContext, offers, taskContext] = await Promise.all([
    loadItems(gameMode),
    loadOfferContext(gameMode),
    loadTasks(gameMode),
  ]);
  throwIfRequestAborted();
  return names.flatMap((name) => {
    const item = itemContext.byName.get(name);
    if (!item) return [];
    const usedInTasks = (taskContext.byItem.get(item.id ?? "") ?? []).map(({ task }) => ({
      name: translate(task.name, taskContext.translations),
    }));
    return [projectCachedItem(item, name, offers, usedInTasks, itemContext.fleaMarket)];
  });
}

export interface PriceHighlight {
  name: string;
  shortName: string | null;
  normalizedName: string;
  gridImageLink: string | null;
  /** Best sell price: the flea price after its fee, or the best trader's. */
  price: number;
  vendor: string;
  flea: boolean;
  slots: number;
  perSlot: number;
  changeLast48hPercent: number | null;
}

export interface PriceHighlights {
  byPerSlot: PriceHighlight[];
  byPrice: PriceHighlight[];
  keys: PriceHighlight[];
  /** Whether any item has a flea price: none, at a season's start, until tarkov.dev scans the new market. */
  fleaPriced: boolean;
  /**
   * What the mode's flea trades in. In another currency than roubles the rows are trader prices only
   * (bestSell never weighs a flea price in it against traders); null when it can't be told.
   */
  fleaCurrency?: FleaCurrency | null;
}

const HIGHLIGHT_EXCLUDED_TYPES = new Set(["preset", "gun"]);

/** The most valuable loot, for the item prices page: best per slot, best overall, and keys. */
export async function getPriceHighlights(gameMode: GameMode, limit = 30): Promise<PriceHighlights> {
  const [itemContext, offers] = await Promise.all([loadItems(gameMode), loadOfferContext(gameMode)]);
  throwIfRequestAborted();
  const all = memo(`${gameMode}/price-highlights`, [itemContext, offers], () =>
    itemContext.items.flatMap((item): (PriceHighlight & { key: boolean })[] => {
      const types = item.types ?? [];
      if (!item.id || !item.normalizedName || types.some((type) => HIGHLIGHT_EXCLUDED_TYPES.has(type))) return [];
      if (!/^[a-z0-9][a-z0-9-]*$/.test(item.normalizedName)) return [];
      const name = translate(item.name, itemContext.translations);
      if (!name) return [];
      const projected = projectCachedItem(item, name, offers, [], itemContext.fleaMarket);
      const best = bestSell(projected);
      if (!best) return [];
      const slots = projected.width * projected.height;
      return [{
        name,
        shortName: projected.shortName,
        normalizedName: projected.normalizedName,
        gridImageLink: projected.gridImageLink,
        price: best.price,
        vendor: best.vendor,
        flea: best.flea,
        slots,
        perSlot: Math.round(best.price / slots),
        changeLast48hPercent: projected.changeLast48hPercent,
        key: types.includes("keys"),
      }];
    })
  );
  const top = (rows: typeof all, by: (row: PriceHighlight) => number) =>
    rows
      .toSorted((a, b) => by(b) - by(a))
      .slice(0, limit)
      .map(({ key: _key, ...row }) => row);
  return {
    byPerSlot: top(all.filter((row) => !row.key), (row) => row.perSlot),
    byPrice: top(all, (row) => row.price),
    keys: top(all.filter((row) => row.key), (row) => row.price),
    fleaPriced: memo(`${gameMode}/flea-priced`, [itemContext], () =>
      itemContext.items.some((item) => finiteNumber(item.lastLowPrice) !== null || finiteNumber(item.avg24hPrice) !== null)
    ),
    fleaCurrency: itemContext.flea.currency,
  };
}

const MARKET_ROWS = 8;
/** Movers below this flea price are left out: cheap items swing by large percentages on a few listings. */
const MARKET_MIN_PRICE = 10_000;
/** Larger 48-hour swings are nearly always a thinly traded item with one odd listing, so they are left out. */
const MARKET_MAX_MOVE_PERCENT = 60;
/**
 * Movers are limited to loot that trades in volume. Weapon parts, keys and ammo packs have so few
 * listings that their 48-hour change mostly reflects one seller.
 */
const MARKET_MOVER_TYPES = new Set(["barter", "provisions", "meds", "injectors", "container"]);

/** The biggest 48-hour flea movers and the best sell value per slot, across every item. */
export async function getMarketBoard(gameMode: GameMode): Promise<MarketBoard> {
  const [itemContext, offers] = await Promise.all([loadItems(gameMode), loadOfferContext(gameMode)]);
  return memo(`${gameMode}/market-board`, [itemContext, offers], () => {
    const movers: MarketRow[] = [];
    const sellers: MarketRow[] = [];
    for (const item of itemContext.items) {
      if (!item.id || item.types?.includes("preset")) continue;
      const name = itemContext.nameById.get(item.id);
      if (!name) continue;
      const cached = projectCachedItem(item, name, offers, [], itemContext.fleaMarket);
      const best = bestSell(cached);
      if (!best) continue;
      const slots = cached.width * cached.height;
      const row: MarketRow = {
        name,
        shortName: cached.shortName,
        normalizedName: cached.normalizedName || null,
        gridImageLink: cached.gridImageLink,
        price: best.price,
        vendor: best.flea ? "Flea" : best.vendor,
        perSlot: Math.round(best.price / slots),
        changeLast48hPercent: cached.changeLast48hPercent,
      };
      // A weapon's flea price is for its default build, which is larger than the stripped size.
      if (!cached.weapon) sellers.push(row);
      const listing = cached.sellFor.find((offer) => offer.vendor.name === FLEA_MARKET)?.priceRUB;
      const average = finiteNumber(item.avg24hPrice);
      // A lone listing far from the day's average is one seller's asking price, not a market move.
      const traded = listing !== undefined && average !== null && listing >= average * 0.5 && listing <= average * 2;
      const move = Math.abs(row.changeLast48hPercent ?? 0);
      const liquid = item.types?.some((type) => MARKET_MOVER_TYPES.has(type)) ?? false;
      if (liquid && traded && listing >= MARKET_MIN_PRICE && move > 0 && move <= MARKET_MAX_MOVE_PERCENT) {
        movers.push({ ...row, price: listing, vendor: "Flea" });
      }
    }
    const change = (row: MarketRow) => row.changeLast48hPercent ?? 0;
    const currency = itemContext.flea.currency;
    return {
      risers: movers.filter((row) => change(row) > 0).sort((a, b) => change(b) - change(a)).slice(0, MARKET_ROWS),
      fallers: movers.filter((row) => change(row) < 0).sort((a, b) => change(a) - change(b)).slice(0, MARKET_ROWS),
      perSlot: sellers.sort((a, b) => b.perSlot - a.perSlot).slice(0, MARKET_ROWS),
      ...(currency && currency !== "RUB" ? { foreignFlea: currency } : {}),
    };
  });
}

export type ItemReference = { name: string } | { slug: string };

function readItemReference(input: Record<string, unknown>): ItemReference {
  if ((input.name === undefined) === (input.slug === undefined)) {
    throw new TarkovRequestError("Provide exactly one of name or slug.");
  }
  if (input.name !== undefined) return { name: readString(input.name, "name", 500) };
  const slug = readString(input.slug, "slug", 200);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new TarkovRequestError("slug is invalid.");
  return { slug };
}

export async function getItemDetail(
  gameMode: GameMode,
  reference: ItemReference
): Promise<ComposedItem | null> {
  const [itemContext, traderNames, taskContext, relations, hideout, offers, wikiQuests] =
    await Promise.all([
      loadItems(gameMode),
      loadTraderNames(gameMode),
      loadTasks(gameMode),
      loadRelations(gameMode),
      loadHideout(gameMode),
      loadOfferContext(gameMode, true),
      getWikiQuestsByItem(gameMode),
    ]);
  const stations = hideout.stationNames;
  throwIfRequestAborted();

  const item =
    "slug" in reference ? itemContext.bySlug.get(reference.slug) : itemContext.byName.get(reference.name);
  if (!item?.id) return null;
  const requestedName = translate(item.name, itemContext.translations);

  const itemId = item.id;
  const details = memo(
    `${gameMode}/details`,
    [itemContext, traderNames, taskContext, relations, hideout, offers, wikiQuests],
    () => new Map<string, ComposedItem>()
  );
  const cached = details.get(itemId);
  if (cached) return cached;
  const uses = itemUses(itemId, taskContext, traderNames, hideout, wikiQuests);
  const tasks = uses.usedInTasks;
  const bartersUsing = relatedBarters(relations.bartersByItem, itemId)
    .map((barter) =>
      projectBarter(
        barter,
        itemContext.byId,
        itemContext.translations,
        traderNames,
        taskContext.byId,
        taskContext.translations
      )
    )
    .filter((barter) => barter.rewardItems.length > 0);
  const craftsUsing = (relations.craftsByItem.get(itemId) ?? [])
    .map((craft) =>
      projectCraft(
        craft,
        itemContext.byId,
        itemContext.translations,
        stations,
        taskContext.byId,
        taskContext.translations
      )
    )
    .filter((craft) => craft.rewardItems.length > 0);
  const bartersGiving = relatedBarters(relations.bartersByReward, itemId)
    .map((barter) =>
      projectBarter(
        barter,
        itemContext.byId,
        itemContext.translations,
        traderNames,
        taskContext.byId,
        taskContext.translations
      )
    )
    .filter((barter) => barter.requiredItems.length > 0);
  const craftsGiving = (relations.craftsByReward.get(itemId) ?? [])
    .map((craft) =>
      projectCraft(
        craft,
        itemContext.byId,
        itemContext.translations,
        stations,
        taskContext.byId,
        taskContext.translations
      )
    )
    .filter((craft) => craft.requiredItems.length > 0);

  const detail: ComposedItem = {
    ...projectCachedItem(
      item,
      requestedName,
      offers,
      tasks.map(({ name }) => ({ name })),
      itemContext.fleaMarket
    ),
    ...uses,
    bartersUsing,
    bartersFor: barterOffersOf(item, offers),
    craftsUsing,
    bartersGiving,
    craftsGiving,
    info: projectItemInfo(item, itemContext),
  };
  const key = await keyInfo(gameMode, item, itemContext);
  if (key.info) detail.key = key.info;
  // Without the maps or the wiki this time, leave it out of the cache so the next request tries again.
  if (key.complete) details.set(itemId, detail);
  return detail;
}

/** Per-map lock counts by key item id: none when the maps can't be loaded, so item pages still work. */
type KeyLocks = Map<string, CachedKeyInfo["maps"]>;

const NO_KEY_LOCKS: KeyLocks = new Map();

async function loadKeyLocks(gameMode: GameMode): Promise<KeyLocks> {
  const [lookup, itemContext] = await Promise.all([mapLookup(gameMode).catch(() => null), loadItems(gameMode)]);
  if (!lookup) return NO_KEY_LOCKS;
  return memo(`${gameMode}/key-locks`, [lookup, itemContext], () => {
    const byKey: KeyLocks = new Map();
    // mapConfigs order, the maps with a keys page; counted as buildMapGuide counts them there.
    for (const config of mapConfigs) {
      const counts = Object.hasOwn(lookup.locks, config.key) ? lookup.locks[config.key] : [];
      for (const [id, locks] of counts) {
        if (!itemContext.nameById.get(id)) continue;
        byKey.set(id, [...(byKey.get(id) ?? []), { key: config.key, name: config.name, locks }]);
      }
    }
    return byKey;
  });
}

const KEY_CATEGORIES = new Set(["Key", "Keycard", "Mechanical Key"]);

/**
 * For keys and keycards, the maps whose locks they open and, from the wiki page, what they open. Only keys
 * wait for the maps. `complete` is false when the maps or the wiki couldn't be read.
 */
async function keyInfo(
  gameMode: GameMode,
  item: RawItem,
  context: ItemsContext
): Promise<{ info?: CachedKeyInfo; complete: boolean }> {
  const isKey = (item.categories ?? []).some((id) => KEY_CATEGORIES.has(context.categoryNames.get(id) ?? ""));
  if (!item.id || !isKey) return { complete: true };
  const id = item.id;
  const [keyLocks, opens] = await Promise.all([
    loadKeyLocks(gameMode),
    findItemWikiPage(id).then(
      (page) => infoboxFact(page?.infobox.usage),
      (error: unknown) => {
        console.warn("Key wiki page could not be read:", error instanceof Error ? error.message : error);
        return undefined;
      }
    ),
  ]);
  const maps = keyLocks.get(id) ?? [];
  const complete = keyLocks !== NO_KEY_LOCKS && opens !== undefined;
  return { info: maps.length > 0 || opens ? { maps, opens: opens ?? null } : undefined, complete };
}

function projectItemInfo(item: RawItem, context: ItemsContext): CachedItemInfo {
  const description = translateNullable(item.description, context.translations);
  return {
    description: description && description !== item.description ? description.slice(0, 4_000) : null,
    weight: finiteNumber(item.weight),
    basePrice: finiteNumber(item.basePrice),
    avg24hPrice: finiteNumber(item.avg24hPrice),
    low24hPrice: finiteNumber(item.low24hPrice),
    high24hPrice: finiteNumber(item.high24hPrice),
    lastLowPrice: finiteNumber(item.lastLowPrice),
    lastOfferCount: finiteNumber(item.lastOfferCount),
    stackMaxSize: positiveFiniteNumber(item.stackMaxSize),
    // Most specific first, without the catch-all root.
    categories: (item.categories ?? [])
      .flatMap((id) => {
        const name = context.categoryNames.get(id);
        return name && name !== "Item" && name !== "Compound item" ? [name] : [];
      })
      .slice(0, 4),
  };
}

function itemUses(
  itemId: string,
  taskContext: TasksContext,
  traderNames: Map<string, string>,
  hideout: HideoutContext,
  wikiQuests: WikiQuestsByItem
): ItemUses {
  const fromWiki = wikiQuests.get(itemId);
  return {
    usedInTasks: (taskContext.byItem.get(itemId) ?? []).map(({ task, objectives }) =>
      projectTask(task, objectives, taskContext.translations, traderNames)
    ),
    hideoutRequirements: hideout.requirementsByItem.get(itemId) ?? [],
    hideoutSlots: hideout.slotsByItem.get(itemId) ?? [],
    ...(fromWiki ? { wikiQuests: fromWiki } : {}),
  };
}

/** Tasks and hideout uses for items by exact name, keyed by name; for pricing lists of loot. */
export async function getItemUses(gameMode: GameMode, names: string[]): Promise<Map<string, ItemUses>> {
  const result = new Map<string, ItemUses>();
  if (names.length === 0) return result;
  const [itemContext, traderNames, taskContext, hideout, wikiQuests] = await Promise.all([
    loadItems(gameMode),
    loadTraderNames(gameMode),
    loadTasks(gameMode),
    loadHideout(gameMode),
    getWikiQuestsByItem(gameMode),
  ]);
  throwIfRequestAborted();
  for (const name of names) {
    const id = itemContext.byName.get(name)?.id;
    if (id) result.set(name, itemUses(id, taskContext, traderNames, hideout, wikiQuests));
  }
  return result;
}

export async function getGunList(gameMode: GameMode): Promise<GunListItem[]> {
  const context = await loadItems(gameMode);
  return memo(`${gameMode}/gun-list`, [context], () =>
    context.items
      .filter((item) => item.types?.includes("gun"))
      .map((item) => ({
        id: item.id ?? "",
        name: translate(item.name, context.translations),
        shortName:
          translate(item.shortName, context.translations) || translate(item.name, context.translations),
        gridImageLink: safeAssetUrl(item.gridImageLink),
        defaultPresetId: item.properties?.defaultPreset ?? null,
      }))
      .filter((item) => Boolean(item.id))
  );
}

async function getBuildItems(gameMode: GameMode, ids: string[]): Promise<BuildItemData[]> {
  if (ids.length === 0) return [];
  const context = await loadOfferContext(gameMode);
  throwIfRequestAborted();
  return ids.flatMap((id) => {
    const item = context.itemById.get(id);
    return item ? [projectBuildItem(item, context)] : [];
  });
}

// Include every weapon and compatible part in one lookup.
export async function getGunPartLookup(gameMode: GameMode): Promise<ReadonlyMap<string, BuildItemData>> {
  const [context, offers] = await Promise.all([loadItems(gameMode), loadOfferContext(gameMode, true)]);
  return memo(`${gameMode}/gun-part-lookup`, [context, offers], () => {
    const ids = new Set<string>();
    for (const item of context.items) {
      if (!item.id) continue;
      if (item.types?.includes("gun")) ids.add(item.id);
      for (const slot of item.properties?.slots ?? []) {
        for (const allowed of slot.filters?.allowedItems ?? []) ids.add(allowed);
      }
    }
    const lookup = new Map<string, BuildItemData>();
    for (const id of ids) {
      const item = context.byId.get(id);
      if (item) lookup.set(id, projectBuildItem(item, offers));
    }
    return lookup;
  });
}

async function getPickItems(gameMode: GameMode, ids: string[]): Promise<PickItemData[]> {
  if (ids.length === 0) return [];
  const context = await loadOfferContext(gameMode);
  throwIfRequestAborted();
  return ids.flatMap((id) => {
    const item = context.itemById.get(id);
    return item ? [projectPickItem(item, context)] : [];
  });
}

export async function getAmmoItems(
  gameMode: GameMode,
  ids: string[],
  options: { barters?: boolean } = {}
): Promise<AmmoItemData[]> {
  if (ids.length === 0) return [];
  const context = await loadOfferContext(gameMode, options.barters === true);
  throwIfRequestAborted();
  return ids.flatMap((id) => {
    const item = context.itemById.get(id);
    return item?.properties?.propertiesType === "ItemPropertiesAmmo" ? [projectAmmoItem(item, context)] : [];
  });
}

/** Every round of ammunition, for the ammo chart. */
export async function getAllAmmo(gameMode: GameMode): Promise<AmmoItemData[]> {
  const context = await loadOfferContext(gameMode);
  throwIfRequestAborted();
  return memo(`${gameMode}/all-ammo`, [context], () =>
    Array.from(context.itemById.values()).flatMap((item) =>
      item.properties?.propertiesType === "ItemPropertiesAmmo" && item.properties.caliber && item.normalizedName
        ? [projectAmmoItem(item, context)]
        : []
    )
  );
}

export async function getPreset(gameMode: GameMode, id: string): Promise<PresetContents | null> {
  const { byId } = await loadItems(gameMode);
  throwIfRequestAborted();
  const item = byId.get(id);
  if (!item) return null;
  return {
    baseItemId: item.properties?.baseItem ?? null,
    itemIds: (item.containsItems ?? []).flatMap((entry) =>
      typeof entry.item === "string"
        ? Array.from({ length: Math.min(8, Math.max(1, Math.floor(finiteNumber(entry.count) ?? 1))) }, () => entry.item as string)
        : []
    ),
  };
}

export async function getMapDetails(gameMode: GameMode, mapKey: string): Promise<MapDetails | null> {
  const [mapsEnvelope, translationsEnvelope, { nameById, byId }] =
    await Promise.all([
      loadResource<MapsData>(gameMode, "maps"),
      loadResource<TranslationDictionary>(gameMode, "maps_en"),
      loadItems(gameMode),
    ]);
  throwIfRequestAborted();
  const raw = Object.values(mapsEnvelope.data.maps ?? {}).find(
    (map) => map.normalizedName === mapKey
  );
  if (!raw) return null;
  const translations = translationsEnvelope.data;
  const allMaps = mapsEnvelope.data.maps ?? {};
  const details = projectMap(
    mapKey,
    raw,
    translations,
    mapsEnvelope.data.lootContainers ?? {},
    mapsEnvelope.data.stationaryWeapons ?? {},
    nameById,
    byId,
    mapsEnvelope.data.mobs ?? {},
    (id) => {
      const name = Object.hasOwn(allMaps, id) ? allMaps[id].name : undefined;
      return name && Object.hasOwn(translations, name) ? translations[name] : undefined;
    }
  );
  // Left out here, so the map, its guide, the raid planner and the tools all leave them out.
  const disabled = details.extracts.filter((extract) => isDisabledExtract(gameMode, extract.name));
  if (disabled.length === 0) return details;
  return {
    ...details,
    extracts: details.extracts.filter((extract) => !disabled.includes(extract)),
    disabledExtracts: disabled.map(({ name, faction, position }) => ({ name, faction, position })),
  };
}

/** The current season and its modifiers, or null while tarkov.dev's season file has no modifiers. */
export async function getSeason(): Promise<Season | null> {
  const [seasonEnvelope, translationsEnvelope] = await Promise.all([
    loadResource<RawSeason>(SEASON_MODE, "season"),
    loadResource<TranslationDictionary>(SEASON_MODE, "season_en"),
  ]);
  return memo(`${SEASON_MODE}/season-projection`, [seasonEnvelope, translationsEnvelope], () =>
    projectSeason(seasonEnvelope.data, translationsEnvelope.data, safeAssetUrl)
  );
}

async function loadItems(gameMode: GameMode): Promise<ItemsContext> {
  const [itemsEnvelope, translationsEnvelope] = await Promise.all([
    loadPricedItems(gameMode),
    loadResource<TranslationDictionary>(gameMode, "items_en"),
  ]);
  return memo(`${gameMode}/items-context`, [itemsEnvelope, translationsEnvelope], () => {
    const items = Object.values(itemsEnvelope.data.items ?? {});
    const translations = translationsEnvelope.data;
    const byId = new Map<string, RawItem>();
    const byName = new Map<string, RawItem>();
    const bySlug = new Map<string, RawItem>();
    const nameById = new Map<string, string>();
    for (const item of items) {
      const name = translate(item.name, translations);
      byName.set(name, item);
      if (item.normalizedName) bySlug.set(item.normalizedName, item);
      if (item.id) {
        byId.set(item.id, item);
        nameById.set(item.id, name);
      }
    }
    const categoryNames = new Map<string, string>();
    for (const [id, category] of Object.entries(itemsEnvelope.data.itemCategories ?? {})) {
      const categoryName = translate(category.name, translations);
      if (categoryName) categoryNames.set(id, categoryName);
    }
    return {
      items,
      byId,
      byName,
      bySlug,
      nameById,
      translations,
      fleaMarket: itemsEnvelope.data.fleaMarket,
      flea: fleaTermsOf(itemsEnvelope.data.fleaMarket?.allowedCurrencies, (id) => byId.get(id)),
      categoryNames,
    };
  });
}

/**
 * The items data with the newest prices this instance can get. With the price feed on, the static
 * data (names, stats, slots) comes from the items copy in hand, the deployment's snapshot or a newer
 * one, without refreshing it, and the prices from the feed; the read's data age is the prices'. While
 * the feed is failing, or without it, this is the items file loaded like any other dataset, with the
 * feed's prices laid over it if they are newer.
 */
async function loadPricedItems(gameMode: GameMode): Promise<UpstreamEnvelope<ItemsData>> {
  const context = operationContext.getStore();
  const minVersion = context?.minPricesVersion?.gameMode === gameMode ? context.minPricesVersion.version : undefined;
  const read = await readPriceFeed(gameMode, context?.staleWaitMs ?? Number.POSITIVE_INFINITY, minVersion);
  if (!read) return loadResource<ItemsData>(gameMode, "items");
  const key = `${gameMode}/items`;
  const entry = await peekResource(gameMode, "items");
  const feed = read.feed;
  const maxStaleMs = context?.maxStaleMs ?? RESOURCE_MAX_STALE_MS;
  if (read.failing && feed && entry.value && Date.now() - entry.fetchedAt >= maxStaleMs && Date.now() - feed.fetchedAt < maxStaleMs) {
    // While the feed worked the static copy wasn't refreshed, so it can be older than this read accepts
    // though the feed's last prices aren't. Use those, marked stale, rather than wait on (or fail for
    // want of) a full download; the items file is fetched in the background meanwhile.
    void refreshResource(gameMode, "items", entry).catch(() => undefined);
    recordUse(key, entry, { value: entry.value, fetchedAt: entry.fetchedAt, source: entry.source ?? "tarkov.dev", stale: false, staticOnly: true });
    recordPriceFeedUse(gameMode, feed, true);
    return withFeedPrices(gameMode, entry.value as UpstreamEnvelope<ItemsData>, feed);
  }
  if (read.failing || !entry.value) {
    const envelope = await loadResource<ItemsData>(gameMode, "items");
    const used = context?.used.get(key);
    if (!feed || feed.fetchedAt <= (used?.fetchedAt ?? entry.fetchedAt)) return envelope;
    if (used) used.staticOnly = true;
    recordPriceFeedUse(gameMode, feed, read.stale);
    return withFeedPrices(gameMode, envelope, feed);
  }
  const copy = { value: entry.value, fetchedAt: entry.fetchedAt, source: entry.source ?? "tarkov.dev" };
  if (!feed || entry.fetchedAt >= feed.fetchedAt) {
    // The copy in hand is as new as the feed (just reloaded for a patch, say), or the feed hasn't
    // arrived yet: its own prices are the newest there are.
    const stale = !feed && Date.now() - entry.fetchedAt >= RESOURCE_POLICIES.items.freshMs;
    return recordUse(key, entry, { ...copy, stale }) as UpstreamEnvelope<ItemsData>;
  }
  recordUse(key, entry, { ...copy, stale: false, staticOnly: true });
  recordPriceFeedUse(gameMode, feed, read.stale);
  loadItemsForPatch(gameMode, entry, feed);
  return withFeedPrices(gameMode, entry.value as UpstreamEnvelope<ItemsData>, feed);
}

/** The items copy's static data alone, from the copy in hand when the price feed is on, without refreshing it. */
async function loadStaticItems(gameMode: GameMode): Promise<UpstreamEnvelope<ItemsData>> {
  if (!priceFeedOrigin()) return loadResource<ItemsData>(gameMode, "items");
  const entry = await peekResource(gameMode, "items");
  if (!entry.value) return loadResource<ItemsData>(gameMode, "items");
  const copy = { value: entry.value, fetchedAt: entry.fetchedAt, source: entry.source ?? "tarkov.dev", stale: false };
  return recordUse(`${gameMode}/items`, entry, { ...copy, staticOnly: true }) as UpstreamEnvelope<ItemsData>;
}

function recordPriceFeedUse(gameMode: GameMode, feed: PriceFeed, stale: boolean) {
  recordUse(`${gameMode}${PRICES_SUFFIX}`, FEED_ENTRY, {
    value: feed as unknown as UpstreamEnvelope<unknown>,
    fetchedAt: feed.fetchedAt,
    source: feed.source,
    stale: stale || feed.stale,
  });
}

/**
 * The items copy with the feed's prices in place of its own; items the feed doesn't list have none.
 * The currencies the flea trades in come with the prices, so an older static copy (from before a
 * season changed them) never labels them.
 */
function withFeedPrices(gameMode: GameMode, envelope: UpstreamEnvelope<ItemsData>, feed: PriceFeed): UpstreamEnvelope<ItemsData> {
  return memo(`${gameMode}/priced-items`, [envelope, feed], () => {
    const items: Dictionary<RawItem> = {};
    for (const [key, item] of Object.entries(envelope.data.items ?? {})) {
      items[key] = { ...item, ...((item.id && feed.prices.get(item.id)) || NO_PRICES) };
    }
    const fleaMarket = { ...envelope.data.fleaMarket, allowedCurrencies: feed.fleaCurrencies };
    return { data: { ...envelope.data, items, fleaMarket } };
  });
}

const checkedForPatch = new WeakSet<PriceFeed>();

/**
 * The feed lists every item tarkov.dev has. Items the copy in hand lacks mean a game patch, so the
 * items file is loaded once, in the background, to bring the static data (and the item index) up to date.
 */
function loadItemsForPatch(gameMode: GameMode, entry: ResourceCacheEntry, feed: PriceFeed) {
  if (checkedForPatch.has(feed)) return;
  checkedForPatch.add(feed);
  const items = (entry.value as UpstreamEnvelope<ItemsData>).data.items ?? {};
  for (const id of feed.prices.keys()) {
    if (Object.hasOwn(items, id)) continue;
    console.info(`The ${gameMode} price feed lists items this copy lacks; loading the items file.`);
    void refreshResource(gameMode, "items", entry).catch(() => undefined);
    return;
  }
}

async function loadTasks(gameMode: GameMode): Promise<TasksContext> {
  const [tasksEnvelope, translationsEnvelope] = await Promise.all([
    loadResource<TasksData>(gameMode, "tasks"),
    loadResource<TranslationDictionary>(gameMode, "tasks_en"),
  ]);
  return memo(`${gameMode}/tasks-context`, [tasksEnvelope, translationsEnvelope], () => {
    const tasks = Object.values(tasksEnvelope.data.tasks ?? {});
    return {
      tasks,
      byId: new Map(tasks.flatMap((task) => (task.id ? ([[task.id, task]] as const) : []))),
      byItem: indexTasksByItem(tasks),
      questItems: tasksEnvelope.data.questItems ?? {},
      prestigeLevels: new Map(
        (tasksEnvelope.data.prestige ?? []).flatMap((entry) => {
          const level = finiteNumber(entry.prestigeLevel);
          return entry.id && level !== null ? [[entry.id, level] as const] : [];
        })
      ),
      translations: translationsEnvelope.data,
    };
  });
}

async function loadNames(gameMode: GameMode, resource: "traders" | "hideout") {
  const [entitiesEnvelope, translationsEnvelope] = await Promise.all([
    loadResource<Dictionary<RawNamedEntity>>(gameMode, resource),
    loadResource<TranslationDictionary>(gameMode, `${resource}_en`),
  ]);
  return memo(`${gameMode}/${resource}-names`, [entitiesEnvelope, translationsEnvelope], () =>
    new Map(
      Object.entries(entitiesEnvelope.data).map(([id, entity]) => [
        id,
        translate(entity.name, translationsEnvelope.data) || entity.normalizedName || id,
      ])
    )
  );
}

function loadTraderNames(gameMode: GameMode) {
  return loadNames(gameMode, "traders");
}

async function loadOfferContext(gameMode: GameMode, withBarters = false): Promise<OfferContext> {
  const [items, traderNames, tasks, relations] = await Promise.all([
    loadItems(gameMode),
    loadTraderNames(gameMode),
    loadTasks(gameMode),
    withBarters ? loadRelations(gameMode) : null,
  ]);
  return memo(`${gameMode}/offer-context/${withBarters}`, [items, traderNames, tasks, relations], () => {
    const unlocks = new Map<string, TaskUnlock>();
    return {
      traderNames,
      itemById: items.byId,
      translations: items.translations,
      flea: items.flea,
      taskUnlock: (id) => {
        if (!id) return null;
        let unlock = unlocks.get(id);
        if (!unlock) {
          unlock = projectOfferUnlock(id, tasks, traderNames);
          unlocks.set(id, unlock);
        }
        return unlock;
      },
      ...(relations ? { bartersByReward: relations.bartersByReward } : {}),
    };
  });
}

// Unknown tasks keep their id as their name.
function projectOfferUnlock(id: string, tasks: TasksContext, traderNames: Map<string, string>): TaskUnlock {
  const task = tasks.byId.get(id);
  return {
    id,
    name: (task && translate(task.name, tasks.translations)) || id,
    trader: (task?.trader && (traderNames.get(task.trader) ?? task.trader)) || null,
    minPlayerLevel: finiteNumber(task?.minPlayerLevel),
  };
}

export async function getTaskIndex(gameMode: GameMode): Promise<TaskIndex> {
  const [tasks, traderNames] = await Promise.all([loadTasks(gameMode), loadTraderNames(gameMode)]);
  return memo(`${gameMode}/task-index`, [tasks, traderNames], () => {
    const index = new Map<string, TaskNode>();
    for (const task of tasks.tasks) {
      if (!task.id) continue;
      const name = translate(task.name, tasks.translations) || task.id;
      index.set(task.id, {
        id: task.id,
        name,
        normalizedName: task.normalizedName ?? null,
        trader: (task.trader && (traderNames.get(task.trader) ?? task.trader)) || null,
        minPlayerLevel: finiteNumber(task.minPlayerLevel) ?? 0,
        faction: task.factionName && task.factionName !== "Any" ? task.factionName : null,
        requires: (task.taskRequirements ?? []).flatMap((requirement) =>
          requirement.task ? [{ id: requirement.task, status: requirement.status ?? [] }] : []
        ),
        traderLevels: (task.traderRequirements ?? []).flatMap((requirement) => {
          const level = finiteNumber(requirement.value);
          return requirement.trader && requirement.requirementType === "level" && level !== null
            ? [{ trader: traderNames.get(requirement.trader) ?? requirement.trader, level }]
            : [];
        }),
      });
    }
    return index;
  });
}

export interface WeaponBuildRequirement {
  name: string;
  compareMethod: ">=" | "<=" | "=";
  value: number;
}

export interface WeaponBuildObjective {
  weaponId: string;
  /** Parts the build must contain, by id. */
  containsAll: string[];
  /** Item categories the build must contain a part of, by tarkov.dev category id. */
  containsCategory: string[];
  /** Only the requirements that constrain: tarkov.dev lists unused ones as ">= 0". */
  requirements: WeaponBuildRequirement[];
}

export interface WeaponBuildTask {
  id: string;
  name: string;
  normalizedName: string;
  trader: string | null;
  minPlayerLevel: number;
  faction: string | null;
  wikiLink: string | null;
  objectives: WeaponBuildObjective[];
}

function stringIds(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((entry) => {
        const id = typeof entry === "string" ? entry : isRecord(entry) && typeof entry.id === "string" ? entry.id : null;
        return id ? [id] : [];
      })
    : [];
}

function buildRequirements(value: unknown): WeaponBuildRequirement[] {
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([name, rule]): WeaponBuildRequirement[] => {
    if (!isRecord(rule)) return [];
    const compareMethod = rule.compareMethod;
    const amount = finiteNumber(rule.value as number | null | undefined);
    if (amount === null || (compareMethod !== ">=" && compareMethod !== "<=" && compareMethod !== "=")) return [];
    if (compareMethod === ">=" && amount <= 0) return [];
    return [{ name, compareMethod, value: amount }];
  });
}

/** Tasks that ask for a weapon built to a spec: the Gunsmith chain and a few others. */
export async function getWeaponBuildTasks(gameMode: GameMode): Promise<WeaponBuildTask[]> {
  const [tasks, traderNames] = await Promise.all([loadTasks(gameMode), loadTraderNames(gameMode)]);
  return memo(`${gameMode}/weapon-build-tasks`, [tasks, traderNames], () =>
    tasks.tasks.flatMap((task): WeaponBuildTask[] => {
      if (!task.id || !task.normalizedName) return [];
      const objectives = (task.objectives ?? []).flatMap((objective): WeaponBuildObjective[] =>
        objective.type === "buildWeapon" && objective.item && !objective.optional
          ? [
              {
                weaponId: objective.item,
                containsAll: stringIds(objective.containsAll),
                containsCategory: stringIds(objective.containsCategory),
                requirements: buildRequirements(objective.buildAttributes),
              },
            ]
          : []
      );
      if (objectives.length === 0) return [];
      return [
        {
          id: task.id,
          name: translate(task.name, tasks.translations) || task.normalizedName,
          normalizedName: task.normalizedName,
          trader: (task.trader && (traderNames.get(task.trader) ?? task.trader)) || null,
          minPlayerLevel: finiteNumber(task.minPlayerLevel) ?? 0,
          faction: task.factionName && task.factionName !== "Any" ? task.factionName : null,
          wikiLink: safeHttpsUrl(task.wikiLink),
          objectives,
        },
      ];
    })
  );
}

/** Alternatives beyond this many ("sell any items") are described rather than listed. */
const MAX_LISTED_ALTERNATIVES = 100;
const REQUIREMENT_STATUSES = new Set<string>(["complete", "active", "failed"]);

function requirementStatuses(status: string[] | null | undefined): RequirementStatus[] {
  return (status ?? []).filter((entry): entry is RequirementStatus => REQUIREMENT_STATUSES.has(entry));
}

function questFaction(task: RawTask): Faction | null {
  return isFaction(task.factionName) ? task.factionName : null;
}

/** Items an objective takes or uses up; null for objectives that need no item from the player. */
function objectiveNeedItems(objective: RawTaskObjective): string[] | null {
  switch (objective.type) {
    case "giveItem":
    case "plantItem":
    case "sellItem":
    case "findItem":
      return objective.items ?? [];
    case "mark":
      return objective.markerItem ? [objective.markerItem] : [];
    case "useItem":
      return objective.useAny ?? [];
    default:
      return null;
  }
}

/**
 * Each objective that takes items is one need. A find objective for the same items joins it, so
 * finding and handing over counts once; a find objective nothing hands over is a need of its own.
 */
function questNeeds(task: RawTask, translations: TranslationDictionary, itemById: Map<string, RawItem>): QuestItemNeed[] {
  const needs: (QuestItemNeed & { key: string })[] = [];
  const finds: { id: string; items: string[]; key: string; count: number; foundInRaid: boolean; label: string }[] = [];
  for (const objective of task.objectives ?? []) {
    const items = objectiveNeedItems(objective);
    const count = finiteNumber(objective.count) ?? 1;
    if (!items || objective.optional || !objective.id || count <= 0) continue;
    const known = Array.from(new Set(items.filter((id) => itemById.has(id))));
    if (known.length === 0) continue;
    const entry = {
      id: objective.id,
      items: known,
      key: known.toSorted().join(","),
      count,
      foundInRaid: objective.foundInRaid === true,
      label: translate(objective.description, translations),
    };
    if (objective.type === "findItem") finds.push(entry);
    else needs.push(questNeed(entry));
  }
  for (const find of finds) {
    const handOver = needs.find((need) => need.key === find.key);
    if (handOver) {
      handOver.objectives.push(find.id);
      handOver.foundInRaid ||= find.foundInRaid;
    } else {
      needs.push(questNeed(find));
    }
  }
  return needs.map(({ key: _key, ...need }) => need);
}

function questNeed(entry: { id: string; items: string[]; key: string; count: number; foundInRaid: boolean; label: string }) {
  const several = entry.items.length > 1;
  return {
    key: entry.key,
    objectives: [entry.id],
    items: entry.items.length > MAX_LISTED_ALTERNATIVES ? [] : entry.items,
    count: entry.count,
    foundInRaid: entry.foundInRaid,
    ...(several ? { label: entry.label, alternatives: entry.items.length } : {}),
  };
}

/**
 * Quest slugs are tarkov.dev's normalizedName. When tasks share one (faction variants), a task
 * for every faction keeps it and USEC or BEAR tasks get "-usec" or "-bear"; anything still
 * shared gets the task id. Tasks without a valid slug get none.
 */
function questSlugs(tasks: RawTask[]): Map<string, string> {
  const groups = new Map<string, RawTask[]>();
  for (const task of tasks) {
    if (!task.id || !task.normalizedName || !isItemSlug(task.normalizedName)) continue;
    groups.set(task.normalizedName, [...(groups.get(task.normalizedName) ?? []), task]);
  }
  const slugs = new Map<string, string>();
  const used = new Set<string>();
  for (const [slug, group] of groups) {
    if (group.length === 1) {
      slugs.set(group[0].id!, slug);
      used.add(slug);
    }
  }
  for (const [slug, group] of groups) {
    if (group.length === 1) continue;
    const candidates = group.toSorted((a, b) => a.id!.localeCompare(b.id!)).map((task) => {
      const faction = questFaction(task);
      return { task, slug: faction ? `${slug}-${faction.toLowerCase()}` : slug };
    });
    for (const candidate of candidates) {
      const shared = used.has(candidate.slug) || candidates.filter((other) => other.slug === candidate.slug).length > 1;
      const final = shared ? `${slug}-${candidate.task.id!.toLowerCase()}` : candidate.slug;
      if (!isItemSlug(final) || used.has(final)) continue;
      slugs.set(candidate.task.id!, final);
      used.add(final);
    }
  }
  return slugs;
}

async function loadMapNames(gameMode: GameMode): Promise<Map<string, QuestMap>> {
  const lookup = await mapLookup(gameMode);
  return memo(`${gameMode}/map-names`, [lookup], () =>
    new Map(
      lookup.maps.flatMap(([id, key, name]): [string, QuestMap][] =>
        isItemSlug(key) ? [[id, { key, name, page: mapPageKey(key) }]] : []
      )
    )
  );
}

function questItem(item: RawItem, translations: TranslationDictionary): QuestItem {
  return {
    name: translate(item.name, translations),
    shortName: translateNullable(item.shortName, translations),
    slug: item.normalizedName && isItemSlug(item.normalizedName) ? item.normalizedName : null,
    image: safeAssetUrl(item.gridImageLink),
  };
}

function projectQuestSummary(
  task: RawTask & { id: string },
  slug: string | null,
  tasks: TasksContext,
  traderNames: Map<string, string>,
  items: ItemsContext,
  mapNames: Map<string, QuestMap>
): QuestSummary {
  const objectives = (task.objectives ?? []).filter((objective) => objective.id);
  const mapKeys = [task.map, ...objectives.flatMap((objective) => objective.maps ?? [])].flatMap((id) => {
    const map = id ? mapNames.get(id) : undefined;
    return map ? [map.key] : [];
  });
  return {
    id: task.id,
    name: translate(task.name, tasks.translations) || task.id,
    slug,
    trader: (task.trader && (traderNames.get(task.trader) ?? task.trader)) || null,
    minPlayerLevel: finiteNumber(task.minPlayerLevel) ?? 0,
    faction: questFaction(task),
    kappaRequired: task.kappaRequired === true,
    lightkeeperRequired: task.lightkeeperRequired === true,
    maps: Array.from(new Set(mapKeys)),
    requires: taskRequirements(task.taskRequirements),
    traderLevels: (task.traderRequirements ?? []).flatMap((requirement) => {
      const level = finiteNumber(requirement.value);
      return requirement.trader && requirement.requirementType === "level" && level !== null
        ? [{ trader: traderNames.get(requirement.trader) ?? requirement.trader, level }]
        : [];
    }),
    failedBy: taskRequirements(
      (task.failConditions ?? []).flatMap((condition) =>
        condition.type === "taskStatus" ? [{ task: condition.task, status: condition.status }] : []
      )
    ),
    prestige: task.requiredPrestige ? (tasks.prestigeLevels.get(task.requiredPrestige) ?? null) : null,
    experience: finiteNumber(task.experience) ?? 0,
    needs: questNeeds(task, tasks.translations, items.byId),
    keys: (task.neededKeys ?? []).flatMap((entry): QuestKeys[] => {
      const keys = Array.from(new Set((entry.keys ?? []).filter((id) => items.byId.has(id))));
      return keys.length ? [{ map: (entry.map && mapNames.get(entry.map)?.key) || null, keys }] : [];
    }),
    objectives: objectives.flatMap((objective) => (objective.optional ? [] : [objective.id!])),
    optionalObjectives: objectives.flatMap((objective) => (objective.optional ? [objective.id!] : [])),
    image: safeAssetUrl(task.taskImageLink),
  };
}

function taskRequirements(requirements: RawTask["taskRequirements"]): QuestRequirement[] {
  return (requirements ?? []).flatMap((requirement) => {
    const status = requirementStatuses(requirement.status);
    return requirement.task && status.length ? [{ id: requirement.task, status }] : [];
  });
}

/** tarkov.dev's task for a quest taken from the wiki, once it has one. */
function publishedTask(quest: WikiQuest, tasks: TasksContext, traderNames: Map<string, string>) {
  return tasks.tasks.find((task) => {
    const trader = (task.trader && traderNames.get(task.trader)) || null;
    return task.id && isSameQuest(quest, { name: translate(task.name, tasks.translations), trader, wikiLink: task.wikiLink });
  });
}

/** The mode's quests that only the wiki has so far: one tarkov.dev has there gives way. */
function unpublishedWikiQuests(gameMode: GameMode, fromWiki: WikiQuest[], tasks: TasksContext, traderNames: Map<string, string>) {
  return fromWiki.filter((quest) => quest.modes.includes(gameMode) && !publishedTask(quest, tasks, traderNames));
}

type WikiQuestsByItem = ReadonlyMap<string, ItemWikiQuest[]>;

/** The mode's quests that only the wiki has so far, by the id of each item they name (see `itemsNamedBy`). */
export async function getWikiQuestsByItem(gameMode: GameMode): Promise<WikiQuestsByItem> {
  const [items, tasks, traderNames, fromWiki] = await Promise.all([loadItems(gameMode), loadTasks(gameMode), loadTraderNames(gameMode), readWikiQuests()]);
  return memo(`${gameMode}/wiki-quests-by-item`, [items, tasks, traderNames, fromWiki], () => {
    const named = Array.from(items.nameById, ([id, name]) => ({ id, name }));
    const byItem = new Map<string, ItemWikiQuest[]>();
    for (const quest of unpublishedWikiQuests(gameMode, fromWiki, tasks, traderNames)) {
      const { name, slug, trader } = quest;
      for (const { id } of itemsNamedBy(quest, named)) byItem.set(id, [...(byItem.get(id) ?? []), { name, slug, trader }]);
    }
    return byItem;
  });
}

/** tarkov.dev's version of a quest taken from the wiki, which wins over the wiki's; null while it has none. */
export async function getPublishedQuest(gameMode: GameMode, quest: WikiQuest): Promise<QuestSummary | null> {
  const [tasks, traderNames, list] = await Promise.all([loadTasks(gameMode), loadTraderNames(gameMode), getQuestList(gameMode)]);
  const task = publishedTask(quest, tasks, traderNames);
  return list.quests.find((entry) => entry.id === task?.id) ?? null;
}

/** Every task in the game mode, with the items, maps and traders it mentions. */
export async function getQuestList(gameMode: GameMode): Promise<QuestList> {
  const [tasks, traderNames, items, mapNames, fromWiki] = await Promise.all([
    loadTasks(gameMode),
    loadTraderNames(gameMode),
    loadItems(gameMode),
    loadMapNames(gameMode),
    readWikiQuests(),
  ]);
  return memo(`${gameMode}/quest-list`, [tasks, traderNames, items, mapNames, fromWiki], () => {
    const slugs = questSlugs(tasks.tasks);
    const summaries = tasks.tasks.flatMap((task) =>
      task.id ? [projectQuestSummary(task as RawTask & { id: string }, slugs.get(task.id) ?? null, tasks, traderNames, items, mapNames)] : []
    );
    const givers = new Set(summaries.map((quest) => quest.trader));
    const traders = orderTraders(Array.from(new Set(traderNames.values())).filter((name) => givers.has(name)));
    const quests = orderQuests(summaries, traders);
    const itemIds = new Set(
      quests.flatMap((quest) => [...quest.needs.flatMap((need) => need.items), ...quest.keys.flatMap((entry) => entry.keys)])
    );
    const mapKeys = new Set(quests.flatMap((quest) => [...quest.maps, ...quest.keys.flatMap((entry) => (entry.map ? [entry.map] : []))]));
    const wikiQuests = unpublishedWikiQuests(gameMode, fromWiki, tasks, traderNames)
      .map(
        ({ name, slug, wikiLink, trader, maps, after, modes, event, communityGoal, formerly }): WikiQuestSummary => ({
          name, slug, wikiLink, trader, maps, after, modes, event, ...(communityGoal ? { communityGoal } : {}), ...(formerly ? { formerly } : {}),
        })
      );
    return {
      quests,
      ...(wikiQuests.length > 0 ? { wikiQuests } : {}),
      items: Object.fromEntries(Array.from(itemIds, (id) => [id, questItem(items.byId.get(id)!, items.translations)])),
      maps: Object.fromEntries(Array.from(mapNames.values()).filter((map) => mapKeys.has(map.key)).map((map) => [map.key, map])),
      traders,
    };
  });
}

/** Slugs of every quest with a page in the game mode. */
export async function listQuestSlugs(gameMode: GameMode): Promise<string[]> {
  const list = await getQuestList(gameMode);
  return list.quests.flatMap((quest) => (quest.slug ? [quest.slug] : []));
}

/** Items an objective names, beyond those it takes: the weapon to build. */
function objectiveItems(objective: RawTaskObjective): string[] {
  if (objective.type === "buildWeapon") return objective.item ? [objective.item] : [];
  return objectiveNeedItems(objective) ?? [];
}

const GEAR_CONDITIONS = ["usingWeapon", "usingWeaponMods", "wearing", "notWearing"] as const;
// Mods and worn gear come in groups to use together; weapons and gear not to wear are single items.
const GROUPED_CONDITIONS = new Set<string>(["usingWeaponMods", "wearing"]);

// Condition items are ids or {id, name} records.
const conditionItemId = (entry: unknown) => (typeof entry === "string" ? entry : isRecord(entry) && typeof entry.id === "string" ? entry.id : null);

/** The weapons, mods and gear an objective asks to use, wear or not wear, as known item ids. */
function objectiveConditions(
  objective: RawTaskObjective,
  known: (id: string | null | undefined) => id is string
): QuestObjectiveCondition[] {
  return GEAR_CONDITIONS.flatMap((kind): QuestObjectiveCondition[] => {
    const value = objective[kind];
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const groups = (GROUPED_CONDITIONS.has(kind) ? value : value.map((entry) => [entry])).flatMap((group) => {
      const found = Array.from(new Set((Array.isArray(group) ? group : [group]).map(conditionItemId))).filter(known);
      const key = found.toSorted().join(",");
      if (found.length === 0 || seen.has(key)) return [];
      seen.add(key);
      return [found];
    });
    return groups.length > 0 ? [{ kind, groups: groups.slice(0, MAX_LISTED_ALTERNATIVES) }] : [];
  });
}

const readableSkill = (skill: string) => skill.replace(/([a-z])([A-Z])/g, "$1 $2");

function projectRewards(
  rewards: RawTaskRewards | null | undefined,
  traderNames: Map<string, string>,
  stationNames: Map<string, string>,
  known: (id: string | null | undefined) => id is string
): QuestRewards {
  const trader = (id: string) => traderNames.get(id) ?? id;
  return {
    items: (rewards?.items ?? []).flatMap((entry) => {
      const count = finiteNumber(entry.count) ?? 1;
      return known(entry.item) && count > 0 ? [{ id: entry.item, count }] : [];
    }),
    traderStanding: (rewards?.traderStanding ?? []).flatMap((entry) => {
      const standing = finiteNumber(entry.standing);
      return entry.trader && standing !== null ? [{ trader: trader(entry.trader), standing }] : [];
    }),
    offerUnlocks: (rewards?.offerUnlock ?? []).flatMap((entry) =>
      known(entry.item) && entry.trader ? [{ id: entry.item, trader: trader(entry.trader), level: finiteNumber(entry.level) }] : []
    ),
    skills: (rewards?.skillLevelReward ?? []).flatMap((entry) => {
      const level = finiteNumber(entry.level);
      return entry.skill && level !== null ? [{ name: readableSkill(entry.skill), level }] : [];
    }),
    traderUnlocks: (rewards?.traderUnlock ?? []).map(trader),
    craftUnlocks: (rewards?.craftUnlock ?? []).flatMap((entry) =>
      known(entry.item) && entry.station
        ? [
            {
              id: entry.item,
              count: finiteNumber(entry.count) ?? 1,
              station: stationNames.get(entry.station) ?? entry.station,
              level: finiteNumber(entry.level),
            },
          ]
        : []
    ),
  };
}

const MAX_OBJECTIVE_LOCATIONS = 40;
const MAX_ZONE_OUTLINE = 64;

function gamePoint(value: unknown): { x: number; y: number | null; z: number } | null {
  if (!value || typeof value !== "object") return null;
  const point = value as Record<string, unknown>;
  const x = finiteNumber(point.x);
  const z = finiteNumber(point.z);
  return x === null || z === null ? null : { x, z, y: finiteNumber(point.y) };
}

/**
 * Where an objective is: its zones (a centre and an outline) and the spots its quest item can be,
 * on maps the tasks data names by id. The raw fields aren't shape-checked, so anything malformed
 * is dropped here, and both lists are capped.
 */
export function objectiveLocations(objective: RawTaskObjective, mapKey: (id: string) => string | undefined): QuestObjectiveLocation[] {
  const locations: QuestObjectiveLocation[] = [];
  const add = (map: unknown, position: unknown, outline: unknown) => {
    if (locations.length >= MAX_OBJECTIVE_LOCATIONS || typeof map !== "string") return;
    const key = mapKey(map);
    const point = gamePoint(position);
    if (!key || !point) return;
    const corners = Array.isArray(outline)
      ? outline.slice(0, MAX_ZONE_OUTLINE).flatMap((corner): [number, number][] => {
          const at = gamePoint(corner);
          return at ? [[at.x, at.z]] : [];
        })
      : [];
    locations.push({ map: key, ...point, outline: corners.length >= 3 ? corners : [] });
  };
  if (Array.isArray(objective.zones)) {
    for (const zone of objective.zones) {
      if (zone && typeof zone === "object") {
        const entry = zone as Record<string, unknown>;
        add(entry.map, entry.position, entry.outline);
      }
    }
  }
  if (Array.isArray(objective.possibleLocations)) {
    for (const place of objective.possibleLocations) {
      if (!place || typeof place !== "object") continue;
      const entry = place as Record<string, unknown>;
      if (Array.isArray(entry.positions)) for (const position of entry.positions) add(entry.map, position, null);
    }
  }
  return locations;
}

function pricedQuestItem(item: RawItem, items: ItemsContext, offers: OfferContext): PricedQuestItem {
  const base = questItem(item, items.translations);
  const cached = projectCachedItem(item, base.name, offers, [], items.fleaMarket);
  const buy = cached.buyFor.reduce<CachedVendorPrice | null>(
    (cheapest, offer) => (!cheapest || offer.priceRUB < cheapest.priceRUB ? offer : cheapest),
    null
  );
  const sell = bestSell(cached);
  return {
    ...base,
    buy: buy
      ? {
          price: buy.priceRUB,
          vendor: buy.vendor.name,
          ...(buy.currency && buy.price !== undefined ? { foreign: { amount: buy.price, currency: buy.currency } } : {}),
        }
      : null,
    sell: sell ? { price: sell.price, vendor: sell.vendor } : null,
  };
}

/** One quest by slug, with its objectives, rewards, chain and priced items; null for an unknown slug. */
export async function getQuestDetail(gameMode: GameMode, slug: string): Promise<QuestDetail | null> {
  const [list, tasks, traderNames, items, mapNames, offers, stationNames] = await Promise.all([
    getQuestList(gameMode),
    loadTasks(gameMode),
    loadTraderNames(gameMode),
    loadItems(gameMode),
    loadMapNames(gameMode),
    loadOfferContext(gameMode),
    loadStationNames(gameMode),
  ]);
  throwIfRequestAborted();
  const graph = questGraph(list.quests);
  const quest = graph.bySlug.get(slug);
  const task = quest && tasks.byId.get(quest.id);
  if (!quest || !task) return null;
  const details = memo(
    `${gameMode}/quest-details`,
    [list, tasks, traderNames, items, mapNames, offers, stationNames],
    () => new Map<string, QuestDetail>()
  );
  const cached = details.get(quest.id);
  if (cached) return cached;

  const known = (id: string | null | undefined): id is string => Boolean(id && items.byId.has(id));
  const objectives = (task.objectives ?? []).flatMap((objective): QuestObjective[] => {
    if (!objective.id) return [];
    const named = Array.from(new Set(objectiveItems(objective).filter(known)));
    const questItemId = objective.questItem;
    const special = questItemId && Object.hasOwn(tasks.questItems, questItemId) ? tasks.questItems[questItemId] : null;
    return [
      {
        id: objective.id,
        type: objective.type ?? null,
        description: translate(objective.description, tasks.translations),
        count: finiteNumber(objective.count),
        foundInRaid: objective.foundInRaid === true,
        optional: objective.optional === true,
        maps: Array.from(new Set((objective.maps ?? []).flatMap((id) => mapNames.get(id)?.key ?? []))),
        items: named.length > MAX_LISTED_ALTERNATIVES ? [] : named,
        alternatives: named.length,
        questItem: special
          ? { name: translate(special.name, tasks.translations) || questItemId!, image: safeAssetUrl(special.gridImageLink) }
          : null,
        requiredKeys: (objective.requiredKeys ?? [])
          .map((group) => Array.from(new Set(group.filter(known))))
          .filter((group) => group.length > 0),
        conditions: objectiveConditions(objective, known),
        locations: objectiveLocations(objective, (id) => mapNames.get(id)?.key),
      },
    ];
  });
  const rewards = projectRewards(task.finishRewards, traderNames, stationNames, known);
  const startRewards = projectRewards(task.startRewards, traderNames, stationNames, known);
  const unlocks = [...(graph.unlocks.get(quest.id) ?? [])];
  const chain = { before: chainBefore(graph, quest.id), after: chainAfter(graph, quest.id) };

  const questIds = new Set([
    quest.id,
    ...quest.requires.map((entry) => entry.id),
    ...quest.failedBy.map((entry) => entry.id),
    ...unlocks.map((entry) => entry.id),
    ...chain.before,
    ...chain.after,
  ]);
  const quests: Record<string, QuestRef> = {};
  for (const id of questIds) {
    const entry = graph.byId.get(id);
    if (entry) {
      const { name, slug: entrySlug, trader, minPlayerLevel, faction } = entry;
      quests[id] = { id, name, slug: entrySlug, trader, minPlayerLevel, faction };
    }
  }
  const itemIds = new Set([
    ...quest.needs.flatMap((need) => need.items),
    ...quest.keys.flatMap((entry) => entry.keys),
    ...objectives.flatMap((objective) => [
      ...objective.items,
      ...objective.requiredKeys.flat(),
      ...objective.conditions.flatMap((condition) => condition.groups.flat()),
    ]),
    ...[rewards, startRewards].flatMap((entry) => [
      ...entry.items.map((reward) => reward.id),
      ...entry.offerUnlocks.map((offer) => offer.id),
      ...entry.craftUnlocks.map((craft) => craft.id),
    ]),
  ]);
  const mapKeys = new Set([
    ...quest.maps,
    ...objectives.flatMap((objective) => objective.maps),
    ...quest.keys.flatMap((entry) => (entry.map ? [entry.map] : [])),
  ]);
  const detail: QuestDetail = {
    gameMode,
    quest,
    wikiLink: safeHttpsUrl(task.wikiLink),
    restartable: task.restartable === true,
    objectives,
    rewards,
    startRewards,
    prerequisites: quest.requires,
    unlocks,
    chain,
    quests,
    items: Object.fromEntries(Array.from(itemIds, (id) => [id, pricedQuestItem(items.byId.get(id)!, items, offers)])),
    maps: Object.fromEntries(Array.from(mapNames.values()).filter((map) => mapKeys.has(map.key)).map((map) => [map.key, map])),
  };
  details.set(quest.id, detail);
  return detail;
}

/** tarkov.dev item categories by id, with their English names and slugs. */
export async function getItemCategories(gameMode: GameMode): Promise<ReadonlyMap<string, { name: string; normalizedName: string }>> {
  const [itemsEnvelope, translationsEnvelope] = await Promise.all([
    loadStaticItems(gameMode),
    loadResource<TranslationDictionary>(gameMode, "items_en"),
  ]);
  return memo(`${gameMode}/item-categories`, [itemsEnvelope, translationsEnvelope], () =>
    new Map(
      Object.entries(itemsEnvelope.data.itemCategories ?? {}).map(([id, category]) => [
        id,
        {
          name: translate(category.name, translationsEnvelope.data) || category.normalizedName || id,
          normalizedName: category.normalizedName ?? id,
        },
      ])
    )
  );
}

function loadStationNames(gameMode: GameMode) {
  return loadNames(gameMode, "hideout");
}

/** Hideout upgrades that consume each item, and station slots each item is installed in. */
async function loadHideout(gameMode: GameMode): Promise<HideoutContext> {
  const [stationsEnvelope, translationsEnvelope, stationNames] = await Promise.all([
    loadResource<Dictionary<RawHideoutStation>>(gameMode, "hideout"),
    loadResource<TranslationDictionary>(gameMode, "hideout_en"),
    loadStationNames(gameMode),
  ]);
  return memo(`${gameMode}/hideout-context`, [stationsEnvelope, translationsEnvelope, stationNames], () => {
    const requirementsByItem = new Map<string, CachedHideoutRequirement[]>();
    const slotsByItem = new Map<string, CachedHideoutSlot[]>();
    const push = <T>(index: Map<string, T[]>, id: string, entry: T) => {
      const entries = index.get(id) ?? [];
      entries.push(entry);
      index.set(id, entries);
    };
    for (const [id, station] of Object.entries(stationsEnvelope.data)) {
      const name = stationNames.get(id) ?? id;
      for (const level of station.levels ?? []) {
        const levelNumber = finiteNumber(level.level) ?? 0;
        for (const requirement of level.itemRequirements ?? []) {
          const count = finiteNumber(requirement.count);
          if (!requirement.item || count === null || count <= 0) continue;
          push(requirementsByItem, requirement.item, {
            station: { name },
            level: levelNumber,
            count,
            foundInRaid: requirement.attributes?.foundInRaid === true,
          });
        }
        for (const bonus of level.bonuses ?? []) {
          const slots = finiteNumber(bonus.value);
          if (bonus.type !== "AdditionalSlots" || slots === null || slots <= 0) continue;
          for (const itemId of new Set(bonus.slotItems ?? [])) {
            push(slotsByItem, itemId, { station: { name }, level: levelNumber, slots });
          }
        }
      }
    }
    return { stationNames, requirementsByItem, slotsByItem };
  });
}

/** The dataset's entry with the copy this instance holds (starting from the snapshot), without refreshing it. */
async function peekResource(gameMode: GameMode, resource: Resource): Promise<ResourceCacheEntry> {
  const cacheKey = `${gameMode}/${resource}`;
  let entry = resourceCache.get(cacheKey);
  if (!entry) {
    entry = { fetchedAt: 0 };
    resourceCache.set(cacheKey, entry);
  }
  operationContext.getStore()?.resources.add(entry);
  if (!entry.value) {
    makeRoomFor(gameMode, resource);
    await seedFromSnapshot(gameMode, resource, entry);
  }
  return entry;
}

/*
 * The memory guard. A Worker isolate has 128 MB; one game mode's large datasets (items, maps,
 * tasks, item names) parse to about 65 MB, so an isolate can't hold both modes'. Before a large
 * dataset is loaded, if what's resident plus it would pass the budget, the other mode's copies and
 * everything derived from them are dropped; they are read again (from the shared cache or the
 * deployment snapshot) when next asked for. Reads already running keep the copies they hold.
 */
const LARGE_RESOURCES: Partial<Record<Resource, number>> = {
  items: 17_400_000,
  maps: 9_100_000,
  tasks: 2_200_000,
  items_en: 1_700_000,
};
const RESIDENT_BUDGET_CHARS = 32_000_000;

function makeRoomFor(gameMode: GameMode, resource: Resource) {
  const typical = LARGE_RESOURCES[resource];
  if (typical === undefined) return;
  let resident = typical;
  const others = new Set<string>();
  for (const [key, entry] of resourceCache) {
    const [mode, name] = key.split("/") as [string, Resource];
    const size = LARGE_RESOURCES[name];
    if (!entry.value || size === undefined) continue;
    resident += entry.sizeChars ?? size;
    if (mode !== gameMode) others.add(mode);
  }
  if (resident <= RESIDENT_BUDGET_CHARS) return;
  for (const mode of others) evictGameMode(mode);
}

function evictGameMode(gameMode: string) {
  const prefix = `${gameMode}/`;
  for (const key of [...resourceCache.keys()]) if (key.startsWith(prefix)) resourceCache.delete(key);
  for (const key of [...memoCache.keys()]) if (key.startsWith(prefix)) memoCache.delete(key);
  forgetDerivedItemIndex(gameMode);
  forgetDerivedMapLookup(gameMode);
  console.info(JSON.stringify({ event: "tarkov_data_evicted", gameMode }));
}

async function loadResource<T>(
  gameMode: GameMode,
  resource: Resource,
  policy: ResourcePolicy = RESOURCE_POLICIES[resource]
): Promise<UpstreamEnvelope<T>> {
  const cacheKey = `${gameMode}/${resource}`;
  const entry = await peekResource(gameMode, resource);
  const context = operationContext.getStore();
  const age = Date.now() - entry.fetchedAt;
  if (entry.value && age < policy.freshMs) return recordUse(cacheKey, entry) as UpstreamEnvelope<T>;
  if (entry.value && age < policy.revalidateMs) {
    void refreshResource(gameMode, resource, entry).catch(() => undefined);
    return recordUse(cacheKey, entry) as UpstreamEnvelope<T>;
  }
  // Due for a refresh. With a copy this read accepts, wait for the refresh as long as the read allows
  // (not at all while tarkov.dev is failing) and take the copy if it fails or doesn't arrive; without
  // one, wait for it, retrying quick failures.
  const fallback =
    entry.value && age < (context?.maxStaleMs ?? RESOURCE_MAX_STALE_MS)
      ? { value: entry.value, fetchedAt: entry.fetchedAt, source: entry.source ?? "tarkov.dev" }
      : undefined;
  const failing = (entry.failures ?? 0) > 0;
  const refresh = refreshResource(gameMode, resource, entry, fallback ? 1 : UPSTREAM_ATTEMPTS);
  if (!fallback) {
    await refresh;
    return recordUse(cacheKey, entry) as UpstreamEnvelope<T>;
  }
  refresh.catch(() => undefined);
  const staleWaitMs = context?.staleWaitMs ?? Number.POSITIVE_INFINITY;
  const waitMs = failing || (entry.slowRefresh && Number.isFinite(staleWaitMs)) ? 0 : staleWaitMs;
  const fresh = waitMs > 0 && (await settledWithin(refresh, waitMs));
  if (fresh) return recordUse(cacheKey, entry) as UpstreamEnvelope<T>;
  if (waitMs > 0 && isRefreshing(entry)) entry.slowRefresh = true;
  return recordUse(cacheKey, entry, { ...fallback, stale: true }) as UpstreamEnvelope<T>;
}

/** The promise's value if it fulfils within ms (or at all, for Infinity); undefined if it rejects or takes longer. */
function settledWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  if (!Number.isFinite(ms)) return promise.catch(() => undefined);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });
}

/** Starts an empty entry from the deployment's snapshot, once. Leaves it empty without one. */
function seedFromSnapshot(gameMode: GameMode, resource: Resource, entry: ResourceCacheEntry) {
  entry.seed ??= {};
  return shareLoad(entry.seed, `${gameMode}/${resource} snapshot`, () => readSnapshot(gameMode, resource)
    .then((copy) => {
      if (!copy || entry.value) return;
      const value = copy.value;
      // The build checked it, unless it was built by other checks than this build's.
      if (!isRecord(value) || !("data" in value) || (!copy.validated && !validateResourceData(resource, value.data))) return;
      dropPastSeasonPrices(gameMode, resource, value);
      entry.value = value as unknown as UpstreamEnvelope<unknown>;
      entry.fetchedAt = copy.fetchedAt;
      entry.etag = copy.etag;
      entry.lastModified = copy.lastModified;
      entry.sizeChars = copy.chars;
      entry.source = "deployment";
    })
    .catch(() => undefined));
}

/** Hands out the entry's current copy, or the given one, and notes it (with its age and source) for the read. */
function recordUse(
  key: string,
  entry: ResourceCacheEntry,
  copy: { value: UpstreamEnvelope<unknown>; fetchedAt: number; source: DataSource; stale: boolean; staticOnly?: boolean } = {
    value: entry.value!,
    fetchedAt: entry.fetchedAt,
    source: entry.source ?? "tarkov.dev",
    stale: false,
  }
) {
  const used = operationContext.getStore()?.used;
  const seen = used?.get(key);
  const older = seen && seen.fetchedAt <= copy.fetchedAt ? seen : copy;
  used?.set(key, {
    entry,
    value: !seen || seen.value === copy.value ? copy.value : MIXED_COPIES,
    fetchedAt: older.fetchedAt,
    source: older.source,
    stale: copy.stale || (seen?.stale ?? false),
    // Any use of its prices makes its age count.
    staticOnly: (copy.staticOnly ?? false) && (seen ? seen.staticOnly === true : true),
  });
  return copy.value;
}

// Entries for data derived outside the resource cache (the item index), so reads note them like datasets.
const DERIVED_KEY = "__eftTarkovDerived:1";
const sharedDerived = globalThis as typeof globalThis & { [DERIVED_KEY]?: Map<string, ResourceCacheEntry> };
sharedDerived[DERIVED_KEY] ??= new Map();
const derivedCopies = sharedDerived[DERIVED_KEY];

/**
 * Notes a read's use of derived data for result reuse. Like a static copy of the items file, it
 * counts neither towards the read's data age nor its staleness: the item index changes only with
 * game patches, so the deployment's copy of it is still right however old the deployment is.
 */
function recordDerivedUse<T extends object>(key: string, value: T, fetchedAt: number, source: DataSource): T {
  let entry = derivedCopies.get(key);
  if (!entry) derivedCopies.set(key, (entry = { fetchedAt }));
  entry.value = value as unknown as UpstreamEnvelope<unknown>;
  entry.fetchedAt = fetchedAt;
  entry.source = source;
  recordUse(key, entry, { value: entry.value, fetchedAt, source, stale: false, staticOnly: true });
  return value;
}

/**
 * Refreshes the dataset, sharing one refresh among concurrent callers. Rejects when it fails, or at
 * once, without a request, while waiting out an earlier failure; callers with a copy fall back to it.
 */
function refreshResource(gameMode: GameMode, resource: Resource, entry: ResourceCacheEntry, attempts = 1) {
  entry.refresh ??= {};
  const waitMs = isRefreshing(entry) || entry.retryAt === undefined ? 0 : entry.retryAt - Date.now();
  if (waitMs > 0) {
    return Promise.reject(
      new TarkovUpstreamError(`Tarkov.dev is unavailable; ${resource} will be retried shortly.`, undefined, waitMs)
    );
  }
  const load = () => loadIntoEntry(gameMode, resource, entry, attempts);
  return shareLoad(entry.refresh, `${gameMode}/${resource} refresh`, load, { abandonAfterMs: LONG_LOAD_MS, keep: false });
}

function isRefreshing(entry: ResourceCacheEntry) {
  return entry.refresh !== undefined && isLoading(entry.refresh);
}

function loadIntoEntry(gameMode: GameMode, resource: Resource, entry: ResourceCacheEntry, attempts: number) {
  const started = Date.now();
  // Another refresh replaced this one (see shareLoad) and has confirmed the copy since.
  const overtaken = () => entry.value !== undefined && entry.fetchedAt > started;
  return loadCurrent(gameMode, resource, entry, attempts)
    .then((result) => {
      if (overtaken() && result.checkedAt < entry.fetchedAt) return entry.value!;
      entry.value = result.value;
      entry.source = "tarkov.dev";
      entry.etag = result.etag;
      entry.lastModified = result.lastModified;
      entry.fetchedAt = result.checkedAt;
      if (result.chars !== undefined) entry.sizeChars = result.chars;
      entry.failedAt = undefined;
      entry.failures = 0;
      entry.retryAt = undefined;
      entry.lastError = undefined;
      return result.value;
    })
    .catch((error: unknown) => {
      if (overtaken()) throw error;
      const now = Date.now();
      entry.failedAt = now;
      entry.failures = (entry.failures ?? 0) + 1;
      entry.retryAt = now + retryDelay(entry.failures, error);
      entry.lastError = error instanceof Error ? error.message : String(error);
      if (entry.value) console.warn(`Tarkov ${resource} refresh failed; serving the copy from ${new Date(entry.fetchedAt).toISOString()}.`);
      throw new TarkovUpstreamError(
        entry.lastError,
        error instanceof TarkovUpstreamError ? error.status : undefined,
        entry.retryAt - now,
        error instanceof TarkovUpstreamError && error.permanent
      );
    })
    .finally(() => {
      entry.slowRefresh = undefined;
    });
}

function retryDelay(failures: number, error: unknown) {
  const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(failures - 1, 10));
  const jittered = backoff * (0.8 + Math.random() * 0.4);
  const requested = error instanceof TarkovUpstreamError ? (error.retryAfterMs ?? 0) : 0;
  return Math.max(jittered, Math.min(requested, RETRY_AFTER_MAX_MS));
}

/** How long to wait before asking again within one refresh, or undefined to give up. */
function attemptDelay(error: unknown, attempt: number): number | undefined {
  if (!(error instanceof TarkovUpstreamError) || error.permanent) return undefined;
  if (error.timedOut) return undefined;
  const status = error.status;
  if (status === 429) {
    const requested = error.retryAfterMs ?? UPSTREAM_RETRY_DELAYS_MS[attempt - 1];
    return requested <= UPSTREAM_RETRY_AFTER_WAIT_MS ? requested : undefined;
  }
  if (status !== undefined && status < 500) return undefined;
  const base = UPSTREAM_RETRY_DELAYS_MS[attempt - 1];
  return Math.round(base * (0.5 + Math.random()));
}

async function fetchWithRetries(
  gameMode: GameMode,
  resource: Resource,
  attempts: number,
  validators?: { etag?: string; lastModified?: string }
): Promise<Fetched> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withUpstreamSlot(() => fetchResource(gameMode, resource, validators));
    } catch (error) {
      const delay = attempt < attempts ? attemptDelay(error, attempt) : undefined;
      if (delay === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export interface DatasetStatus {
  gameMode: GameMode;
  dataset: Resource;
  /** Whether this instance holds a copy. Datasets load when a tool first needs them. */
  loaded: boolean;
  source: DataSource | null;
  /** When the copy was last confirmed with tarkov.dev (or fetched by the build), as an ISO time. */
  asOf: string | null;
  ageSeconds: number | null;
  /** The freshness target: a copy older than this is refreshed on its next use. */
  refreshAfterSeconds: number;
  state: "fresh" | "refreshing" | "due" | "failing" | "not loaded";
  lastError: string | null;
  /** While failing: seconds until tarkov.dev is asked again. */
  retryAfterSeconds: number | null;
}

/** What this instance holds of each dataset. Reads no data and makes no requests. */
export function tarkovDataStatus(gameModes: readonly GameMode[] = GAME_MODES): DatasetStatus[] {
  const now = Date.now();
  return gameModes.flatMap((gameMode) =>
    (Object.keys(RESOURCE_POLICIES) as Resource[])
      .filter((dataset) => gameMode === SEASON_MODE || !SEASON_RESOURCES.has(dataset))
      .map((dataset): DatasetStatus => {
      const entry = resourceCache.get(`${gameMode}/${dataset}`);
      const policy = RESOURCE_POLICIES[dataset];
      const loaded = entry?.value !== undefined;
      const age = loaded ? Math.max(0, now - entry!.fetchedAt) : null;
      const retryIn = entry?.retryAt !== undefined && entry.retryAt > now ? entry.retryAt - now : null;
      const state: DatasetStatus["state"] = !loaded
        ? entry?.failedAt !== undefined ? "failing" : "not loaded"
        : entry!.failedAt !== undefined
          ? "failing"
          : isRefreshing(entry!)
            ? "refreshing"
            : age! < policy.freshMs
              ? "fresh"
              : "due";
      return {
        gameMode,
        dataset,
        loaded,
        source: loaded ? (entry!.source ?? "tarkov.dev") : null,
        asOf: loaded ? new Date(entry!.fetchedAt).toISOString() : null,
        ageSeconds: age === null ? null : Math.round(age / 1000),
        refreshAfterSeconds: policy.freshMs / 1000,
        state,
        lastError: entry?.lastError ?? null,
        retryAfterSeconds: retryIn === null ? null : Math.ceil(retryIn / 1000),
      };
    })
  );
}

async function loadCurrent(
  gameMode: GameMode,
  resource: Resource,
  entry: ResourceCacheEntry,
  attempts: number
): Promise<Refreshed> {
  const policy = RESOURCE_POLICIES[resource];
  if (policy.shared) {
    const shared = await timedStep(gameMode, resource, "refresher", () => readFromRefresher(gameMode, resource, entry));
    if (shared) return shared;
  }
  const previous = entry.value
    ? { value: entry.value, etag: entry.etag, lastModified: entry.lastModified }
    : undefined;
  const fetched = await timedStep(gameMode, resource, "tarkov.dev", () => fetchWithRetries(gameMode, resource, attempts, previous));
  const checkedAt = Date.now();
  // fetchResource only accepts a 304 when it sent validators, which needs a previous copy.
  if (fetched.notModified) return { ...previous!, checkedAt };
  return { value: fetched.value, etag: fetched.etag, lastModified: fetched.lastModified, checkedAt, chars: fetched.chars };
}

/** A refresh step slower than this is logged with its time (see timedStep). */
const SLOW_REFRESH_STEP_MS = 2_000;

/**
 * Runs one step of a dataset refresh (the shared cache read or the tarkov.dev request) and logs it
 * when it was slow or failed, as fields Workers Logs can filter on: which dataset, which step, how
 * long, and the outcome. Fast steps aren't logged.
 */
async function timedStep<T>(gameMode: GameMode, resource: Resource, step: "refresher" | "tarkov.dev", work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await work();
    if (result !== null) logSlowStep(gameMode, resource, step, performance.now() - started, "ok");
    return result;
  } catch (error) {
    logSlowStep(gameMode, resource, step, performance.now() - started, error instanceof Error ? error.message : String(error), true);
    throw error;
  }
}

function logSlowStep(gameMode: GameMode, resource: Resource, step: string, ms: number, outcome: string, failed = false) {
  if (!failed && ms < SLOW_REFRESH_STEP_MS) return;
  console.warn("Dataset refresh step", { dataset: `${gameMode}/${resource}`, step, ms: Math.round(ms), outcome: outcome.slice(0, 200) });
}

/**
 * A shared dataset from the refresher: it says which version is current (checking tarkov.dev first if
 * its copy is over an hour old), and the body is read from the shared store under that version. Null
 * when there is no refresher, it can't be reached, or it has no copy: the caller then asks tarkov.dev
 * itself. While the refresher's checks fail, rejects like a failed request, so this instance backs off.
 */
async function readFromRefresher(gameMode: GameMode, resource: Resource, entry: ResourceCacheEntry): Promise<Refreshed | null> {
  const service = refresher(gameMode);
  if (!service) return null;
  const held = entry.value ? (entry.etag ?? entry.lastModified ?? null) : null;
  const ask = async (missing?: boolean) => {
    try {
      return await service.dataset(gameMode, resource, held, missing);
    } catch (error) {
      console.warn(`The refresher couldn't be reached for ${gameMode}/${resource}; asking tarkov.dev.`, error instanceof Error ? error.message : error);
      return null;
    }
  };
  let answer = await ask();
  if (!answer?.version) return null;
  const sameCopy = (version: string | null) => entry.value !== undefined && version === held;
  if (answer.stale && sameCopy(answer.version)) {
    throw new TarkovUpstreamError(`Tarkov.dev is unavailable; the refresher couldn't check ${resource}.`);
  }
  const confirmed = (checkedAt: number) => Math.min(checkedAt, Date.now());
  if (sameCopy(answer.version)) return { value: entry.value!, etag: entry.etag, lastModified: entry.lastModified, checkedAt: confirmed(answer.checkedAt) };
  let body = await readSharedBody(gameMode, resource, answer.version);
  if (!body) {
    // Expired, or not visible here yet: the refresher writes it again (once), and it's read again.
    answer = await ask(true);
    if (!answer?.version) return null;
    if (sameCopy(answer.version)) return { value: entry.value!, etag: entry.etag, lastModified: entry.lastModified, checkedAt: confirmed(answer.checkedAt) };
    body = await readSharedBody(gameMode, resource, answer.version);
    if (!body) return null;
  }
  return {
    value: body,
    etag: answer.etag ?? undefined,
    lastModified: answer.lastModified ?? undefined,
    checkedAt: confirmed(answer.checkedAt),
  };
}

function sharedKey(gameMode: GameMode, resource: Resource) {
  return `tarkov:${SHARED_KEY_VERSION}:${gameMode}/${resource}`;
}

/**
 * Where the refresher records, in a shared copy, the validation stamp of the checks it passed on the
 * way in (see fetchSharedDataset); removed when the copy is read.
 */
const SHARED_STAMP_FIELD = "eftValidated";

async function readSharedBody(gameMode: GameMode, resource: Resource, version: string): Promise<UpstreamEnvelope<unknown> | null> {
  const body = await regionalCache().get(`${sharedKey(gameMode, resource)}:body:${version}`);
  if (!isRecord(body) || !("data" in body)) return null;
  // Checked when the refresher fetched it; checked again only if that was by other checks than this build's.
  const stamped = hasValidationStamp(body[SHARED_STAMP_FIELD]);
  delete body[SHARED_STAMP_FIELD];
  return stamped || validateResourceData(resource, body.data) ? (body as unknown as UpstreamEnvelope<unknown>) : null;
}

// Shared like the resource cache, so the limit holds per instance, not per bundled copy of this module.
const UPSTREAM_SLOTS_KEY = "__eftTarkovUpstreamSlots:2";
/** Longer than a request can take: UPSTREAM_TIMEOUT_MS, then parsing the body. */
const UPSTREAM_MAX_HOLD_MS = 2 * UPSTREAM_TIMEOUT_MS;
const upstreamSlots = ((globalThis as typeof globalThis & {
  [UPSTREAM_SLOTS_KEY]?: RequestSlots;
})[UPSTREAM_SLOTS_KEY] ??= new RequestSlots(MAX_UPSTREAM_REQUESTS, UPSTREAM_MAX_HOLD_MS));

async function withUpstreamSlot<T>(work: () => Promise<T>): Promise<T> {
  await upstreamSlots.acquire();
  try {
    return await work();
  } finally {
    upstreamSlots.release();
  }
}

async function loadRelations(gameMode: GameMode): Promise<RelationsContext> {
  const [bartersEnvelope, craftsEnvelope] = await Promise.all([
    loadResource<RawBarter[]>(gameMode, "barters"),
    loadResource<RawCraft[]>(gameMode, "crafts"),
  ]);
  return memo(`${gameMode}/relations-context`, [bartersEnvelope, craftsEnvelope], () => {
    const bartersByItem = new Map<string, RawBarter[]>();
    const bartersByReward = new Map<string, RawBarter[]>();
    const craftsByItem = new Map<string, RawCraft[]>();
    const craftsByReward = new Map<string, RawCraft[]>();
    for (const barter of bartersEnvelope.data) {
      indexRelation(bartersByItem, barter.requiredItems, barter);
      indexRelation(bartersByReward, barter.offeredItem ? [barter.offeredItem] : [], barter);
    }
    for (const craft of craftsEnvelope.data) {
      indexRelation(craftsByItem, craft.requiredItems, craft);
      indexRelation(craftsByReward, craft.productItem ? [craft.productItem] : [], craft);
    }
    return { bartersByItem, bartersByReward, craftsByItem, craftsByReward };
  });
}

function indexRelation<T>(
  index: Map<string, T[]>,
  requiredItems: RawContainedItem[] | null | undefined,
  relation: T
) {
  for (const id of new Set((requiredItems ?? []).flatMap((entry) => entry.item ? [entry.item] : []))) {
    const matches = index.get(id) ?? [];
    matches.push(relation);
    index.set(id, matches);
  }
}

type Fetched =
  | { notModified: true; date: number | null }
  | {
      notModified: false;
      value: UpstreamEnvelope<unknown>;
      etag?: string;
      lastModified?: string;
      chars: number;
      /** tarkov.dev's clock (the Date header), for the refresher's schedule. */
      date: number | null;
    };

async function fetchResource(
  gameMode: GameMode,
  resource: Resource,
  validators?: { etag?: string; lastModified?: string }
): Promise<Fetched> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  // Node's fetch asks for gzip and deflate unless told otherwise; it decodes brotli all the same.
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "br, gzip",
    "User-Agent": USER_AGENT,
  };
  if (validators?.etag) headers["If-None-Match"] = validators.etag;
  if (validators?.lastModified) headers["If-Modified-Since"] = validators.lastModified;
  const conditional = "If-None-Match" in headers || "If-Modified-Since" in headers;
  try {
    const response = await fetch(`${UPSTREAM_BASE_URL}/${gameMode}/${resource}`, {
      headers,
      signal: controller.signal,
      cache: "no-store",
    });
    if (response.status === 304 && conditional) {
      // Not awaited: a cancel can wait on a reader that never comes.
      void response.body?.cancel().catch(() => undefined);
      return { notModified: true, date: httpDate(response.headers.get("date")) };
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new TarkovUpstreamError(
        `Tarkov.dev returned ${response.status} for ${resource}.`,
        response.status,
        parseRetryAfter(response.headers.get("retry-after"))
      );
    }
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > UPSTREAM_MAX_BYTES) {
      throw new TarkovUpstreamError(`Tarkov.dev returned an oversized ${resource} payload.`, undefined, undefined, true);
    }
    const { json, chars } = await readJsonWithLimit(response, resource);
    if (!isRecord(json) || !("data" in json) || !validateResourceData(resource, json.data)) {
      throw new TarkovUpstreamError(`Tarkov.dev returned invalid ${resource} data.`, undefined, undefined, true);
    }
    dropPastSeasonPrices(gameMode, resource, json);
    return {
      notModified: false,
      value: json as unknown as UpstreamEnvelope<unknown>,
      etag: response.headers.get("etag") ?? undefined,
      lastModified: response.headers.get("last-modified") ?? undefined,
      chars,
      date: httpDate(response.headers.get("date")),
    };
  } catch (error) {
    // Checked first: a timeout while reading the body surfaces as unreadable JSON.
    if (controller.signal.aborted) {
      throw new TarkovUpstreamError(`Tarkov.dev timed out while loading ${resource}.`, undefined, undefined, false, true);
    }
    if (error instanceof TarkovUpstreamError) throw error;
    throw new TarkovUpstreamError(
      error instanceof Error
        ? `Tarkov.dev failed while loading ${resource}: ${error.message}`
        : `Tarkov.dev failed while loading ${resource}.`
    );
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The one place the items file comes in, from tarkov.dev (for the price feed too) or the deployment
 * snapshot: seasonal flea prices from before the current season, and flea fields that can't be from
 * the mode's own market, are blanked here, so the feed, the market history and every read agree
 * (seasonal-market.ts, flea-currency.ts).
 */
function dropPastSeasonPrices(gameMode: GameMode, resource: Resource, value: Record<string, unknown>) {
  if (resource !== "items" || !isRecord(value.data) || !isRecord(value.data.items)) return;
  const items = Object.values(value.data.items) as RawItem[];
  dropPastSeasonFleaPrices(gameMode, items);
  const fleaMarket = isRecord(value.data.fleaMarket) ? value.data.fleaMarket : undefined;
  dropInconsistentFleaFields(fleaCurrencyOf(fleaMarket?.allowedCurrencies), items);
}

function httpDate(value: string | null): number | null {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

async function readJsonWithLimit(
  response: Response,
  resource: Resource
): Promise<{ json: unknown; chars: number }> {
  if (!response.body) {
    throw new TarkovUpstreamError(`Tarkov.dev returned an empty ${resource} payload.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytesRead = 0;
  const chunks: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > UPSTREAM_MAX_BYTES) {
        await reader.cancel("Payload exceeded the configured limit.");
        throw new TarkovUpstreamError(`Tarkov.dev returned an oversized ${resource} payload.`, undefined, undefined, true);
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    const text = chunks.join("");
    return { json: JSON.parse(text) as unknown, chars: text.length };
  } catch (error) {
    if (error instanceof TarkovUpstreamError) throw error;
    throw new TarkovUpstreamError(`Tarkov.dev returned invalid ${resource} JSON.`);
  } finally {
    reader.releaseLock();
  }
}

function projectCachedItem(
  item: RawItem,
  name: string,
  context: OfferContext,
  usedInTasks: { name: string }[],
  fleaMarket?: ItemsData["fleaMarket"]
): CachedItem {
  const { translations, traderNames } = context;
  const terms = context.flea;
  const roubleFlea = terms.currency === "RUB";
  const foreign = terms.currency === "RUB" ? null : terms.currency;
  const fleaBuyPrice = fleaAveragePrice(item, terms);
  const fleaSellPrice = fleaListing(item, terms);
  const canUseFlea = fleaSellPrice !== null;
  const buyFor = traderOffersOf(item, context).map(
    (offer): CachedVendorPrice => ({
      vendor: { name: offer.trader },
      priceRUB: offer.priceRUB,
      ...(offer.level === null ? {} : { minTraderLevel: offer.level }),
      ...(offer.taskUnlock ? { taskUnlock: offer.taskUnlock } : {}),
      ...(offer.preset ? { preset: offer.preset } : {}),
    })
  );
  const sellFor = projectTraderPrices(item.sellToTrader, traderNames);
  if (canUseFlea && fleaBuyPrice !== null) {
    if (roubleFlea) buyFor.push({ vendor: { name: "Flea Market" }, priceRUB: fleaBuyPrice });
    else if (foreign !== null && terms.rubPerUnit !== null) {
      // A buy costs the currency the flea trades in; bought from the mode's own traders, this many roubles.
      buyFor.push({ vendor: { name: "Flea Market" }, priceRUB: fleaRoubles(fleaBuyPrice, terms)!, price: fleaBuyPrice, currency: foreign });
    }
  }
  // A flea sale in another currency is never set against trader roubles: what the currency is worth
  // to a seller isn't in the data (traders don't buy it back), so it stays out of the sell offers and
  // bestSell, and pages show it beside them (foreignFlea).
  if (canUseFlea && fleaSellPrice !== null && roubleFlea) {
    sellFor.push({ vendor: { name: "Flea Market" }, priceRUB: fleaSellPrice });
  }
  return {
    id: item.id ?? "",
    normalizedName: item.normalizedName ?? "",
    name,
    shortName: translateNullable(item.shortName, translations),
    gridImageLink: safeAssetUrl(item.gridImageLink),
    wikiLink: safeHttpsUrl(item.wikiLink),
    // The fee formula sets the listing against the item's rouble base price; for a listing in another
    // currency the game's conversion isn't in the data, so no fee is given.
    fleaMarketFee: roubleFlea ? (finiteNumber(item.fleaMarketFee) ?? calculateFleaMarketFee(item, fleaMarket)) : null,
    width: positiveFiniteNumber(item.width) ?? 1,
    height: positiveFiniteNumber(item.height) ?? 1,
    changeLast48hPercent: finiteNumber(item.changeLast48hPercent),
    buyFor,
    sellFor,
    usedInTasks,
    fleaBanned: isFleaBanned(item),
    fleaMinLevel: finiteNumber(item.minLevelForFlea),
    ...(foreign !== null
      ? {
          foreignFlea: {
            currency: foreign,
            lowestListing: fleaSellPrice,
            avg24h: canUseFlea ? finiteNumber(item.avg24hPrice) : null,
            rubPerUnit: terms.rubPerUnit,
          },
        }
      : {}),
    ...(item.properties?.propertiesType === "ItemPropertiesWeapon"
      ? {
          weapon: {
            defaultWidth: positiveFiniteNumber(item.properties.defaultWidth),
            defaultHeight: positiveFiniteNumber(item.properties.defaultHeight),
          },
        }
      : {}),
  };
}

function projectTraderPrices(offers: RawTraderOffer[] | null | undefined, traderNames: Map<string, string>) {
  return (offers ?? []).flatMap((offer) => {
    const priceRUB = finiteNumber(offer.priceRUB);
    if (!offer.trader || priceRUB === null) return [];
    return [{ vendor: { name: traderNames.get(offer.trader) ?? offer.trader }, priceRUB }];
  });
}

function projectTask(
  task: RawTask,
  objectives: RawTaskObjective[],
  translations: TranslationDictionary,
  traderNames: Map<string, string>
): CachedTask {
  const faction = task.factionName && task.factionName !== "Any" ? task.factionName : null;
  return {
    name: translate(task.name, translations),
    minPlayerLevel: finiteNumber(task.minPlayerLevel) ?? 0,
    wikiLink: safeHttpsUrl(task.wikiLink),
    trader: { name: (task.trader && traderNames.get(task.trader)) || task.trader || "Unknown" },
    faction,
    objectives: objectives.map((objective) => ({
      description: translateNullable(objective.description, translations),
      type: objective.type ?? null,
      count: finiteNumber(objective.count),
      foundInRaid: typeof objective.foundInRaid === "boolean" ? objective.foundInRaid : null,
      optional: objective.optional === true,
      alternatives: Math.max(0, objectiveItemIds(objective).size - 1),
    })),
  };
}

function projectBarter(
  barter: RawBarter,
  itemById: Map<string, RawItem>,
  itemTranslations: TranslationDictionary,
  traderNames: Map<string, string>,
  taskById: Map<string, RawTask>,
  taskTranslations: TranslationDictionary
): CachedBarter {
  return {
    trader: {
      name: (barter.trader && traderNames.get(barter.trader)) || barter.trader || "Unknown",
    },
    level: finiteNumber(barter.minTraderLevel) ?? 0,
    taskUnlock: projectTaskUnlock(barter.taskUnlock, taskById, taskTranslations),
    requiredItems: projectContainedItems(barter.requiredItems, itemById, itemTranslations),
    rewardItems: projectContainedItems(
      barter.offeredItem ? [barter.offeredItem] : [],
      itemById,
      itemTranslations
    ),
  };
}

function projectCraft(
  craft: RawCraft,
  itemById: Map<string, RawItem>,
  itemTranslations: TranslationDictionary,
  stationNames: Map<string, string>,
  taskById: Map<string, RawTask>,
  taskTranslations: TranslationDictionary
): CachedCraft {
  return {
    station: {
      name: (craft.station && stationNames.get(craft.station)) || craft.station || "Unknown",
    },
    level: finiteNumber(craft.level) ?? 0,
    taskUnlock: projectTaskUnlock(craft.taskUnlock, taskById, taskTranslations),
    requiredItems: projectContainedItems(craft.requiredItems, itemById, itemTranslations, true),
    rewardItems: projectContainedItems(
      craft.productItem ? [craft.productItem] : [],
      itemById,
      itemTranslations
    ),
  };
}

function projectTaskUnlock(
  taskId: string | null | undefined,
  taskById: Map<string, RawTask>,
  translations: TranslationDictionary
) {
  if (!taskId) return null;
  const task = taskById.get(taskId);
  if (!task) return null;
  return {
    name: translate(task.name, translations),
    wikiLink: safeHttpsUrl(task.wikiLink),
  };
}

function projectContainedItems(
  entries: RawContainedItem[] | null | undefined,
  itemById: Map<string, RawItem>,
  translations: TranslationDictionary,
  markTools = false
): CachedContainedItem[] {
  return (entries ?? []).flatMap((entry) => {
    if (!entry.item) return [];
    const item = itemById.get(entry.item);
    return [
      {
        item: {
          name: item ? translate(item.name, translations) : entry.item,
          normalizedName: item?.normalizedName ?? null,
        },
        quantity: finiteNumber(entry.count) ?? 0,
        ...(markTools && entry.attributes?.tool === true ? { tool: true } : {}),
      },
    ];
  });
}

function indexTasksByItem(tasks: RawTask[]) {
  const index = new Map<string, TaskItemUse[]>();
  for (const task of tasks) {
    const objectivesByItem = new Map<string, RawTaskObjective[]>();
    for (const objective of task.objectives ?? []) {
      for (const itemId of objectiveItemIds(objective)) {
        const objectives = objectivesByItem.get(itemId) ?? [];
        objectives.push(objective);
        objectivesByItem.set(itemId, objectives);
      }
    }
    for (const [itemId, objectives] of objectivesByItem) {
      const matches = index.get(itemId) ?? [];
      matches.push({ task, objectives });
      index.set(itemId, matches);
    }
  }
  return index;
}

/** Item IDs an objective specifically needs; empty for objectives any item satisfies. */
function objectiveItemIds(objective: RawTaskObjective) {
  const itemIds = new Set<string>();
  collectItemIds(objective.item, itemIds);
  collectItemIds(objective.items, itemIds);
  collectItemIds(objective.markerItem, itemIds);
  collectItemIds(objective.containsOne, itemIds);
  collectItemIds(objective.containsAll, itemIds);
  collectItemIds(objective.wearing, itemIds);
  collectItemIds(objective.usingWeapon, itemIds);
  collectItemIds(objective.usingWeaponMods, itemIds);
  return itemIds.size > MAX_ITEM_SPECIFIC_OBJECTIVE_IDS ? new Set<string>() : itemIds;
}

function collectItemIds(value: unknown, ids: Set<string>) {
  const pending = [value];
  let visited = 0;
  while (pending.length > 0 && visited < MAX_OBJECTIVE_NODES) {
    const current = pending.pop();
    visited += 1;
    if (typeof current === "string") {
      ids.add(current);
    } else if (Array.isArray(current)) {
      pending.push(...current);
    } else if (isRecord(current)) {
      if (typeof current.id === "string") ids.add(current.id);
      if (typeof current.item === "string") ids.add(current.item);
      pending.push(...Object.values(current));
    }
  }
}

const DOGTAG_IDS = new Set([
  "59f32bb586f774757e1e8442",
  "59f32c3b86f77472a31742f0",
  "5b9b9020e7ef6f5716480215",
]);
const BOTH_DOGTAGS_ID = "5b9b9020e7ef6f5716480215";

function relatedBarters(index: Map<string, RawBarter[]>, requestedId: string) {
  const ids = new Set([requestedId]);
  if (DOGTAG_IDS.has(requestedId)) ids.add(BOTH_DOGTAGS_ID);
  if (requestedId === BOTH_DOGTAGS_ID) {
    for (const id of DOGTAG_IDS) ids.add(id);
  }
  const result = new Set<RawBarter>();
  for (const id of ids) {
    for (const barter of index.get(id) ?? []) result.add(barter);
  }
  return Array.from(result);
}

function projectBuildItem(item: RawItem, context: OfferContext): BuildItemData {
  const { itemById, translations } = context;
  const properties = item.properties;
  const isWeapon = properties?.propertiesType === "ItemPropertiesWeapon";
  return {
    id: item.id ?? "",
    name: translate(item.name, translations),
    shortName: translate(item.shortName, translations) || translate(item.name, translations),
    gridImageLink: safeAssetUrl(item.gridImageLink),
    weight: finiteNumber(item.weight) ?? 0,
    ...traderDetails(item, context),
    ...fleaCost(item, context),
    ergonomics: finiteNumber(properties?.ergonomics) ?? 0,
    recoilModifier: isWeapon ? 0 : finiteNumber(properties?.recoilModifier) ?? 0,
    recoilVertical: isWeapon ? finiteNumber(properties?.recoilVertical) : null,
    recoilHorizontal: isWeapon ? finiteNumber(properties?.recoilHorizontal) : null,
    isWeapon,
    caliber: properties?.caliber ?? null,
    fireRate: finiteNumber(properties?.fireRate),
    fireModes: (properties?.fireModes ?? []).map((mode) => translate(mode, translations)),
    defaultAmmoName:
      (properties?.defaultAmmo &&
        translate(itemById.get(properties.defaultAmmo)?.name, translations)) ||
      null,
    defaultPresetId: properties?.defaultPreset ?? null,
    presets: (properties?.presets ?? []).flatMap((id) => {
      const preset = itemById.get(id);
      return preset ? [{ id, name: translate(preset.name, translations) }] : [];
    }),
    conflictingItemIds: item.conflictingItems ?? [],
    conflictingSlotIds: item.conflictingSlotIds ?? [],
    slots: projectSlots(properties?.slots, translations),
    allowedAmmoIds: (properties?.allowedAmmo ?? []).filter((id) => byIdHasAmmo(itemById, id)),
    ...gunBuilderExtras(item, context),
    capacity:
      properties?.propertiesType === "ItemPropertiesMagazine" ? positiveFiniteNumber(properties.capacity) : null,
    sight: sightKind(item, translate(item.name, translations)),
    ...sightingRangeOf(properties),
  };
}

function sightingRangeOf(properties: RawItemProperties | null | undefined): { sightingRange?: number } {
  const range = positiveFiniteNumber(properties?.sightingRange);
  return range === null ? {} : { sightingRange: range };
}

// tarkov.dev item category for iron sights; other items with scope properties are optics.
const IRON_SIGHT_CATEGORY = "55818ac54bdc2d5b648b456e";

function sightKind(item: RawItem, name: string): SightKind | null {
  if (item.properties?.propertiesType === "ItemPropertiesScope") {
    return item.categories?.includes(IRON_SIGHT_CATEGORY) ? "iron" : "optic";
  }
  // Gas blocks, barrels, and handguards with a front sight built in.
  if (/\bfront sight\b/i.test(name)) return "front";
  // Rails with both iron sights built in, such as the HK G36 optic rail with flip-up sights.
  return /\bflip-up sights\b/i.test(name) ? "iron" : null;
}

function defaultPresetOf(item: RawItem, context: OfferContext) {
  const id = item.types?.includes("gun") ? item.properties?.defaultPreset : null;
  const preset = id ? context.itemById.get(id) : undefined;
  return preset ? { item: preset, name: translate(preset.name, context.translations) || id! } : null;
}

function ownTraderOffers(item: RawItem, context: OfferContext): TraderOffer[] {
  return (item.buyFromTrader ?? []).flatMap((offer) => {
    const priceRUB = finiteNumber(offer.priceRUB);
    if (!offer.trader || priceRUB === null || priceRUB <= 0) return [];
    const taskUnlock = context.taskUnlock(offer.taskUnlock);
    return [
      {
        trader: context.traderNames.get(offer.trader) ?? offer.trader,
        priceRUB,
        level: traderLoyaltyLevel(offer),
        ...(taskUnlock ? { taskUnlock } : {}),
      },
    ];
  });
}

// Traders often sell weapons only as their default preset.
function traderOffersOf(item: RawItem, context: OfferContext): TraderOffer[] {
  const preset = defaultPresetOf(item, context);
  return [
    ...ownTraderOffers(item, context),
    ...(preset ? ownTraderOffers(preset.item, context).map((offer) => ({ ...offer, preset: preset.name })) : []),
  ].sort((a, b) => a.priceRUB - b.priceRUB);
}

const EVERY_SOURCE = { traders: true, flea: true };

// Prices are per reward item; an unpriced input makes the price null.
function barterOffersOf(item: RawItem, context: OfferContext, withInputs = false): BarterOffer[] {
  const index = context.bartersByReward;
  if (!index || !item.id) return [];
  const preset = defaultPresetOf(item, context);
  const barters = [
    ...(index.get(item.id) ?? []).map((barter) => ({ barter, preset: undefined })),
    ...(preset?.item.id ? (index.get(preset.item.id) ?? []).map((barter) => ({ barter, preset: preset.name })) : []),
  ];
  return barters
    .flatMap(({ barter, preset }) => {
      if (!barter.trader) return [];
      const requiredItems = (barter.requiredItems ?? []).flatMap((entry) => {
        if (!entry.item) return [];
        const required = context.itemById.get(entry.item);
        return [
          {
            name: (required && translate(required.name, context.translations)) || entry.item,
            count: finiteNumber(entry.count) ?? 0,
            traderOffers: required ? ownTraderOffers(required, context).sort((a, b) => a.priceRUB - b.priceRUB) : [],
            ...(required ? fleaCost(required, context) : { fleaPriceRUB: null }),
          },
        ];
      });
      const taskUnlock = context.taskUnlock(barter.taskUnlock);
      const offer: BarterOffer = {
        trader: context.traderNames.get(barter.trader) ?? barter.trader,
        priceRUB: null,
        level: traderLoyaltyLevel(barter),
        ...(taskUnlock ? { taskUnlock } : {}),
        ...(preset ? { preset } : {}),
        requiredItems,
        count: positiveFiniteNumber(barter.offeredItem?.count) ?? 1,
      };
      offer.priceRUB = barterCost(offer, EVERY_SOURCE, null);
      if (!withInputs) offer.requiredItems = requiredItems.map(({ name, count }) => ({ name, count }));
      return [offer];
    })
    .sort((a, b) => (a.priceRUB ?? Number.POSITIVE_INFINITY) - (b.priceRUB ?? Number.POSITIVE_INFINITY));
}

function gunBuilderExtras(item: RawItem, context: OfferContext) {
  const extras = { traderOffers: traderOffersOf(item, context), fleaBanned: isFleaBanned(item) };
  if (!context.bartersByReward) return extras;
  const barterOffers = barterOffersOf(item, context, true);
  return { ...extras, barterOffers, barterPriceRUB: barterOffers[0]?.priceRUB ?? null };
}

function byIdHasAmmo(itemById: Map<string, RawItem>, id: string) {
  return itemById.get(id)?.properties?.propertiesType === "ItemPropertiesAmmo";
}

function projectAmmoItem(item: RawItem, context: OfferContext): AmmoItemData {
  const { translations } = context;
  const properties = item.properties;
  return {
    id: item.id ?? "",
    ...traderDetails(item, context),
    normalizedName: item.normalizedName ?? "",
    name: translate(item.name, translations),
    shortName: translate(item.shortName, translations) || translate(item.name, translations),
    gridImageLink: safeAssetUrl(item.gridImageLink),
    caliber: properties?.caliber ?? null,
    damage: finiteNumber(properties?.damage) ?? 0,
    penetrationPower: finiteNumber(properties?.penetrationPower) ?? 0,
    armorDamage: finiteNumber(properties?.armorDamage) ?? 0,
    fragmentationChance: finiteNumber(properties?.fragmentationChance) ?? 0,
    projectileCount: positiveFiniteNumber(properties?.projectileCount) ?? 1,
    initialSpeed: finiteNumber(properties?.initialSpeed),
    recoilModifier: finiteNumber(properties?.recoilModifier) ?? 0,
    accuracyModifier: finiteNumber(properties?.accuracyModifier) ?? 0,
    ...fleaCost(item, context),
    ...gunBuilderExtras(item, context),
  };
}

function projectPickItem(item: RawItem, context: OfferContext): PickItemData {
  const { translations } = context;
  return {
    id: item.id ?? "",
    name: translate(item.name, translations),
    shortName: translate(item.shortName, translations) || translate(item.name, translations),
    gridImageLink: safeAssetUrl(item.gridImageLink),
    weight: finiteNumber(item.weight) ?? 0,
    ...traderDetails(item, context),
    ...fleaCost(item, context),
    ergonomics: finiteNumber(item.properties?.ergonomics) ?? 0,
    recoilModifier: finiteNumber(item.properties?.recoilModifier) ?? 0,
    conflictingItemIds: item.conflictingItems ?? [],
    conflictingSlotIds: item.conflictingSlotIds ?? [],
  };
}

function projectSlots(
  slots: RawSlot[] | null | undefined,
  translations: TranslationDictionary
): ModSlotDef[] {
  return (slots ?? []).flatMap((slot) => {
    if (!slot.id) return [];
    return [
      {
        id: slot.id,
        name: translate(slot.name, translations) || slot.nameId || slot.id,
        nameId: slot.nameId ?? slot.id,
        required: Boolean(slot.required),
        allowedItemIds: slot.filters?.allowedItems ?? [],
      },
    ];
  });
}

function traderDetails(item: RawItem, context: OfferContext) {
  const [best] = traderOffersOf(item, context);
  return {
    normalizedName: item.normalizedName ?? "",
    traderPriceRUB: best?.priceRUB ?? null,
    traderName: best?.trader ?? null,
    traderLevel: best?.level ?? null,
    ...(best?.taskUnlock ? { traderTask: best.taskUnlock.name } : {}),
  };
}

/**
 * The one test for flea eligibility: tarkov.dev's noFlea type. Item pages, price lists, and
 * the gun builder all read it from here, so they never disagree about a ban.
 */
function isFleaBanned(item: RawItem) {
  return Boolean(item.types?.includes("noFlea"));
}

/**
 * The 24-hour flea average (or the lowest listing without one), in the currency the mode's flea
 * trades in; null when the item can't be traded there or the currency isn't known.
 */
function fleaAveragePrice(item: RawItem, terms: FleaTerms) {
  if (isFleaBanned(item) || terms.currency === null) return null;
  return finiteNumber(item.avg24hPrice) ?? finiteNumber(item.lastLowPrice);
}

/** The lowest flea listing, in the flea's currency; null when the item can't be traded there or the currency isn't known. */
function fleaListing(item: RawItem, terms: FleaTerms) {
  return isFleaBanned(item) || terms.currency === null ? null : finiteNumber(item.lastLowPrice);
}

/**
 * The gun builder's and barters' flea price: fleaPriceRUB in roubles, converted at the mode's trader
 * rate when the flea trades in another currency (null without a rate), and fleaForeign, the price
 * in that currency, for the pages and tools to show.
 */
function fleaCost(item: RawItem, context: OfferContext): { fleaPriceRUB: number | null; fleaForeign?: ForeignFleaPrice } {
  const terms = context.flea;
  const price = fleaAveragePrice(item, terms);
  const fleaPriceRUB = fleaRoubles(price, terms);
  if (price === null || fleaPriceRUB === null || terms.currency === "RUB" || terms.currency === null || terms.rubPerUnit === null) return { fleaPriceRUB };
  return { fleaPriceRUB, fleaForeign: { amount: price, currency: terms.currency, rubPerUnit: terms.rubPerUnit } };
}

/** A trader offer's loyalty level, 1 to 10, or null when tarkov.dev gives none or an odd value. */
function traderLoyaltyLevel(offer: { minTraderLevel?: number | null }) {
  const level = finiteNumber(offer.minTraderLevel);
  return level !== null && Number.isInteger(level) && level >= 1 && level <= 10 ? level : null;
}

const EXTRACT_FACTIONS: ExtractFaction[] = ["pmc", "scav", "shared"];

function projectMap(
  key: string,
  raw: RawMap,
  translations: TranslationDictionary,
  lootContainerById: Dictionary<RawNamedEntity>,
  stationaryWeaponById: Dictionary<RawNamedEntity>,
  itemNames: Map<string, string>,
  itemById: Map<string, RawItem>,
  mobs: Record<string, unknown>,
  /** A map's English name by its id, when tarkov.dev has one. */
  mapNameOf: (id: string) => string | undefined
): MapDetails {
  const spawns: MapSpawn[] = [];
  const untar = untarSpawnPoints(raw.bosses ?? [], raw.spawns ?? []);
  for (const spawn of raw.spawns ?? []) {
    if (!spawn.position) continue;
    const kind = spawnKind(spawn.sides, spawn.categories);
    const troops = untar.get(spawn);
    const zoneLabel = spawn.zoneName ? translations[spawn.zoneName] : undefined;
    const point = { zoneName: spawn.zoneName ?? null, ...(zoneLabel ? { zoneLabel } : {}), position: spawn.position };
    if (kind && !(troops && kind === "boss")) spawns.push({ ...point, kind });
    // UN troops are in the boss layer, beside whatever else spawns at the point.
    if (troops) spawns.push({ ...point, kind: "boss", mobs: troops });
  }

  return {
    key,
    players: raw.players ?? null,
    raidDuration: finiteNumber(raw.raidDuration),
    coordinateToCardinalRotation: finiteNumber(raw.coordinateToCardinalRotation),
    wiki: safeHttpsUrl(raw.wiki),
    accessKeys: (Array.isArray(raw.accessKeys) ? raw.accessKeys : []).flatMap((id: unknown) => {
      if (typeof id !== "string" || !isShortString(id)) return [];
      const name = itemNames.get(id);
      return name ? [{ name, normalizedName: itemById.get(id)?.normalizedName ?? null }] : [];
    }),
    extracts: (raw.extracts ?? []).flatMap((extract) => {
      if (!extract.position || !extract.id) return [];
      return [
        {
          id: extract.id,
          name: translate(extract.name, translations) || "Extract",
          faction: EXTRACT_FACTIONS.includes(extract.faction as ExtractFaction)
            ? (extract.faction as ExtractFaction)
            : "shared",
          position: extract.position,
          outline: extract.outline ?? [],
          top: finiteNumber(extract.top),
          bottom: finiteNumber(extract.bottom),
          transferItem: projectTransferItem(extract.transferItem, itemNames, itemById),
        },
      ];
    }),
    transits: (raw.transits ?? []).flatMap((transit) => {
      if (!transit.position || !transit.id) return [];
      return [
        {
          id: transit.id,
          description: transitName(transit, translations, mapNameOf),
          position: transit.position,
          outline: transit.outline ?? [],
          top: finiteNumber(transit.top),
          bottom: finiteNumber(transit.bottom),
          conditions: translate(transit.conditions, translations) || null,
        },
      ];
    }),
    spawns,
    locks: (raw.locks ?? []).flatMap((lock) =>
      lock.position
        ? [
            {
              lockType: lock.lockType ?? "door",
              needsPower: Boolean(lock.needsPower),
              position: lock.position,
              keyName: (lock.key && itemNames.get(lock.key)) || null,
              keyNormalizedName: (lock.key && itemById.get(lock.key)?.normalizedName) || null,
            },
          ]
        : []
    ),
    hazards: (raw.hazards ?? []).flatMap((hazard) =>
      hazard.position
        ? [
            {
              name: translate(hazard.name, translations) || "Hazard",
              hazardType: hazard.hazardType ?? null,
              position: hazard.position,
              outline: hazard.outline ?? [],
              top: finiteNumber(hazard.top),
              bottom: finiteNumber(hazard.bottom),
            },
          ]
        : []
    ),
    lootContainers: (raw.lootContainers ?? []).flatMap((container) => {
      if (!container.position || !container.lootContainer) return [];
      const type = lootContainerById[container.lootContainer];
      const normalizedName = type?.normalizedName ?? container.lootContainer;
      return [
        {
          typeId: normalizedName,
          typeName: translate(type?.name, translations) || normalizedName,
          position: container.position,
        },
      ];
    }),
    switches: (raw.switches ?? []).flatMap((mapSwitch) =>
      mapSwitch.position && mapSwitch.id
        ? [
            {
              id: mapSwitch.id,
              name: translateNullable(mapSwitch.name, translations),
              position: mapSwitch.position,
              ...projectSwitchLinks(mapSwitch),
            },
          ]
        : []
    ),
    stationaryWeapons: (raw.stationaryWeapons ?? []).flatMap((weapon) => {
      if (!weapon.position || !weapon.stationaryWeapon) return [];
      const type = stationaryWeaponById[weapon.stationaryWeapon];
      return [
        {
          name: translate(type?.name, translations) || "Stationary weapon",
          position: weapon.position,
        },
      ];
    }),
    bosses: projectBosses(raw.bosses ?? [], translations, mobs),
  };
}

/** What a switch does to other switches (tarkov.dev's activates and activatedBy), by switch id. */
function projectSwitchLinks(mapSwitch: { activatedBy?: unknown; activates?: unknown }) {
  const activates = (Array.isArray(mapSwitch.activates) ? mapSwitch.activates : []).flatMap((entry: unknown) => {
    if (!isRecord(entry) || !isShortString(entry.operation) || !isShortString(entry.switch)) return [];
    return [{ operation: entry.operation, switchId: entry.switch }];
  });
  return {
    ...(activates.length ? { activates } : {}),
    ...(isShortString(mapSwitch.activatedBy) ? { activatedBy: mapSwitch.activatedBy } : {}),
  };
}

function projectTransferItem(
  value: { item?: unknown; count?: unknown } | null | undefined,
  itemNames: Map<string, string>,
  itemById: Map<string, RawItem>
) {
  if (!value || typeof value.item !== "string") return null;
  const count = finiteNumber(value.count);
  return {
    name: itemNames.get(value.item) ?? value.item,
    count: count ?? 1,
    normalizedName: itemById.get(value.item)?.normalizedName ?? null,
  };
}

/**
 * A transit's English name. tarkov.dev sometimes lists a new transit before translating it, its code
 * coming back as itself (Woods' "tr_woods_eol_01_DESC"); then it is named after the map it leads to,
 * as translated transits are ("Transit to End of the Line").
 */
function transitName(
  transit: NonNullable<RawMap["transits"]>[number],
  translations: TranslationDictionary,
  mapNameOf: (id: string) => string | undefined
) {
  const code = transit.description;
  const translated = code && Object.hasOwn(translations, code) ? translations[code] : undefined;
  if (translated && translated !== code) return translated;
  const destination = typeof transit.map === "string" ? mapNameOf(transit.map) : undefined;
  if (destination) return `Transit to ${destination}`;
  return code || "Transit";
}

const MAX_BOSS_LOCATIONS = 20;

export { readableMobName };

/** Boss spawns with translated names; entries in an unexpected shape are skipped. */
function projectBosses(
  bosses: Record<string, unknown>[],
  translations: TranslationDictionary,
  mobs: Record<string, unknown>
): MapBoss[] {
  return bosses.flatMap((boss): MapBoss[] => {
    const mobId = typeof boss.mob === "string" ? boss.mob : null;
    const spawnChance = finiteNumber(boss.spawnChance);
    if (!mobId || spawnChance === null) return [];
    const mob = mobs[mobId];
    const mobName = isRecord(mob) && typeof mob.name === "string" ? mob.name : mobId;
    const locations = (Array.isArray(boss.spawnLocations) ? boss.spawnLocations : [])
      .slice(0, MAX_BOSS_LOCATIONS)
      .flatMap((location) => {
        if (!isRecord(location) || typeof location.name !== "string") return [];
        return [
          {
            zone: location.name,
            name: translate(location.name, translations),
            chance: finiteNumber(location.chance) ?? 0,
          },
        ];
      });
    const escorts = (Array.isArray(boss.escorts) ? boss.escorts : []).reduce<number>((total, escort) => {
      if (!isRecord(escort) || !Array.isArray(escort.amount)) return total;
      const counts = escort.amount.map((amount) => (isRecord(amount) ? finiteNumber(amount.count) ?? 0 : 0));
      return total + Math.max(0, ...counts);
    }, 0);
    const escortKinds: { mob: string; name: string }[] = [];
    for (const escort of Array.isArray(boss.escorts) ? boss.escorts : []) {
      if (!isRecord(escort) || typeof escort.mob !== "string" || !isShortString(escort.mob)) continue;
      if (escortKinds.some((kind) => kind.mob === escort.mob)) continue;
      const escortMob = mobs[escort.mob];
      const escortName = isRecord(escortMob) && typeof escortMob.name === "string" ? escortMob.name : escort.mob;
      escortKinds.push({ mob: escort.mob, name: readableMobName(translate(escortName, translations)) });
    }
    const spawnTime = finiteNumber(boss.spawnTime);
    return [
      {
        name: readableMobName(translate(mobName, translations)),
        spawnChance,
        locations,
        escorts,
        ...(escortKinds.length ? { escortKinds } : {}),
        spawnTimeSeconds: spawnTime !== null && spawnTime >= 0 ? spawnTime : null,
        trigger: typeof boss.spawnTrigger === "string" && isShortString(boss.spawnTrigger) ? boss.spawnTrigger : null,
      },
    ];
  });
}

function spawnKind(
  sides: string[] | null | undefined,
  categories: string[] | null | undefined
): SpawnKind | null {
  const categorySet = categories ?? [];
  if (categorySet.includes("boss")) return "boss";
  if (categorySet.includes("sniper")) return "sniper";
  if (
    categorySet.includes("player") &&
    (sides ?? []).some((side) => side === "pmc" || side === "all")
  ) {
    return "pmc";
  }
  if (categorySet.includes("botpmc")) return "raider";
  if (categorySet.includes("bot") || categorySet.includes("all")) return "scav";
  return null;
}

function translate(value: string | null | undefined, translations: TranslationDictionary) {
  if (!value) return "";
  return translations[value] ?? value;
}

function translateNullable(
  value: string | null | undefined,
  translations: TranslationDictionary
) {
  if (value === null || value === undefined) return null;
  return translate(value, translations);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positiveFiniteNumber(value: unknown): number | null {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeAssetUrl(value: unknown): string | null {
  const safe = safeHttpsUrl(value);
  if (!safe) return null;
  return new URL(safe).hostname === "assets.tarkov.dev" ? safe : null;
}

function calculateFleaMarketFee(
  item: RawItem,
  fleaMarket: ItemsData["fleaMarket"]
): number | null {
  if (isFleaBanned(item)) return null;
  const basePrice = finiteNumber(item.basePrice);
  const listingPrice = finiteNumber(item.lastLowPrice) ?? basePrice;
  const offerRate = finiteNumber(fleaMarket?.sellOfferFeeRate);
  const requirementRate = finiteNumber(fleaMarket?.sellRequirementFeeRate);
  if (
    basePrice === null ||
    basePrice <= 0 ||
    listingPrice === null ||
    listingPrice <= 0 ||
    offerRate === null ||
    requirementRate === null
  ) {
    return null;
  }

  let offerExponent = Math.log10(basePrice / listingPrice);
  if (listingPrice < basePrice) offerExponent = Math.pow(offerExponent, 1.08);
  let requirementExponent = Math.log10(listingPrice / basePrice);
  if (listingPrice >= basePrice) {
    requirementExponent = Math.pow(requirementExponent, 1.08);
  }
  const fee =
    basePrice * offerRate * Math.pow(4, offerExponent) +
    listingPrice * requirementRate * Math.pow(4, requirementExponent);
  return Math.round(
    Math.min(Number.MAX_SAFE_INTEGER, Math.max(Number.MIN_SAFE_INTEGER, fee))
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TarkovRequestError("Variables must be an object.");
  }
  return value as Record<string, unknown>;
}

function readGameMode(input: Record<string, unknown>): GameMode {
  if (isGameMode(input.gameMode)) return input.gameMode;
  throw new TarkovRequestError(`gameMode must be ${GAME_MODES.join(", ")}.`);
}

function readString(value: unknown, name: string, maxLength: number) {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new TarkovRequestError(`${name} must be a non-empty string.`);
  }
  return value;
}

function readStringList(value: unknown, name: string, maxItems: number) {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new TarkovRequestError(`${name} must be an array with at most ${maxItems} entries.`);
  }
  const strings = value.map((entry) => readString(entry, name, 500));
  return Array.from(new Set(strings));
}

/** Waits until no refresh is running, including ones started while waiting. For tests. */
export async function settleTarkovRefreshes() {
  for (;;) {
    const running = [
      ...[...resourceCache.values()].flatMap((entry) => (isRefreshing(entry) ? [entry.refresh!.load!.promise] : [])),
      ...priceFeedRefreshes(),
    ];
    if (running.length === 0) return;
    await Promise.allSettled(running);
  }
}

export function clearTarkovResourceCache() {
  clearPriceFeedCache();
  resourceCache.clear();
  memoCache.clear();
  derivedCopies.clear();
  clearItemIndexCache();
  clearMapLookupCache();
}

export async function listItemSlugs(gameMode: GameMode = "regular") {
  const context = await loadItems(gameMode);
  return memo(`${gameMode}/slugs`, [context], () => listedSlugs(context));
}

function listedSlugs(context: ItemsContext) {
  return Array.from(context.bySlug.keys()).filter((slug) => /^[a-z0-9][a-z0-9-]*$/.test(slug));
}

export interface ItemPageIndex {
  /** Every item page: its indexing and when tarkov.dev last updated its data (null when unknown). */
  pages: Map<string, { indexing: ItemIndexing; updated: string | null }>;
  /** When tarkov.dev last published the items data, as an ISO time; null when unknown. */
  publishedAt: string | null;
}

/** Each item page's indexing (see itemIndexing), for the sitemap and the item page's metadata. */
export async function getItemPageIndex(gameMode: GameMode = "regular"): Promise<ItemPageIndex> {
  const context = await loadItems(gameMode);
  const pages = memo(`${gameMode}/item-page-index`, [context], () => {
    const slugs = new Set(listedSlugs(context));
    const items = context.items.flatMap((item): IndexableItem[] =>
      item.id && item.normalizedName && slugs.has(item.normalizedName)
        ? [
            {
              id: item.id,
              slug: item.normalizedName,
              name: translate(item.name, context.translations),
              types: item.types ?? [],
              baseItemId: item.properties?.baseItem ?? null,
              tradeable: !(item.types ?? []).includes("noFlea"),
              basePrice: finiteNumber(item.basePrice),
            },
          ]
        : []
    );
    const indexing = itemIndexing(items);
    return new Map(
      items.map((item) => {
        const updated = context.byId.get(item.id)?.updated;
        return [item.slug, { indexing: indexing.get(item.slug)!, updated: isoTime(updated) }] as const;
      })
    );
  });
  return { pages, publishedAt: pricesPublishedAt(gameMode) };
}

/** When tarkov.dev last published the mode's items data, as an ISO time; null when unknown. Loads no translations or index. */
export async function itemsPublishedAt(gameMode: GameMode) {
  await loadPricedItems(gameMode);
  return pricesPublishedAt(gameMode);
}

/** When tarkov.dev published the items data behind the newest prices this instance holds: the feed's, or the items copy's. */
function pricesPublishedAt(gameMode: GameMode) {
  const entry = resourceCache.get(`${gameMode}/items`);
  const feed = latestPriceFeed(gameMode);
  return isoTime(feed && feed.fetchedAt > (entry?.fetchedAt ?? 0) ? feed.lastModified : entry?.lastModified);
}

// The origin reads the items file with this freshness for the feed, waiting for a due refresh rather
// than serving the copy meanwhile, so prices reach instances a minute or two after tarkov.dev's.
const PRICE_FEED_ITEMS_POLICY: ResourcePolicy = { ...RESOURCE_POLICIES.items, freshMs: MINUTE_MS, revalidateMs: MINUTE_MS };

/**
 * The price feed (the price.feed operation): every item's prices from the items file, with when this
 * instance last confirmed that file with tarkov.dev. Reads the file itself, never the feed.
 */
async function getPriceFeed(gameMode: GameMode): Promise<PriceFeedWire> {
  const key = `${gameMode}/items`;
  const envelope = await loadResource<ItemsData>(gameMode, "items", PRICE_FEED_ITEMS_POLICY);
  const entry = resourceCache.get(key)!;
  const copy = operationContext.getStore()?.used.get(key);
  const current = entry.value === envelope;
  const rows = memo(`${gameMode}/price-rows`, [envelope], () => projectPriceRows(Object.values(envelope.data.items ?? {}), envelope.data.fleaMarket?.allowedCurrencies));
  const fetchedAt = copy?.fetchedAt ?? entry.fetchedAt;
  return {
    format: PRICE_FEED_FORMAT,
    gameMode,
    version: priceVersionOf(current ? entry.lastModified : null, fetchedAt),
    nextCheckAt: null,
    fetchedAt,
    source: copy?.source ?? entry.source ?? "tarkov.dev",
    stale: (copy?.stale ?? false) || entry.failedAt !== undefined,
    etag: (current && entry.etag) || null,
    lastModified: (current && entry.lastModified) || null,
    ...rows,
  };
}

/** An ISO time from tarkov.dev's ISO times or an HTTP date; null for anything else. */
function isoTime(value: string | null | undefined) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}


/** Validators for a conditional request: the ETag and Last-Modified of the copy held. */
export interface Validators {
  etag?: string;
  lastModified?: string;
}

export type PriceRowsCheck =
  | { notModified: true; date: number | null }
  | { notModified: false; date: number | null; etag: string | null; lastModified: string | null; rows: PriceFeedRows };

/**
 * The refresher's price check (data-refresh-do.ts): asks tarkov.dev for the mode's items file with
 * the validators of the feed it holds. A new file is projected to price rows and dropped; the items
 * file is never kept.
 */
export async function fetchPriceRows(gameMode: GameMode, validators?: Validators): Promise<PriceRowsCheck> {
  const conditional = validators?.etag || validators?.lastModified ? validators : undefined;
  const fetched = await fetchWithRetries(gameMode, "items", UPSTREAM_ATTEMPTS, conditional);
  if (fetched.notModified) return { notModified: true, date: fetched.date };
  const envelope = fetched.value as UpstreamEnvelope<ItemsData>;
  return {
    notModified: false,
    date: fetched.date,
    etag: fetched.etag ?? null,
    lastModified: fetched.lastModified ?? null,
    rows: projectPriceRows(Object.values(envelope.data.items ?? {}), envelope.data.fleaMarket?.allowedCurrencies),
  };
}

/** Datasets kept in the shared store, which the refresher keeps fresh for every instance. */
export const SHARED_RESOURCES = (Object.keys(RESOURCE_POLICIES) as Resource[]).filter((resource) => RESOURCE_POLICIES[resource].shared);
export type SharedResource = (typeof SHARED_RESOURCES)[number];

export function isSharedResource(value: unknown): value is SharedResource {
  return typeof value === "string" && (SHARED_RESOURCES as string[]).includes(value);
}

/** How often the refresher checks a shared dataset with tarkov.dev, at most, while it is asked for. */
export const SHARED_REFRESH_MS = RESOURCE_POLICIES.maps.freshMs;

export type SharedDatasetCheck =
  | { notModified: true; date: number | null }
  | { notModified: false; date: number | null; etag: string | null; lastModified: string | null; version: string };

/**
 * The refresher's dataset check: asks tarkov.dev for the dataset with the validators of the shared
 * copy. A new copy is validated, stamped as such (validation-stamp.ts) and written to the shared
 * store under its version; a 304 writes nothing.
 */
export async function fetchSharedDataset(
  gameMode: GameMode,
  resource: SharedResource,
  validators: Validators | undefined,
  store: Pick<SharedStore, "put">
): Promise<SharedDatasetCheck> {
  const conditional = validators?.etag || validators?.lastModified ? validators : undefined;
  const fetched = await fetchWithRetries(gameMode, resource, UPSTREAM_ATTEMPTS, conditional);
  if (fetched.notModified) return { notModified: true, date: fetched.date };
  const version = fetched.etag ?? fetched.lastModified;
  if (!version) throw new TarkovUpstreamError(`Tarkov.dev sent ${resource} without an ETag or Last-Modified.`, undefined, undefined, true);
  // fetchResource checked it; the stamp lets instances on this build skip checking it again.
  const text = JSON.stringify({ ...fetched.value, [SHARED_STAMP_FIELD]: validationStampOf() });
  if (text.length > SHARED_MAX_CHARS) throw new TarkovUpstreamError(`${resource} is too large for the shared store.`, undefined, undefined, true);
  await store.put(`${sharedKey(gameMode, resource)}:body:${version}`, text, { expirationTtl: SHARED_BODY_TTL_SECONDS });
  return { notModified: false, date: fetched.date, etag: fetched.etag ?? null, lastModified: fetched.lastModified ?? null, version };
}
