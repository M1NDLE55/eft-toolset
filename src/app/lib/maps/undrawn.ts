import { normalizeText } from "@/app/lib/search/normalize-text";
import { list } from "@/app/lib/seo/map";
import type { MapDetails, MapLootContainer } from "@/app/lib/types/raidPlanner";
import { getMapConfig } from "./maps-config";

/**
 * A map tarkov.dev has raid data for (players, raid length, bosses, and maybe extracts, transits, locks
 * and loot containers) but no drawn map: no tiles, SVG, bounds or floors in its maps.json. Its page lists that
 * data instead of a map, and plans can't be drawn on it.
 */
export interface UndrawnMap {
  /** tarkov.dev's normalizedName, as for a drawn map. */
  key: string;
  name: string;
  /** Other names players use for it. */
  aliases: readonly string[];
  /** The game's own floor plan picture, shown in place of a map until tarkov.dev draws one. */
  floorPlan?: FloorPlan;
}

/**
 * A stopgap picture of a map with no drawing: the in-game floor plan, copied once from the Escape from
 * Tarkov Wiki and served from public/floor-plans as WebP. It says where rooms are, not where anything
 * in the raid data is, so nothing is placed on it. It goes with its map's entry, so it disappears once
 * the map has a drawing.
 */
export interface FloorPlan {
  /** The picture shown in the page, small enough to load with it. */
  preview: { src: string; width: number; height: number };
  /** The full-size picture, loaded only when it's opened. */
  full: { src: string; width: number; height: number };
  /** The title printed on the picture. */
  title: string;
  alt: string;
  /** The picture's file page on the wiki, for the credit. */
  filePage: string;
}

/** The note shown with a floor plan, wherever it appears. */
export const FLOOR_PLAN_DISCLAIMER =
  "Temporary floor plan. This is the in-game picture, not an interactive map, and it may not show the whole map. We'll replace it when an interactive map is released.";

/** Who made a floor plan and where we got it, as parts so the wiki can be a link. */
export function floorPlanCredit(plan: FloorPlan) {
  return { before: "Game image by Battlestate Games, via the ", link: { text: "Escape from Tarkov Wiki", href: plan.filePage }, after: "." };
}

const LISTED: readonly UndrawnMap[] = [
  // Season 2 (December 2026). tarkov.dev's id is 6abfb97d7cf98258c40ebf11, its nameId End_of_line.
  {
    key: "end-of-the-line",
    name: "End of the Line",
    aliases: ["end of line", "eol"],
    // The in-game map, uploaded to the wiki on 26 December 2026; our copy is from the wiki's 1998 px full-size view.
    floorPlan: {
      preview: { src: "/floor-plans/end-of-the-line-1024.webp", width: 1024, height: 1024 },
      full: { src: "/floor-plans/end-of-the-line.webp", width: 1998, height: 1998 },
      title: "Research center floor plan",
      alt:
        "End of the Line's in-game floor plan, titled Research center floor plan (TerraGroup Labs, Node 3): numbered rooms colour-coded into seven areas, with a key in English and Russian, plus stairs, a lift, restrooms, storage, evacuation routes and a You are here pin. It marks no extracts, bosses or loot.",
      filePage: "https://escapefromtarkov.fandom.com/wiki/File:End_of_the_Line_Ingame_Map.png",
    },
  },
];

/** The undrawn maps; one leaves this list by itself once scripts/generate-maps-config.mjs adds its drawing. */
export const undrawnMaps: readonly UndrawnMap[] = LISTED.filter((map) => !getMapConfig(map.key));

export function getUndrawnMap(key: string): UndrawnMap | undefined {
  return undrawnMaps.find((map) => map.key === key);
}

/** The undrawn maps with a floor plan to show: the ones Raid Briefing offers, picture only. */
export const floorPlanMaps: readonly (UndrawnMap & { floorPlan: FloorPlan })[] = undrawnMaps.filter(
  (map): map is UndrawnMap & { floorPlan: FloorPlan } => Boolean(map.floorPlan)
);

export function getFloorPlanMap(key: string) {
  return floorPlanMaps.find((map) => map.key === key);
}

function plain(value: string) {
  return normalizeText(value).replace(/^the\s+/, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

/** An undrawn map named by its key, name or an alias ("End of the Line", "end-of-the-line", "eol"). */
export function findUndrawnMap(reference: string): UndrawnMap | null {
  const needle = plain(reference);
  if (!needle) return null;
  return (
    undrawnMaps.find(
      (map) => plain(map.key) === needle || plain(map.name) === needle || map.aliases.some((alias) => plain(alias) === needle)
    ) ?? null
  );
}

/** Why a plan can't be drawn on an undrawn map, for tools that need the drawing. */
export function undrawnMapMessage(map: UndrawnMap) {
  return `${map.name} has no drawn map yet (tarkov.dev hasn't published one), so nothing can be drawn or placed on it. get_map_details lists what tarkov.dev has for it.`;
}

export interface UndrawnMapCoverage {
  /** What tarkov.dev has for the map, for copy: "raid details", "bosses", "extracts", "a transit", "a locked door", "loot containers". */
  has: string[];
  /**
   * What every map has but tarkov.dev hasn't published for this one yet: the drawing, and extracts
   * or loot while it lists none. A map may really have no transits, locks or switches, so their
   * absence isn't counted as missing.
   */
  missing: string[];
}

function some(count: number, one: string, many: string) {
  return count === 1 ? one : many;
}

/** What tarkov.dev has and lacks for an undrawn map, from its data, so the copy follows the data. */
export function undrawnMapCoverage(
  details: Pick<MapDetails, "players" | "raidDuration" | "bosses" | "extracts" | "transits" | "locks" | "lootContainers">
): UndrawnMapCoverage {
  const doors = details.locks.length > 0 && details.locks.every((lock) => lock.lockType === "door");
  const has = [
    details.players || details.raidDuration ? "raid details" : null,
    (details.bosses ?? []).some((boss) => boss.spawnChance > 0) ? "bosses" : null,
    details.extracts.length ? some(details.extracts.length, "an extract", "extracts") : null,
    details.transits.length ? some(details.transits.length, "a transit", "transits") : null,
    details.locks.length ? (doors ? some(details.locks.length, "a locked door", "locked doors") : some(details.locks.length, "a lock", "locks")) : null,
    details.lootContainers.length ? some(details.lootContainers.length, "a loot container", "loot containers") : null,
  ].filter((entry): entry is string => entry !== null);
  const missing = ["map drawing", details.extracts.length ? null : "extracts", details.lootContainers.length ? null : "loot"].filter(
    (entry): entry is string => entry !== null
  );
  return { has, missing };
}

export interface LootContainerCount {
  name: string;
  count: number;
}

/**
 * How many loot containers of each type there are, most common first. Several of tarkov.dev's types can
 * share a name ("Weapon box"), so they count together under it.
 */
export function countLootContainers(containers: readonly Pick<MapLootContainer, "typeName">[]): LootContainerCount[] {
  const counts = new Map<string, number>();
  for (const { typeName } of containers) counts.set(typeName, (counts.get(typeName) ?? 0) + 1);
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** "tarkov.dev has published End of the Line's raid details and bosses, but no map drawing or loot yet". */
export function undrawnMapCoverageText(name: string, { has, missing }: UndrawnMapCoverage) {
  if (!has.length) return `tarkov.dev hasn't published ${name}'s ${list(missing, "or")} yet`;
  return `tarkov.dev has published ${name}'s ${list(has)}, but no ${list(missing, "or")} yet`;
}
