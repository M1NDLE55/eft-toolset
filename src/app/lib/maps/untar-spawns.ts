import { readableMobName } from "./mob-names";

/** tarkov.dev's spawn point category for each kind of UN troops. */
const UNTAR_CATEGORIES: Readonly<Record<string, string>> = {
  untarPatrolman: "season02untar",
  untarQRF: "season02untarqrf",
  untarSecurity: "season02untarsecurity",
  untarSniper: "season02untarsniper",
};

interface SpawnPoint {
  zoneName?: string | null;
  categories?: string[] | null;
}

/**
 * Which UN troops use each spawn point, for a map whose boss list has them (only seasonal PVP's do:
 * the other modes' spawn points carry the categories too, but no UN troops spawn there). Points
 * count only in the zones the list names. Where a zone has no point of the right category, all of its
 * points stand in, so every zone listed shows on the map.
 */
export function untarSpawnPoints<T extends SpawnPoint>(bosses: readonly Record<string, unknown>[], spawns: readonly T[]): Map<T, string[]> {
  const zones = new Map<string, Set<string>>();
  for (const boss of bosses) {
    if (typeof boss.mob !== "string" || !Object.hasOwn(UNTAR_CATEGORIES, boss.mob)) continue;
    if (typeof boss.spawnChance !== "number" || !(boss.spawnChance > 0) || !Array.isArray(boss.spawnLocations)) continue;
    for (const location of boss.spawnLocations as ({ name?: unknown } | null)[]) {
      if (typeof location?.name !== "string") continue;
      zones.set(boss.mob, (zones.get(boss.mob) ?? new Set()).add(location.name));
    }
  }
  const troops = new Map<T, string[]>();
  for (const [mob, names] of zones) {
    for (const zone of names) {
      const inZone = spawns.filter((spawn) => spawn.zoneName === zone);
      const marked = inZone.filter((spawn) => spawn.categories?.includes(UNTAR_CATEGORIES[mob]));
      for (const spawn of marked.length > 0 ? marked : inZone) troops.set(spawn, [...(troops.get(spawn) ?? []), readableMobName(mob)]);
    }
  }
  return troops;
}
