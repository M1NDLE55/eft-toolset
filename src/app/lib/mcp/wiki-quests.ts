import { getPublishedQuest } from "@/app/lib/api/tarkov-server";
import { InputError } from "@/app/lib/input-error";
import type { QuestList, WikiQuest, WikiQuestPart, WikiQuestSummary } from "@/app/lib/quests/types";
import { readWikiQuests, wasCalled, wikiQuestMode, withoutBracket } from "@/app/lib/quests/wiki-quests";
import { questNameKey } from "@/app/lib/search/quest-name";
import { COMMUNITY_GOAL_NOTE } from "@/app/lib/wiki/community-goal";
import { WIKI_LICENCE, WIKI_NAME } from "@/app/lib/wiki/wiki-url";
import type { GameMode, ToolContext } from "./context";

/** The quest tools' answers for quests only the wiki has so far (see src/app/lib/quests/wiki-quests.ts). */

const PART: Record<WikiQuestPart, string> = {
  map: "which map it's on",
  objectives: "objectives",
  rewards: "some or all rewards",
  guide: "how to do it",
};

/** The page a reference links to, on this site or the wiki; null for anything else. */
function linkedPage(reference: string) {
  const path = /\/(?:quests|wiki)\/([^/?#]+)/.exec(reference)?.[1];
  if (!path) return null;
  try {
    return decodeURIComponent(path).replaceAll("_", " ");
  } catch {
    return path;
  }
}

/** Whether a page's slug or title is the quest's, now or before a rename. */
const isPageOf = (quest: WikiQuest, page: string) =>
  quest.slug === page.toLowerCase() || questNameKey(quest.name) === questNameKey(page) || wasCalled(quest, page);

/**
 * The wiki quest a reference names. "exact": its slug, link or name, now or before a rename, or the name without its
 * line ("Blind Ones") or year. "partial": the only one with the text in its name. A quest in another mode is found
 * too, unless tarkov.dev has it.
 */
export async function findWikiQuest(list: QuestList, gameMode: GameMode, reference: string, match: "exact" | "partial"): Promise<WikiQuest | null> {
  const page = (linkedPage(reference) ?? reference).trim();
  const wanted = questNameKey(page);
  if (!wanted) return null;
  const here = new Set(list.wikiQuests?.map((quest) => quest.slug));
  const quests = (await readWikiQuests()).filter((quest) => here.has(quest.slug) || !quest.modes.includes(gameMode));
  const full = quests.find((quest) => isPageOf(quest, page));
  let found = full ? [full] : [];
  if (!full && !list.quests.some((quest) => questNameKey(quest.name) === wanted)) {
    found = quests.filter((quest) =>
      match === "partial"
        ? [quest.name, ...(quest.formerly ?? [])].some((name) => ` ${questNameKey(name)} `.includes(` ${wanted} `))
        : [withoutBracket(quest.name), quest.name.split(" - ").slice(1).join(" - ")].some((name) => name && questNameKey(name) === wanted)
    );
  }
  if (found.length > 1) {
    const candidates = found.map((quest) => quest.name);
    throw new InputError(`Several quests match "${reference.trim()}": ${candidates.join("; ")}. Give the full name.`, { candidates });
  }
  const [quest] = found;
  if (!quest) return null;
  const elsewhere = !quest.modes.includes(gameMode);
  return elsewhere && (await getPublishedQuest(wikiQuestMode(quest, gameMode), quest)) ? null : quest;
}

/**
 * tarkov.dev's slug for a wiki quest it has since published, when the reference is the wiki version's slug, link or
 * full name; null otherwise. The quest page redirects those the same way.
 */
export async function publishedWikiQuestSlug(gameMode: GameMode, reference: string): Promise<string | null> {
  const page = (linkedPage(reference) ?? reference).trim();
  if (!questNameKey(page)) return null;
  const quest = (await readWikiQuests()).find((entry) => isPageOf(entry, page));
  return quest ? ((await getPublishedQuest(wikiQuestMode(quest, gameMode), quest))?.slug ?? null) : null;
}

/** Progress is kept by tarkov.dev's ids: say so, rather than complete a quest with a similar name. */
export async function refuseWikiQuestProgress(list: QuestList, gameMode: GameMode, reference: string) {
  const quest = await findWikiQuest(list, gameMode, reference, "exact");
  if (quest) throw new InputError(`${quest.name} is only on the wiki so far, so its progress can't be tracked yet. Nothing was changed.`);
}

export function listedWikiQuest(context: ToolContext, quest: WikiQuestSummary) {
  return {
    name: quest.name,
    trader: quest.trader,
    maps: quest.maps,
    ...(quest.after.length ? { after: quest.after } : {}),
    ...(quest.event ? { event: true } : {}),
    ...(quest.communityGoal ? { communityGoal: true } : {}),
    url: `${context.origin}/quests/${quest.slug}`,
    wikiLink: quest.wikiLink,
  };
}

export function describeWikiQuest(context: ToolContext, gameMode: GameMode, quest: WikiQuest) {
  const mode = wikiQuestMode(quest, gameMode);
  return {
    gameMode,
    ...(mode !== gameMode ? { fromGameMode: mode } : {}),
    id: null,
    name: quest.name,
    url: `${context.origin}/quests/${quest.slug}`,
    trader: quest.trader,
    minLevel: null,
    ...(quest.event ? { event: true } : {}),
    ...(quest.communityGoal ? { communityGoal: COMMUNITY_GOAL_NOTE } : {}),
    gameModes: quest.modes,
    wikiLink: quest.wikiLink,
    maps: quest.maps,
    ...(quest.loyaltyLevel !== null ? { loyaltyLevel: quest.loyaltyLevel } : {}),
    ...(quest.requirements.length ? { requirements: quest.requirements } : {}),
    requires: quest.after.map((name) => ({ name })),
    unlocks: quest.leadsTo.map((name) => ({ name })),
    objectives: quest.objectives.map((objective) => ({ description: objective.text, ...(objective.optional ? { optional: true } : {}) })),
    neededItems: [],
    rewards: quest.rewards.flatMap((group) => group.lines.map((line) => (group.heading ? `${group.heading}: ${line.text}` : line.text))),
    ...(quest.unknown.length ? { notKnownYet: quest.unknown.map((part) => PART[part]) } : {}),
    source: `Only the wiki has this quest so far: tarkov.dev doesn't list it, so its level isn't known and progress can't be tracked. From "${quest.name}" on the ${WIKI_NAME} (${quest.wikiLink}) by its contributors, ${WIKI_LICENCE.name} (${WIKI_LICENCE.url}), as of ${quest.snapshotDate.slice(0, 10)}. Don't guess what it leaves out.`,
  };
}
