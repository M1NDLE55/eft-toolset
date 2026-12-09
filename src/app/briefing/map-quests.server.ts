import { notFound } from "@tanstack/react-router";
import { readForRender } from "@/app/lib/api/server-render";
import { getKeyCounts } from "@/app/lib/reference/keys";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { buildMapQuests, mapQuestsDescription, mapQuestsPath, mapQuestsTitle } from "@/app/lib/seo/map-quests";
import { loadQuestList } from "@/app/quests/load";
import type { GameMode } from "@/components/game-mode/mode";
import type { MapQuestsPageData } from "./map-quests-page";

class QuestsUnavailableError extends Error {
  constructor() {
    super("Quest data is temporarily unavailable.");
    this.name = "QuestsUnavailableError";
  }
}

/**
 * A map's quests for the game mode. Unknown maps are 404s; a list that couldn't be read fails the
 * render rather than cache a page without its quests. A map without quests (yet) still has a page,
 * as the prerendered /briefing links every map, but it says so and isn't indexed.
 */
export async function loadMapQuestsPage(gameMode: GameMode, mapKey: string): Promise<MapQuestsPageData> {
  const config = getMapConfig(mapKey);
  if (!config) throw notFound();
  const [loaded, keyMaps] = await Promise.all([loadQuestList(gameMode), readForRender("Keys list", () => getKeyCounts("regular"))]);
  if (!loaded) throw new QuestsUnavailableError();
  const data = buildMapQuests(loaded.list, config.key, config.name);
  const hasKeys = (keyMaps ?? []).some((entry) => entry.key === config.key);
  const title = mapQuestsTitle(config.name);
  const description = mapQuestsDescription(data);
  const url = mapQuestsPath(config.key);
  return {
    gameMode,
    hasKeys,
    ...data,
    metadata: {
      title,
      description,
      alternates: { canonical: url },
      ...(data.quests.length === 0 ? { robots: { index: false, follow: true } } : {}),
      openGraph: { title: `${title} | EFT Toolset`, description, url, images: [{ url: "/briefing-og-image.png", width: 1200, height: 630 }] },
      twitter: { card: "summary_large_image", title: `${title} | EFT Toolset`, description, images: ["/briefing-og-image.png"] },
    },
  };
}
