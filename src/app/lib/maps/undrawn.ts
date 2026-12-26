import { normalizeText } from "@/app/lib/search/normalize-text";
import { getMapConfig } from "./maps-config";

/**
 * A map tarkov.dev has raid data for (players, raid length, bosses) but no drawn map: no tiles, SVG,
 * bounds or floors in its maps.json, and no extracts. Its page lists that data instead of a map, and
 * plans can't be drawn on it.
 */
export interface UndrawnMap {
  /** tarkov.dev's normalizedName, as for a drawn map. */
  key: string;
  name: string;
  /** Other names players use for it. */
  aliases: readonly string[];
}

const LISTED: readonly UndrawnMap[] = [
  // Season 2 (December 2026). tarkov.dev's id is 6abfb97d7cf98258c40ebf11, its nameId End_of_line.
  { key: "end-of-the-line", name: "End of the Line", aliases: ["end of line", "eol"] },
];

/** The undrawn maps; one leaves this list by itself once scripts/generate-maps-config.mjs adds its drawing. */
export const undrawnMaps: readonly UndrawnMap[] = LISTED.filter((map) => !getMapConfig(map.key));

export function getUndrawnMap(key: string): UndrawnMap | undefined {
  return undrawnMaps.find((map) => map.key === key);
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
  return `${map.name} has no drawn map yet (tarkov.dev hasn't published one), so nothing can be drawn or placed on it. get_map_details gives its raid details and bosses.`;
}
