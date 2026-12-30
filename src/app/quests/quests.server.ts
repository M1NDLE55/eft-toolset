import { notFound, redirect } from "@tanstack/react-router";
import { readForRender } from "@/app/lib/api/server-render";
import { isItemSlug } from "@/app/lib/item-links";
import { getKeyCounts } from "@/app/lib/reference/keys";
import { readQuestWiki, type QuestWiki } from "@/app/lib/wiki/quest-wiki";
import type { QuestDetail } from "@/app/lib/quests/types";
import { readWikiQuests } from "@/app/lib/quests/wiki-quests";
import { loadGunsmithTasks } from "@/app/gun-builder/gunsmith/load";
import type { GameMode } from "@/components/game-mode/mode";
import { loadQuestDetail, loadQuestList } from "./load";
import { questMetadata, type QuestPageData } from "./quest-page";
import { loadWikiQuestPage } from "./wiki-quest.server";
import type { WikiQuestPageData } from "./wiki-quest-page";

class QuestsUnavailableError extends Error {
  constructor() {
    super("Quest data is temporarily unavailable.");
    this.name = "QuestsUnavailableError";
  }
}

/** The game mode's quest list, plus the slugs of quests that have a Gunsmith build page. */
export async function loadQuestsHub(gameMode: GameMode) {
  const [loaded, gunsmith] = await Promise.all([loadQuestList(gameMode), loadGunsmithTasks()]);
  if (!loaded) throw new QuestsUnavailableError();
  return { ...loaded, gunsmithSlugs: (gunsmith ?? []).map((task) => task.slug) };
}

/**
 * What the quest page shows besides the tarkov.dev data, also shown in a raid briefing's quest tabs:
 * the quest's wiki page (guide, dialogue, pictures) and its Gunsmith build page, if any.
 */
export async function loadQuestExtras(detail: QuestDetail): Promise<{ wiki: QuestWiki | null; buildPage: string | null }> {
  const { quest } = detail;
  const builds = detail.objectives.some((objective) => objective.type === "buildWeapon");
  const [wiki, gunsmith] = await Promise.all([readQuestWiki({ wikiLink: detail.wikiLink, name: quest.name }), builds ? loadGunsmithTasks() : undefined]);
  return { wiki, buildPage: quest.slug && gunsmith?.some((task) => task.slug === quest.slug) ? `/gun-builder/gunsmith/${quest.slug}` : null };
}

/**
 * One quest, or its wiki version while tarkov.dev doesn't have it, or only has it for another mode. Unknown quests are 404s; a quest that couldn't be read in time fails the render. A
 * zone quest asked for under the other mode's slug redirects (temporarily) to this mode's copy.
 */
export async function loadQuestPage(gameMode: GameMode, slug: string): Promise<QuestPageData | WikiQuestPageData> {
  if (!isItemSlug(slug)) throw notFound();
  const loaded = await loadQuestDetail(gameMode, slug);
  if (loaded === null) {
    const fromWiki = await loadWikiQuestPage(gameMode, slug);
    if (!fromWiki) throw notFound();
    return fromWiki;
  }
  if (loaded === undefined) throw new QuestsUnavailableError();
  const { detail } = loaded;
  const { quest } = detail;
  if (detail.gameMode !== gameMode && (await readWikiQuests()).some((entry) => entry.slug === slug && entry.modes.includes(gameMode))) {
    const fromWiki = await loadWikiQuestPage(gameMode, slug);
    if (fromWiki) return fromWiki;
  }
  if (quest.slug && quest.slug !== slug) throw redirect({ href: `/quests/${quest.slug}`, statusCode: 307 });

  const [{ wiki, buildPage }, keyMaps, questList] = await Promise.all([
    loadQuestExtras(detail),
    readForRender("Keys list", () => getKeyCounts("regular")),
    loadQuestList(gameMode),
  ]);
  const traderQuests =
    questList && questList.gameMode === detail.gameMode ? questList.list.quests.filter((entry) => entry.trader === quest.trader && entry.slug) : [];
  const index = traderQuests.findIndex((entry) => entry.id === quest.id);
  return {
    gameMode,
    slug,
    detail,
    wiki,
    mapsWithKeys: (keyMaps ?? []).map((map) => map.key),
    buildPage,
    neighbours: index >= 0 ? [traderQuests[index - 1], traderQuests[index + 1]].filter((entry) => entry !== undefined) : [],
    metadata: questMetadata(detail, slug),
  };
}
