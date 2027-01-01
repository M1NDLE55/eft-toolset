import { notFound } from "@tanstack/react-router";
import { getMapDetails } from "@/app/lib/api/tarkov-server";
import { requireForRender } from "@/app/lib/api/server-render";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { countLootContainers, getUndrawnMap, undrawnMapCoverage, type UndrawnMap } from "@/app/lib/maps/undrawn";
import { buildMapGuide, isNamedBoss, mapDescription, mapGuideFacts } from "@/app/lib/seo/map";
import { mapPageTitle, undrawnMapDescription, undrawnMapTitle } from "@/app/lib/seo/site-copy";
import type { GameMode } from "@/components/game-mode/mode";
import type { MapPageData } from "./map-page";
import type { UndrawnMapPageData } from "./undrawn-map-page";

/**
 * A map page. The guide is written in English from the PVP data, as extracts, bosses and keys rarely
 * differ by mode, except in seasonal PVP: a season adds and removes bosses and other spawns. It fails
 * the render rather than cache the map without its guide.
 */
export async function loadMapPage(gameMode: GameMode, mapKey: string): Promise<MapPageData> {
  const map = getMapConfig(mapKey);
  if (!map) {
    const undrawn = getUndrawnMap(mapKey);
    if (undrawn) return loadUndrawnMapPage(undrawn);
    throw notFound();
  }
  const details = await requireForRender("Map guide", () => getMapDetails(gameMode === "pvp-season" ? gameMode : "regular", map.key));
  if (!details) throw notFound();
  const guide = buildMapGuide(details);
  const title = mapPageTitle(map.name);
  const description = mapDescription(map.name, details, guide);
  return {
    kind: "drawn",
    gameMode,
    mapKey: map.key,
    facts: mapGuideFacts(details),
    guide,
    metadata: {
      title,
      description,
      alternates: { canonical: `/maps/${map.key}` },
      openGraph: { title: `${title} | EFT Toolset`, description, url: `/maps/${map.key}`, images: [{ url: "/home-og-image.png", width: 1200, height: 630 }] },
      twitter: { card: "summary_large_image", title: `${title} | EFT Toolset`, description, images: ["/home-og-image.png"] },
    },
  };
}

/** A map with no drawing yet: its facts, bosses, extracts, transits, keys and loot containers, from the same PVP data. */
async function loadUndrawnMapPage(map: UndrawnMap): Promise<UndrawnMapPageData> {
  const details = await requireForRender("Map guide", () => getMapDetails("regular", map.key));
  if (!details) throw notFound();
  const { bosses, extracts, keys, keylessLocks } = buildMapGuide(details);
  const coverage = undrawnMapCoverage(details);
  const extractNames = [...extracts.pmc, ...extracts.shared, ...extracts.scav].map((extract) => extract.name);
  const title = undrawnMapTitle(map.name, { extracts: extractNames.length > 0 });
  const description = undrawnMapDescription(
    map.name,
    details,
    bosses.filter(isNamedBoss).map((boss) => boss.name),
    extractNames,
    coverage.missing,
    { floorPlan: Boolean(map.floorPlan) }
  );
  const url = `/maps/${map.key}`;
  return {
    kind: "undrawn",
    mapKey: map.key,
    name: map.name,
    players: details.players,
    raidDuration: details.raidDuration,
    accessKeys: details.accessKeys ?? [],
    wiki: details.wiki ?? null,
    bosses,
    extracts,
    transits: details.transits,
    keys,
    keylessLocks,
    allLocksAreDoors: details.locks.every((lock) => lock.lockType === "door"),
    lootContainers: countLootContainers(details.lootContainers),
    coverage,
    floorPlan: map.floorPlan ?? null,
    metadata: {
      title,
      description,
      alternates: { canonical: url },
      openGraph: { title: `${title} | EFT Toolset`, description, url, images: [{ url: "/home-og-image.png", width: 1200, height: 630 }] },
      twitter: { card: "summary_large_image", title: `${title} | EFT Toolset`, description, images: ["/home-og-image.png"] },
    },
  };
}
