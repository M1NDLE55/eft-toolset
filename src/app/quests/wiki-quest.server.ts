import { redirect } from "@tanstack/react-router";
import { getItemCatalog, getPublishedQuest } from "@/app/lib/api/tarkov-server";
import { readForRender } from "@/app/lib/api/server-render";
import { itemsNamedBy, knownText, readWikiQuests, wasCalled, wikiQuestMode } from "@/app/lib/quests/wiki-quests";
import type { WikiQuest } from "@/app/lib/quests/types";
import type { WikiPageSection } from "@/app/lib/wiki/page-sections";
import { readQuestWiki } from "@/app/lib/wiki/quest-wiki";
import type { GameMode } from "@/components/game-mode/mode";
import { wikiQuestMetadata, type WikiQuestPageData } from "./wiki-quest-page";

/** Sections without the parts still to be announced. */
function knownSections(sections: WikiPageSection[]) {
  return sections
    .map((section) => ({
      ...section,
      text: knownText(section.text),
      subsections: section.subsections.map((entry) => ({ ...entry, text: knownText(entry.text) })).filter((entry) => entry.text),
    }))
    .filter((section) => section.text || section.subsections.length > 0);
}

/** The items the quest names that the mode has, for links to their pages. Quest items without a page are left out. */
async function linkedItems(gameMode: GameMode, quest: WikiQuest): Promise<WikiQuestPageData["items"]> {
  const catalog = await readForRender("Wiki quest items", () => getItemCatalog(gameMode));
  return itemsNamedBy(quest, (catalog ?? []).map(([, name, , , normalizedName]) => ({ name, normalizedName })));
}

/**
 * The page of a quest only the wiki has, by its slug; null when the slug isn't one's. Once tarkov.dev has the quest
 * under another slug, that page takes over.
 */
export async function loadWikiQuestPage(gameMode: GameMode, slug: string): Promise<WikiQuestPageData | null> {
  const quests = await readWikiQuests();
  const quest = quests.find((entry) => entry.slug === slug);
  if (!quest) {
    const renamed = quests.find((entry) => wasCalled(entry, slug));
    if (renamed) throw redirect({ href: `/quests/${renamed.slug}`, statusCode: 307 });
    return null;
  }
  const [published, wiki] = await Promise.all([
    readForRender("Published quest", () => getPublishedQuest(wikiQuestMode(quest, gameMode), quest)),
    readQuestWiki(quest),
  ]);
  if (published?.slug && published.slug !== slug) throw redirect({ href: `/quests/${published.slug}`, statusCode: 307 });
  const guide = knownSections(wiki?.guide ?? []);
  return {
    gameMode,
    wikiQuest: quest,
    guide,
    items: await linkedItems(gameMode, quest),
    dialogue: knownSections(wiki?.dialogue ?? []),
    slugs: Object.fromEntries(quests.map((entry) => [entry.name, entry.slug])),
    metadata: wikiQuestMetadata(quest),
  };
}
