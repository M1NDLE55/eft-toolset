import { list } from "./map";

/** Names and copy shared by page metadata, navigation and structured data. */

export const SITE_NAME = "EFT Toolset";

export const HOME_TITLE = "EFT Toolset: Tarkov Flea Market Prices, Interactive Maps & Gun Builder";
export const HOME_DESCRIPTION =
  "Free Escape from Tarkov tools: live flea market and trader prices for every item, interactive maps with extracts, spawns and keys, a gun builder with a recoil optimiser, and raid briefings for your quests. PVP, PVE and seasonal PVP.";

export const ITEM_HUB_NAME = "Tarkov item prices";
export const ITEM_HUB_TITLE = "Tarkov Flea Market Prices: Live Item Price Checker (PVP & PVE)";
export const ITEM_HUB_DESCRIPTION =
  "Check live Escape from Tarkov flea market and trader prices for any item, the best place to sell it, price per slot, and every task, hideout upgrade, barter and craft that needs it. PVP, PVE and seasonal PVP.";

export const GUN_BUILDER_TITLE = "Tarkov Gun Builder: Weapon Mod Builder & Recoil Optimizer";
export const GUN_BUILDER_DESCRIPTION =
  "Build any Escape from Tarkov weapon part by part with live ergonomics, recoil, weight and flea prices. Optimise for lowest recoil, best ergonomics or a budget, pick ammo, compare builds and share them.";

export const MAPS_TITLE = "Tarkov Interactive Maps: Extracts, Spawns, Keys & Loot";
export const MAPS_DESCRIPTION =
  "Interactive maps of every Escape from Tarkov location with extracts, transits, spawns, bosses, keys and loot. Draw routes, arrows and notes right on the map, save them as sketches and share them with a link.";

// "Raid planner" and "quest planner" are what people search for; Raid Briefing is the tool's name on the page.
export const BRIEFING_TITLE = "Tarkov Raid Planner: Your Quests by Map, Keys & Items";
export const BRIEFING_DESCRIPTION =
  "Plan an Escape from Tarkov raid around your quests. Pick the map and the quests you're doing there: get their objectives marked on the map, each quest's steps, and the keys and items to bring with prices. Share it live with your squad.";

export function mapPageTitle(mapName: string) {
  return `Tarkov ${mapName} Map: Extracts, Spawns & Keys`;
}

/** A map with no drawing yet: what its page does have. */
export function undrawnMapTitle(mapName: string, { extracts }: { extracts: boolean }) {
  return extracts ? `Tarkov ${mapName}: Extracts, Bosses & Raid Time` : `Tarkov ${mapName}: Bosses, Players & Raid Time`;
}

/**
 * The search description of a map with no drawing yet. missing is what tarkov.dev hasn't published
 * for it beyond the drawing ("loot"), from undrawnMapCoverage.
 */
export function undrawnMapDescription(
  mapName: string,
  details: { players: string | null; raidDuration: number | null },
  bosses: readonly string[],
  extracts: readonly string[] = [],
  missing: readonly string[] = [],
  { floorPlan = false }: { floorPlan?: boolean } = {}
) {
  const facts = [
    details.players ? `${details.players} players` : null,
    details.raidDuration ? `${details.raidDuration}-minute raids` : null,
  ].filter(Boolean);
  const gaps = missing.filter((entry) => entry !== "map drawing");
  return (
    `${mapName} in Escape from Tarkov${facts.length ? `: ${facts.join(" and ")}` : ""}.` +
    (bosses.length ? ` Bosses: ${bosses.slice(0, 3).join(", ")}.` : "") +
    (extracts.length ? ` Extracts: ${list(extracts.slice(0, 4))}.` : "") +
    (floorPlan
      ? ` No interactive map yet: the page shows the in-game floor plan${gaps.length ? `, with no ${list(gaps, "or")} data yet` : ""}.`
      : ` No drawn map yet${gaps.length ? `, and no ${list(gaps, "or")} data yet` : ""}.`)
  );
}
