import type {
  CachedBarter,
  CachedContainedItem,
  CachedCraft,
  CachedItem,
  CachedTask,
  CachedTaskObjective,
  ComposedItem,
  ItemUses,
} from "@/app/lib/cache/types";
import type { BarterOffer, TaskUnlock } from "@/app/lib/types/gunBuilder";
import { FLEA_MARKET, LOOT_ONLY, NO_FLEA_PRICE, bestSell, fleaPrices, foreignFleaNote } from "@/app/lib/item-price";
import { fleaRoubles, type ForeignCurrency } from "@/app/lib/prices/flea-currency";
import { summarizeNeeds, taskNeed } from "@/app/lib/item-needs";
import { questStates } from "@/app/lib/quests/availability";
import { questGraph } from "@/app/lib/quests/graph";
import { itemsNeeded, stillToDo, type NeededItem } from "@/app/lib/quests/items-needed";
import type { QuestList, QuestProgress } from "@/app/lib/quests/types";
import type { GameMode } from "@/components/game-mode/mode";
import { round, type ToolContext } from "./context";
import { itemUrl } from "./sources";

// How item results describe prices, tasks, barters, and crafts.

function containedText(entries: CachedContainedItem[]) {
  return entries.map((entry) => `${entry.quantity}× ${entry.item.name}${entry.tool ? " (tool, kept)" : ""}`);
}

/** Objective types whose count is a number of items. */
const ITEM_COUNT_OBJECTIVES = new Set(["giveItem", "findItem", "plantItem", "sellItem", "mark"]);

/** The objective's text with how many of the item it takes, so "Hand over the item" says which and how many. */
function objectiveText(objective: CachedTaskObjective, item: Pick<CachedItem, "name" | "shortName">) {
  const description = objective.description ?? "";
  const details: string[] = [];
  const count = objective.count;
  if (typeof count === "number" && count > 0 && ITEM_COUNT_OBJECTIVES.has(objective.type ?? "")) {
    const text = description.toLowerCase();
    const named = [item.name, item.shortName].some((name) => name && text.includes(name.toLowerCase()));
    details.push(
      objective.alternatives
        ? // The count is shared: 10 of any mix of the 11 items it accepts, not 10 of each.
          `${count} of any of ${objective.alternatives + 1} items, this one included`
        : `${count}×${named ? "" : ` ${item.name}`}`
    );
    if (objective.foundInRaid) details.push("found in raid");
  }
  if (objective.optional) details.push("optional");
  return details.length > 0 ? `${description} (${details.join(", ")})` : description;
}

function projectTask(task: CachedTask, item: Pick<CachedItem, "name" | "shortName">) {
  const need = taskNeed(task);
  return {
    name: task.name,
    trader: task.trader.name,
    ...(task.faction ? { faction: task.faction } : {}),
    minPlayerLevel: task.minPlayerLevel,
    wikiLink: task.wikiLink,
    count: need.count,
    foundInRaid: need.foundInRaid > 0,
    objectives: task.objectives.flatMap((objective) =>
      objective.description ? [objectiveText(objective, item)] : []
    ),
  };
}

/** The keep-or-sell signal: how many are needed for tasks and the hideout, or null. */
export function neededSummary(uses: ItemUses, detailed = false) {
  const needs = summarizeNeeds(uses);
  if (!needs) return null;
  return {
    total: needs.total,
    foundInRaid: needs.foundInRaid,
    ...(detailed
      ? { forTasks: needs.forTasks, forHideout: needs.forHideout, hideoutSlots: needs.hideoutSlots }
      : {}),
    summary: needs.summary,
  };
}

/** What an item's wikiQuests are, said beside them: the needed counts leave them out. */
export const WIKI_QUESTS_NOTE =
  "Quests only the EFT Wiki has so far that mention the item. needed and neededByYou leave them out, and whether one takes the item, or how many, isn't worked out: never call the item unneeded or safe to sell, and read get_quest before giving an amount.";

/** The user's quest needs for every item, from their saved progress, worked out once per call. */
export interface PersonalQuestNeeds {
  gameMode: GameMode;
  /** Whether the account has quest progress for the mode; without it, every quest counts as open. */
  known: boolean;
  /** The player's faction; quests only for the other one are left out. Null counts both. */
  faction: QuestProgress["faction"];
  byItem: ReadonlyMap<string, NeededItem>;
  /** Names of completed quests that needed each item. */
  completedByItem: ReadonlyMap<string, string[]>;
  questName: (id: string) => string;
}

