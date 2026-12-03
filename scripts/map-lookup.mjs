// The map lookup: what pages that only name maps need from tarkov.dev's maps file (each map's id,
// key and English name) and, for key items, how many locks each key opens on each map. The maps file
// is large because of the map planner's positions; this is tiny. The snapshot build writes
// one per game mode (scripts/build-tarkov-snapshot.mjs), and the adapter derives a newer one from a
// newer maps copy it already holds (src/app/lib/api/map-lookup.ts), as for the item index.
//
// It must give exactly what the adapter's map names and key locks gave from the maps file.

export const MAP_LOOKUP = "map-lookup";
export const MAP_LOOKUP_VERSION = 1;

/**
 * @typedef {[id: string, key: string, name: string]} LookupMap
 * @typedef {[keyItemId: string, locks: number]} LookupLocks
 * @typedef {{
 *   version: number,
 *   maps: LookupMap[],
 *   locks: Record<string, LookupLocks[]>,
 * }} MapLookup
 */

/**
 * @param {any} mapsData the maps file's data field
 * @param {Record<string, string>} translations the maps_en file's data field
 * @returns {MapLookup}
 */
export function buildMapLookup(mapsData, translations) {
  /** @type {LookupMap[]} */
  const maps = [];
  /** @type {Record<string, LookupLocks[]>} */
  const locks = {};
  for (const [id, map] of Object.entries(mapsData?.maps ?? {})) {
    const key = map?.normalizedName;
    if (!key) continue;
    // The English name, the map's key without one.
    maps.push([id, key, (map.name ? (translations[map.name] ?? map.name) : "") || key]);
    // Locks of the first map with this key, as the adapter counted them: each placed lock with a key.
    if (Object.hasOwn(locks, key)) continue;
    const counts = new Map();
    for (const lock of map.locks ?? []) {
      if (!lock?.position || !lock.key) continue;
      counts.set(lock.key, (counts.get(lock.key) ?? 0) + 1);
    }
    locks[key] = Array.from(counts);
  }
  return { version: MAP_LOOKUP_VERSION, maps, locks };
}

/**
 * @param {unknown} value
 * @returns {value is MapLookup}
 */
export function isMapLookup(value) {
  if (!value || typeof value !== "object") return false;
  const lookup = /** @type {Record<string, unknown>} */ (value);
  return (
    lookup.version === MAP_LOOKUP_VERSION &&
    Array.isArray(lookup.maps) &&
    lookup.maps.every(
      (entry) => Array.isArray(entry) && entry.length === 3 && entry.every((field) => typeof field === "string")
    ) &&
    Boolean(lookup.locks) &&
    typeof lookup.locks === "object" &&
    Object.values(/** @type {object} */ (lookup.locks)).every(
      (entries) =>
        Array.isArray(entries) &&
        entries.every(
          (entry) => Array.isArray(entry) && typeof entry[0] === "string" && Number.isSafeInteger(entry[1]) && entry[1] > 0
        )
    )
  );
}
