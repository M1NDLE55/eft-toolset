import { mapConfigs } from "@/app/lib/maps/maps-config";
import { questMatches } from "@/app/lib/quests/filters";
import { questName } from "@/app/lib/quests/display";
import { mapPageKey } from "@/app/lib/quests/maps";
import type { QuestItem, QuestList, QuestSummary } from "@/app/lib/quests/types";
import type { FaqEntry } from "@/app/lib/seo/item";
import { plural } from "@/app/lib/seo/format";

/** The quest pages per map: /briefing/map/<map>. */
export const mapQuestsPath = (mapKey: string) => `/briefing/map/${mapKey}`;

/** A raid briefing started on this map, with this quest picked when given. */
export function briefingStartPath(mapKey: string, questId?: string) {
  const query = new URLSearchParams({ map: mapKey });
  if (questId) query.set("quest", questId);
  return `/briefing?${query}`;
}

/** The quests with an objective on the map (its variants too, such as Night Factory for Factory). */
export function questsOnMap(list: QuestList, mapKey: string): QuestSummary[] {
  return list.quests.filter((quest) => questMatches(quest, { map: mapKey }, list));
}

/** How many quests each map with a page has, for the maps that have any. */
export function mapQuestCounts(list: QuestList): { key: string; name: string; count: number }[] {
  return mapConfigs
    .map((config) => ({ key: config.key, name: config.name, count: questsOnMap(list, config.key).length }))
    .filter((map) => map.count > 0);
}

/** One quest as the map's quest page lists it. */
export interface MapQuest {
  id: string;
  name: string;
  slug: string | null;
  trader: string | null;
  level: number;
  faction: QuestSummary["faction"];
  kappa: boolean;
  lightkeeper: boolean;
  /** Item ids of the keys the quest names for this map (or for no map in particular). */
  keys: string[];
}

export interface MapQuestsData {
  map: { key: string; name: string };
  /** By trader in the game's order, then by level. */
  quests: MapQuest[];
  /** The keys the quests name, by item id. */
  keyItems: Record<string, Pick<QuestItem, "name" | "slug" | "image">>;
  /** The other maps with quests. */
  otherMaps: { key: string; name: string; count: number }[];
}

export function buildMapQuests(list: QuestList, mapKey: string, mapName: string): MapQuestsData {
  const traderOrder = new Map(list.traders.map((trader, index) => [trader, index]));
  const quests = questsOnMap(list, mapKey)
    .map(
      (quest): MapQuest => ({
        id: quest.id,
        name: questName(quest),
        slug: quest.slug,
        trader: quest.trader,
        level: quest.minPlayerLevel,
        faction: quest.faction,
        kappa: quest.kappaRequired,
        lightkeeper: quest.lightkeeperRequired,
        keys: [...new Set(quest.keys.filter((entry) => !entry.map || mapPageKey(entry.map) === mapKey).flatMap((entry) => entry.keys))],
      })
    )
    .sort(
      (a, b) =>
        (traderOrder.get(a.trader ?? "") ?? Infinity) - (traderOrder.get(b.trader ?? "") ?? Infinity) ||
        a.level - b.level ||
        a.name.localeCompare(b.name)
    );
  const keyItems: MapQuestsData["keyItems"] = {};
  for (const id of quests.flatMap((quest) => quest.keys)) {
    const item = list.items[id];
    if (item) keyItems[id] = { name: item.name, slug: item.slug, image: item.image };
  }
  return {
    map: { key: mapKey, name: mapName },
    quests,
    keyItems,
    otherMaps: mapQuestCounts(list).filter((map) => map.key !== mapKey),
  };
}

export function mapQuestsTitle(mapName: string) {
  return `Tarkov ${mapName} Quests: Every Task and the Keys You Need`;
}

/** How a map's quest page reads: drawn maps offer a briefing, a map with only a floor plan doesn't. */
export interface MapQuestsCopyOptions {
  /** False for a map with no drawing yet, whose page shows the game's floor plan instead. */
  drawn?: boolean;
}

export function mapQuestsDescription({ map, quests, keyItems }: MapQuestsData, { drawn = true }: MapQuestsCopyOptions = {}) {
  if (quests.length === 0) {
    return drawn
      ? `No Escape from Tarkov quests have an objective on ${map.name} yet. Plan a raid there with the map and your own marks.`
      : `No Escape from Tarkov quests have an objective on ${map.name} yet. Its in-game floor plan is shown until there's an interactive map.`;
  }
  const keys = Object.keys(keyItems).length;
  return (
    `All ${plural(quests.length, "Escape from Tarkov quest")} with objectives on ${map.name}, by trader and level` +
    (keys ? `, with the ${plural(keys, "key")} they need` : "") +
    (drawn
      ? `. Pick yours and plan the raid: the map with objectives marked, each quest's steps and the items to bring.`
      : `, with the in-game floor plan until there's an interactive map.`)
  );
}

const list = (names: string[], max: number) => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", "));

export function mapQuestsFaq({ map, quests, keyItems }: MapQuestsData, { drawn = true }: MapQuestsCopyOptions = {}): FaqEntry[] {
  const entries: FaqEntry[] = [];
  if (quests.length === 0) return entries;
  const byTrader = new Map<string, number>();
  for (const quest of quests) if (quest.trader) byTrader.set(quest.trader, (byTrader.get(quest.trader) ?? 0) + 1);
  const first = quests.reduce<MapQuest | null>((low, quest) => (!low || quest.level < low.level ? quest : low), null);
  entries.push({
    question: `What quests are on ${map.name}?`,
    answer:
      `${plural(quests.length, "quest")} ${quests.length === 1 ? "has" : "have"} objectives on ${map.name}` +
      (byTrader.size ? `: ${[...byTrader].map(([trader, count]) => `${trader} ${count}`).join(", ")}` : "") +
      "." +
      (first && first.level > 1 ? ` The first you can get is ${first.name}, from level ${first.level}.` : first ? ` ${first.name} needs no level.` : ""),
  });
  const withKeys = quests.filter((quest) => quest.keys.some((id) => keyItems[id]));
  if (withKeys.length) {
    entries.push({
      question: `Which ${map.name} quests need keys?`,
      answer: `${list(
        withKeys.map((quest) => `${quest.name} (${quest.keys.flatMap((id) => (keyItems[id] ? [keyItems[id].name] : [])).join(" or ")})`),
        8
      )}.`,
    });
  }
  const kappa = quests.filter((quest) => quest.kappa);
  if (kappa.length) {
    entries.push({
      question: `Which ${map.name} quests are needed for Kappa?`,
      answer: `${plural(kappa.length, "quest")}: ${list(kappa.map((quest) => quest.name), 12)}.`,
    });
  }
  entries.push(
    drawn
      ? {
          question: `How do I plan a ${map.name} raid around my quests?`,
          answer: `Open Raid Briefing, pick ${map.name} and the quests you're doing there. You get the map with their objectives marked, a tab per quest with its steps, and the keys and items to bring with prices. It works for PVP, PVE and seasonal PVP, and you can share it live with your squad.`,
        }
      : {
          question: `Can I brief a raid on ${map.name}?`,
          answer: `Not yet. ${map.name} has no drawn map, so Raid Briefing can't mark objectives or draw routes on it. It shows the game's floor plan picture instead, until an interactive map is released. Each quest's page has its steps and keys.`,
        }
  );
  return entries;
}