export function personalQuestNeeds(gameMode: GameMode, list: QuestList, progress: QuestProgress, known: boolean): PersonalQuestNeeds {
  const graph = questGraph(list.quests);
  const states = questStates(graph, progress);
  const needed = itemsNeeded(graph, progress, stillToDo, states);
  const completedByItem = new Map<string, string[]>();
  for (const quest of list.quests) {
    if (states.get(quest.id)?.state !== "completed") continue;
    for (const id of new Set(quest.needs.flatMap((need) => need.items))) {
      const names = completedByItem.get(id) ?? [];
      if (!names.includes(quest.name)) names.push(quest.name);
      completedByItem.set(id, names);
    }
  }
  return {
    gameMode,
    known,
    faction: progress.faction,
    byItem: new Map(needed.items.map((item) => [item.id, item])),
    completedByItem,
    questName: (id) => graph.byId.get(id)?.name ?? id,
  };
}

/**
 * neededByYou: what the user still needs of an item, as `needed` counts it but leaving out quests
 * they completed (or failed, or that are only for the other faction, once one is set) and needs
 * whose objective they ticked. Hideout upgrades count in full: hideout levels aren't tracked.
 */
export function neededByYou(itemId: string, hideout: readonly { count: number; foundInRaid: boolean }[], personal: PersonalQuestNeeds) {
  const entry = personal.byItem.get(itemId);
  const forHideout = hideout.reduce((total, requirement) => total + requirement.count, 0);
  const hideoutFir = hideout.reduce((total, requirement) => total + (requirement.foundInRaid ? requirement.count : 0), 0);
  const forQuests = entry ? entry.foundInRaid + entry.other : 0;
  const notes = [
    personal.known
      ? `Quest counts leave out quests completed in ${personal.gameMode} and objectives ticked off.`
      : `No quest progress is saved for ${personal.gameMode}, so every quest counts.`,
    personal.faction
      ? `Only ${personal.faction} and both-faction quests count.`
      : "No faction is set, so USEC-only and BEAR-only quests both count: ask which they play and save it with update_quest_progress set_faction.",
  ];
  if (forHideout > 0) notes.push(`Hideout upgrades (${forHideout}) count in full: hideout levels aren't tracked, so ask which are built.`);
  return {
    total: forQuests + forHideout,
    foundInRaid: (entry?.foundInRaid ?? 0) + hideoutFir,
    forQuests,
    forHideout,
    quests: (entry?.quests ?? []).map((quest) => ({ id: quest.id, name: personal.questName(quest.id), count: quest.count, fir: quest.foundInRaid })),
    completedQuests: personal.completedByItem.get(itemId) ?? [],
    progressKnown: personal.known,
    note: notes.join(" "),
  };
}

function projectBarter(barter: CachedBarter) {
  return {
    trader: barter.trader.name,
    loyaltyLevel: barter.level,
    unlockedByTask: barter.taskUnlock?.name ?? null,
    give: containedText(barter.requiredItems),
    receive: containedText(barter.rewardItems),
  };
}

function projectCraft(craft: CachedCraft) {
  return {
    station: craft.station.name,
    level: craft.level,
    unlockedByTask: craft.taskUnlock?.name ?? null,
    input: containedText(craft.requiredItems),
    output: containedText(craft.rewardItems),
  };
}

/** Where a price comes from, so a flea average is never mistaken for a listing. */
export const PRICE_BASIS = {
  trader: "trader",
  fleaListing: "lowest flea listing",
  fleaAverage: "flea 24h average",
} as const;

type PriceBasis = (typeof PRICE_BASIS)[keyof typeof PRICE_BASIS];

type ProjectedOffer = {
  vendor: string;
  priceRUB: number;
  basis: PriceBasis;
  loyaltyLevel?: number;
  taskUnlock?: TaskUnlock;
  preset?: string;
  avg24hRUB?: number | null;
  /** A flea offer in a mode whose flea trades in another currency: its price there, and the rate. */
  currency?: ForeignCurrency;
  price?: number;
  avg24h?: number | null;
  rubPerUnit?: number;
};

