import type { GameMode } from "@/components/game-mode/mode";

// Where to look for a quest this mode doesn't have: seasonal PVP's quests are PVP's, but for a season's own.
const OTHER_MODES: Record<GameMode, GameMode[]> = { regular: ["pve", "pvp-season"], pve: ["regular", "pvp-season"], "pvp-season": ["regular"] };

// Zone quests have a copy in each mode, told apart only by this suffix.
const ZONE_SUFFIX = /-(pvp|pve)-zone$/;

/** The other mode's copy of a zone quest's slug ("…-pvp-zone" ↔ "…-pve-zone"); null for any other slug. */
export function zoneCounterpart(slug: string) {
  const match = ZONE_SUFFIX.exec(slug);
  return match ? slug.replace(ZONE_SUFFIX, match[1] === "pvp" ? "-pve-zone" : "-pvp-zone") : null;
}

/**
 * Finds a quest for a visitor in `gameMode`: this mode's quest with that slug, else this mode's
 * copy of a zone quest from the other mode, else another mode's quest, for a quest only it has.
 */
export async function findQuestDetail<Detail>(
  gameMode: GameMode,
  slug: string,
  get: (gameMode: GameMode, slug: string) => Promise<Detail | null>
): Promise<Detail | null> {
  const counterpart = zoneCounterpart(slug);
  const own = (await get(gameMode, slug)) ?? (counterpart !== null ? await get(gameMode, counterpart) : null);
  if (own !== null) return own;
  for (const mode of OTHER_MODES[gameMode]) {
    const found = await get(mode, slug);
    if (found !== null) return found;
  }
  return null;
}
