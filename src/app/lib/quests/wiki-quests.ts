import type { GameMode } from "@/components/game-mode/mode";
import { GAME_MODES } from "@/components/game-mode/mode";
import { questNameKey } from "@/app/lib/search/quest-name";
import { isCommunityGoal } from "@/app/lib/wiki/community-goal";
import { findWikiPage, parseWikiLink, wikiSnapshotDate, type WikiPageRecord } from "@/app/lib/wiki/snapshot";
import type { WikiSection } from "@/app/lib/wiki/wikitext";
import { MAP_NAMES } from "./display";
import type { WikiQuest, WikiQuestPart, WikiQuestRewards } from "./types";

/**
 * Quests in the game that tarkov.dev doesn't have yet, by wiki page title, each line in play order. They're read
 * from the wiki snapshot, and one gives way by itself once tarkov.dev has the quest (see `isSameQuest`), so a title
 * can stay here until someone tidies up. A title without a quest page in the snapshot is skipped. When the wiki
 * renames a page, its old title goes in `formerly`, so the old address redirects.
 */
const WIKI_QUESTS: { title: string; formerly?: string; event?: true }[] = [
  // Season 2 (patch 1.4.0.0, December 2026).
  { title: "Peace Begins with Me" },
  { title: "Lay the Cable" },
  { title: "Rerouting..." },
  { title: "Decapitate the Hydra" },
  { title: "Full Disclosure" },
  { title: "In and Out (UNTAR Control)", formerly: "UNTAR Control: In and Out" },
  { title: "Reshaping the Market" },
  { title: "The Guiding Hand - Failed Retreat" },
  { title: "The Guiding Hand - Trails" },
  { title: "The Guiding Hand - In Beast's Skin" },
  { title: "The Guiding Hand - The Mark" },
  { title: "The Guiding Hand - Blind Ones" },
  { title: "The Guiding Hand - Master of The Dark" },
  { title: "The Guiding Hand - Invitation" },
  { title: "Junction Station" },
  { title: "Christmas Dinner (2026)", event: true },
];