/**
 * Buy offers with the flea priced at its lowest current listing, so "cheapest" means cheapest.
 * The cached flea buy price is the 24-hour average the item page shows; it is kept as avg24hRUB.
 */
function buyOffers(item: CachedItem): ProjectedOffer[] {
  const flea = fleaPrices(item);
  return item.buyFor.map((offer) => {
    if (offer.vendor.name !== FLEA_MARKET) {
      return {
        vendor: offer.vendor.name,
        priceRUB: Math.round(offer.priceRUB),
        basis: PRICE_BASIS.trader,
        ...(offer.minTraderLevel ? { loyaltyLevel: offer.minTraderLevel } : {}),
        ...(offer.taskUnlock ? { taskUnlock: offer.taskUnlock } : {}),
        ...(offer.preset ? { preset: offer.preset } : {}),
      };
    }
    const foreign = item.foreignFlea;
    if (foreign) {
      // Only in buyFor when the mode's traders sell the currency; priceRUB converts at their rate.
      const native = flea ?? { lowestListing: offer.price ?? 0, avg24h: null };
      return {
        vendor: FLEA_MARKET,
        priceRUB: fleaRoubles(native.lowestListing, foreign) ?? Math.round(offer.priceRUB),
        basis: flea ? PRICE_BASIS.fleaListing : PRICE_BASIS.fleaAverage,
        currency: foreign.currency,
        price: native.lowestListing,
        avg24h: native.avg24h,
        ...(foreign.rubPerUnit !== null ? { rubPerUnit: foreign.rubPerUnit } : {}),
      };
    }
    if (!flea) {
      return { vendor: FLEA_MARKET, priceRUB: Math.round(offer.priceRUB), basis: PRICE_BASIS.fleaAverage };
    }
    return {
      vendor: FLEA_MARKET,
      priceRUB: Math.round(flea.lowestListing),
      basis: PRICE_BASIS.fleaListing,
      avg24hRUB: flea.avg24h === null ? null : Math.round(flea.avg24h),
    };
  });
}

function sellOffers(item: CachedItem): ProjectedOffer[] {
  return item.sellFor.map((offer) => ({
    vendor: offer.vendor.name,
    priceRUB: Math.round(offer.priceRUB),
    basis: offer.vendor.name === FLEA_MARKET ? PRICE_BASIS.fleaListing : PRICE_BASIS.trader,
  }));
}

export const FLEA_STATUS = {
  listed: "listed",
  noListings: "no listings",
  banned: "banned",
} as const;

function fleaStatus(item: CachedItem) {
  if (item.fleaBanned) return FLEA_STATUS.banned;
  const listed = item.foreignFlea
    ? item.foreignFlea.lowestListing !== null
    : item.sellFor.some((offer) => offer.vendor.name === FLEA_MARKET);
  return listed ? FLEA_STATUS.listed : FLEA_STATUS.noListings;
}

type ForeignFleaSale = { currency: ForeignCurrency; lowestListing: number | null; avg24h: number | null; note: string };

/**
 * In a mode whose flea trades in another currency, the flea price in that currency. It isn't in
 * sellTo or bestSell: what a sale nets in roubles is not in the data, so there is no verdict.
 */
function foreignFleaSale(item: CachedItem): { fleaSale?: ForeignFleaSale } {
  const foreign = item.foreignFlea;
  if (!foreign) return {};
  return {
    fleaSale: {
      currency: foreign.currency,
      lowestListing: foreign.lowestListing,
      avg24h: foreign.avg24h,
      note: `${foreignFleaNote(foreign.currency)} bestSell and sellTo are trader prices only.`,
    },
  };
}

function weaponNote(item: CachedItem) {
  if (!item.weapon) return undefined;
  const { defaultWidth, defaultHeight } = item.weapon;
  const build = defaultWidth && defaultHeight ? `default build ${defaultWidth}x${defaultHeight}; ` : "";
  return `Weapon: ${item.width}x${item.height} is the stripped weapon (${build}real size depends on attachments), so no per-slot value. Flea prices are for the default build; trader prices are for the stripped weapon, or for the preset an offer names.`;
}

