import { sharedAcrossRequests } from "@/app/lib/server/platform";
import { buildMapLookup, isMapLookup, MAP_LOOKUP, type MapLookup } from "../../../../scripts/map-lookup.mjs";
import { bundledOrHeld, type DatasetCopy, type SourceStamp } from "./item-index";
import { readSnapshot } from "./tarkov-snapshot";

// Map names and key lock counts come from the small map lookup rather than the full maps file: the
// copy bundled with the deployment, or one derived from a newer maps copy this instance already
// holds, as for the item index (item-index.ts). Item pages name maps but never draw them, so they
// never load the maps file. See scripts/map-lookup.mjs.

export type { MapLookup };

export interface MapCopies {
  maps: DatasetCopy;
  translations: DatasetCopy;
}

export interface MapLookupRead {
  lookup: MapLookup;
  /** When the maps and maps_en copies it was built from were last confirmed current. */
  fetchedAt: number;
  source: "deployment" | "tarkov.dev";
}

interface BundledLookup {
  lookup: MapLookup;
  fetchedAt: number;
  maps: SourceStamp;
  translations: SourceStamp;
}

interface LookupState {
  bundled: Map<string, Promise<BundledLookup | null>>;
  derived: Map<string, { maps: unknown; translations: unknown; lookup: MapLookup }>;
}

// Shared through globalThis, like the item index, so every server chunk reads the bundled lookup once per instance.
const STATE_KEY = "__eftMapLookup:1";
const shared = globalThis as typeof globalThis & { [STATE_KEY]?: LookupState };
shared[STATE_KEY] ??= { bundled: new Map(), derived: new Map() };
const state = shared[STATE_KEY];

/**
 * The map lookup to serve, given the maps and maps_en copies this instance holds (if any): derived
 * from them when either is newer than what the bundled lookup was built from, otherwise the bundled
 * one. Null when the deployment has none, so the caller loads the maps file as before.
 */
export async function loadMapLookup(gameMode: string, copies: MapCopies | null): Promise<MapLookupRead | null> {
  const bundled = await readBundledLookup(gameMode);
  if (!bundled) return null;
  if (!copies) return { lookup: bundled.lookup, fetchedAt: bundled.fetchedAt, source: "deployment" };
  const choice = bundledOrHeld(bundled.fetchedAt, [
    [copies.maps, bundled.maps],
    [copies.translations, bundled.translations],
  ]);
  if (choice.use === "bundled") return { lookup: bundled.lookup, fetchedAt: choice.fetchedAt, source: "deployment" };
  return {
    lookup: deriveMapLookup(gameMode, copies.maps.value, copies.translations.value),
    fetchedAt: choice.fetchedAt,
    source: "tarkov.dev",
  };
}

/** The lookup of these maps and maps_en files, built once per pair of copies. */
export function deriveMapLookup(gameMode: string, maps: { data: unknown }, translations: { data: unknown }): MapLookup {
  const cached = state.derived.get(gameMode);
  if (cached && cached.maps === maps && cached.translations === translations) return cached.lookup;
  const lookup = buildMapLookup(maps.data, translations.data as Record<string, string>);
  state.derived.set(gameMode, { maps, translations, lookup });
  return lookup;
}

/** Forgets one mode's derived lookup, which holds on to the maps copy it came from (the memory guard). */
export function forgetDerivedMapLookup(gameMode: string) {
  state.derived.delete(gameMode);
}

/** Forgets the bundled and derived lookups. For tests, with clearTarkovResourceCache. */
export function clearMapLookupCache() {
  state.bundled.clear();
  state.derived.clear();
}

function readBundledLookup(gameMode: string): Promise<BundledLookup | null> {
  let bundled = state.bundled.get(gameMode);
  if (!bundled) {
    bundled = sharedAcrossRequests(
      readSnapshot(gameMode, MAP_LOOKUP).then((copy) => {
        const value = copy?.value as (MapLookup & { source?: { maps?: SourceStamp; maps_en?: SourceStamp } }) | undefined;
        if (!copy || !isMapLookup(value) || !value.source?.maps || !value.source.maps_en) return null;
        return { lookup: value, fetchedAt: copy.fetchedAt, maps: value.source.maps, translations: value.source.maps_en };
      })
    );
    state.bundled.set(gameMode, bundled);
  }
  return bundled;
}