const SEASONAL_ONLY = /must be playing in the seasonal mode/i;
/** Text an editor leaves where they don't know yet. */
const PLACEHOLDER = /^["“']?\s*(tba|tbd|\?+)\s*["”']?\.?$/i;

/** As tarkov.dev slugs a quest's name, so the page keeps its address when tarkov.dev gets the quest. */
function questSlug(title: string) {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const isPlaceholder = (text: string) => PLACEHOLDER.test(text.trim());

/** Wiki text without the lines that only say nobody has written it yet. */
export function knownText(text: string) {
  return text
    .split("\n")
    .filter((line) => !isPlaceholder(line))
    .join("\n")
    .trim();
}

const MAPS = [...new Set([...Object.values(MAP_NAMES), "End of the Line"])];

/** An infobox field's entries, which the snapshot joins with commas. */
function entries(value: string | undefined) {
  return (value ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry && !isPlaceholder(entry));
}

/** The wiki's name for seasonal PVP, as the site says it. */
const modeWords = (text: string) => text.replace(/\bPvP S\b/g, "Seasonal PVP").replace(/\bPvP\/PvE\b/g, "PVP and PVE");

/** A section's list lines, without the quotes and notes around them, and how deep each is. */
function listLines(text: string) {
  return text.split("\n").flatMap((line) => {
    const match = /^(\s*)- (.*\S)\s*$/.exec(line);
    return match && !isPlaceholder(match[2]) ? [{ depth: match[1].length / 2, text: modeWords(match[2]) }] : [];
  });
}

/** The section with that heading, then its subsections. */
function sectionsUnder(page: WikiPageRecord, heading: string): WikiSection[] {
  const start = page.sections.findIndex((section) => section.heading.trim().toLowerCase() === heading);
  if (start < 0) return [];
  const rest = page.sections.slice(start + 1);
  const end = rest.findIndex((section) => section.level <= page.sections[start].level);
  return [page.sections[start], ...(end < 0 ? rest : rest.slice(0, end))];
}

const hasUnknown = (text: string) => text.includes("???");

/** "??? Euros" says there's an amount nobody has written down yet: keep the reward, and say so. */
function rewardText(text: string) {
  return hasUnknown(text) ? `${text.replace(/\?{3,}\s*/g, "").trim()} (amount not known yet)` : text;
}

export function wikiQuestFrom(page: WikiPageRecord, snapshotDate: string, event = false): WikiQuest {
  const text = (heading: string) => sectionsUnder(page, heading).map((section) => section.text).join("\n");
  const requirements = text("requirements");
  const objectives = listLines(text("objectives")).map((line) => {
    const optional = /^\(optional\)\s*/i;
    return { text: line.text.replace(optional, ""), optional: optional.test(line.text) };
  });
  const rewards = sectionsUnder(page, "rewards").flatMap((section, index): WikiQuestRewards[] => {
    const lines = listLines(section.text).map((line) => ({ text: rewardText(line.text), detail: line.depth > 0 }));
    return lines.length > 0 ? [{ heading: index > 0 ? modeWords(section.heading) : null, lines }] : [];
  });
  const located = entries(page.infobox.location);
  // An empty location field with objectives that say where ("… on Woods") still names the map.
  const maps = located.length > 0 ? located : MAPS.filter((map) => objectives.some((objective) => objective.text.includes(` on ${map}`) || objective.text.includes(` from ${map}`)));
  const loyalty = Number(page.infobox["LL requirement"]);
  const guide = text("guide");

  const unknown: WikiQuestPart[] = [];
  if (maps.length === 0) unknown.push("map");
  if (objectives.length === 0) unknown.push("objectives");
  if (rewards.length === 0 || hasUnknown(knownText(text("rewards")))) unknown.push("rewards");
  if (!guide.trim() || guide.split("\n").some(isPlaceholder)) unknown.push("guide");
  return {
    name: page.title,
    slug: questSlug(page.title),
    wikiLink: page.url,
    trader: entries(page.infobox["given by"])[0] ?? null,
    maps,
    after: entries(page.infobox.previous),
    modes: SEASONAL_ONLY.test(requirements) ? ["pvp-season"] : [...GAME_MODES],
    event,
    ...(isCommunityGoal(page) ? { communityGoal: true } : {}),
    lastEdited: page.lastEdited,
    snapshotDate,
    loyaltyLevel: Number.isInteger(loyalty) && loyalty > 0 ? loyalty : null,
    requirements: listLines(requirements).map((line) => line.text),
    leadsTo: entries(page.infobox["leads to"]),
    objectives,
    rewards,
    unknown,
  };
}

let loaded: { snapshotDate: string; quests: WikiQuest[] } | null = null;
const NONE: WikiQuest[] = [];

/** Every quest of WIKI_QUESTS the snapshot has, in order; the same array while the snapshot is. None when it can't be read. */
export async function readWikiQuests(): Promise<WikiQuest[]> {
  try {
    const snapshotDate = await wikiSnapshotDate();
    if (loaded?.snapshotDate === snapshotDate) return loaded.quests;
    const pages = await Promise.all(WIKI_QUESTS.map(async (entry) => ({ ...entry, found: await findWikiPage(entry.title) })));
    const quests = pages.flatMap(({ found, title, formerly, event }) =>
      found?.page.kind === "quest" && found.page.title === title
        ? [{ ...wikiQuestFrom(found.page, snapshotDate, event), ...(formerly ? { formerSlug: questSlug(formerly) } : {}) }]
        : []
    );
    loaded = { snapshotDate, quests };
    return quests;
  } catch (error) {
    console.warn("Wiki quests could not be read:", error instanceof Error ? error.message : error);
    return NONE;
  }
}

/** The wiki tells pages apart with a bracket ("Christmas Dinner (2026)") that the game's name doesn't have. */
export const withoutBracket = (title: string) => title.replace(/\s*\([^)]*\)$/, "");
const plainName = (title: string) => questNameKey(withoutBracket(title));

/** Whether a tarkov.dev task is the wiki's quest: it links the quest's page, or has its name. */
export function isSameQuest(quest: Pick<WikiQuest, "name">, task: { name: string; wikiLink?: string | null }) {
  if (task.wikiLink) {
    try {
      const title = parseWikiLink(task.wikiLink)?.title;
      if (title && questNameKey(title) === questNameKey(quest.name)) return true;
    } catch {
      // A link to another site: go by the name.
    }
  }
  const name = questNameKey(task.name);
  return name === questNameKey(quest.name) || name === plainName(quest.name);
}

/** The mode to show a quest in: the visitor's when the quest is in it, else one it is in. */
export function wikiQuestMode(quest: Pick<WikiQuest, "modes">, gameMode: GameMode): GameMode {
  return quest.modes.includes(gameMode) ? gameMode : quest.modes[0];
}