export function priceSummary(item: CachedItem) {
  const best = bestSell(item);
  const slots = item.width * item.height;
  const cheapestBuy = buyOffers(item).reduce<ProjectedOffer | null>(
    (cheapest, offer) =>
      offer.priceRUB > 0 && (!cheapest || offer.priceRUB < cheapest.priceRUB) ? offer : cheapest,
    null
  );
  const status = fleaStatus(item);
  const banned = status === FLEA_STATUS.banned;
  const noFlea = banned ? NO_FLEA_PRICE.banned : NO_FLEA_PRICE.noListings;
  const note = weaponNote(item);
  return {
    bestSell: best
      ? {
          vendor: best.vendor,
          priceRUB: Math.round(best.price),
          afterFleaFee: best.flea,
          perSlotRUB: item.weapon ? null : Math.round(best.price / slots),
        }
      : null,
    ...(best ? {} : { noSellReason: item.foreignFlea ? "No trader buys it." : `No trader buys it and ${noFlea}.` }),
    ...foreignFleaSale(item),
    cheapestBuy,
    ...(cheapestBuy ? {} : { noBuyReason: `No trader sells it for roubles and ${noFlea}.${banned ? ` ${LOOT_ONLY}` : ""}` }),
    flea: { status, minPlayerLevel: banned ? null : (item.fleaMinLevel ?? null) },
    fleaListingFeeRUB: item.fleaMarketFee,
    change48hPercent: round(item.changeLast48hPercent, 2),
    ...(note ? { sizeNote: note } : {}),
  };
}

/** A barter that gives the item, valued at what its inputs cost to buy. */
function projectBarterFor(barter: BarterOffer) {
  return {
    trader: barter.trader,
    ...(barter.level ? { loyaltyLevel: barter.level } : {}),
    priceRUB: barter.priceRUB,
    give: barter.requiredItems.map((entry) => `${entry.count}× ${entry.name}`),
    ...(barter.count > 1 ? { receive: barter.count } : {}),
    ...(barter.preset ? { preset: barter.preset } : {}),
    ...(barter.taskUnlock ? { taskUnlock: barter.taskUnlock } : {}),
  };
}

export function projectDetail(item: ComposedItem, context: ToolContext, include: Set<string>) {
  return {
    id: item.id,
    name: item.name,
    shortName: item.shortName,
    url: itemUrl(context, item),
    wikiLink: item.wikiLink,
    size: `${item.width}x${item.height}`,
    slots: item.width * item.height,
    ...(item.weapon?.defaultWidth && item.weapon.defaultHeight
      ? { defaultBuildSize: `${item.weapon.defaultWidth}x${item.weapon.defaultHeight}` }
      : {}),
    ...priceSummary(item),
    buyFrom: buyOffers(item).toSorted((a, b) => a.priceRUB - b.priceRUB),
    ...(item.bartersFor?.length ? { buyByBarter: item.bartersFor.map(projectBarterFor) } : {}),
    sellTo: sellOffers(item).toSorted((a, b) => b.priceRUB - a.priceRUB),
    needed: neededSummary(item, true),
    ...(item.wikiQuests?.length
      ? {
          wikiQuests: {
            quests: item.wikiQuests.map((quest) => ({ name: quest.name, trader: quest.trader, url: `${context.origin}/quests/${quest.slug}` })),
            note: WIKI_QUESTS_NOTE,
          },
        }
      : {}),
    ...(include.has("tasks")
      ? { usedInTasks: item.usedInTasks.map((task) => projectTask(task, item)) }
      : { usedInTaskCount: item.usedInTasks.length }),
    ...(include.has("hideout")
      ? {
          hideout: item.hideoutRequirements.map((entry) => ({
            station: entry.station.name,
            level: entry.level,
            count: entry.count,
            foundInRaid: entry.foundInRaid,
          })),
          hideoutSlots: item.hideoutSlots.map((entry) => ({
            station: entry.station.name,
            level: entry.level,
            slots: entry.slots,
          })),
        }
      : { hideoutUpgradeCount: item.hideoutRequirements.length }),
    ...(include.has("barters")
      ? { barters: item.bartersUsing.map(projectBarter) }
      : { barterCount: item.bartersUsing.length }),
    ...(include.has("crafts")
      ? { crafts: item.craftsUsing.map(projectCraft) }
      : { craftCount: item.craftsUsing.length }),
  };
}
