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
 * renames a page, its old title is added to `formerly`, so the old address redirects and the old name still finds it.
 */
const WIKI_QUESTS: { title: string; formerly?: string[]; event?: true }[] = [
  // Season 2 (patch 1.4.0.0, December 2026).
  { title: "Peace Begins with Me" },
  { title: "Lay the Cable" },
  { title: "Rerouting..." },
  { title: "Decapitate the Hydra" },
  { title: "Full Disclosure" },
  { title: "Vanguard" },
  { title: "Radio Silence" },
  { title: "In and Out (2026)", formerly: ["UNTAR Control: In and Out", "In and Out (UNTAR Control)"] },
  { title: "Reshaping the Market" },
  { title: "The Guiding Hand - Failed Retreat" },
  { title: "The Guiding Hand - Trails" },
  { title: "The Guiding Hand - In Beast's Skin" },
  { title: "The Guiding Hand - The Mark" },
  { title: "The Guiding Hand - Blind Ones" },
  { title: "The Guiding Hand - Master of The Dark" },
  { title: "The Guiding Hand - Invitation" },
  { title: "The Guiding Hand - Price of Scientific Discovery" },
  { title: "Break the Leash" },
  { title: "No Knock Entry" },
  { title: "Clear Your Head" },
  { title: "Junction Station" },
  { title: "Risk Management" },
  { title: "Suspicious Med History" },
  { title: "Strategic Reserve - Reconnaissance" },
  { title: "Strategic Reserve - Bunker" },
  { title: "Strategic Reserve - Securing the Perimeter" },
  { title: "Strategic Reserve - Comms Check" },
  { title: "Sunset of the Old World - Part 1" },
  { title: "Sunset of the Old World - Part 2" },
  { title: "No One Walks Away from This Business" },
  { title: "Christmas Dinner (2026)", event: true },
  { title: "Cheer Up (2026)", event: true },
  { title: "Holiday Beyond the Means (2026)", event: true },
  { title: "Illegal Logging (2026)", event: true },
  // Winter Drops 2027: the middle five are side by side.
  { title: "Undesirable Elements", event: true },
  { title: "A Package for Good People", event: true },
  { title: "Supply Disruptions", event: true },
  { title: "Empty Shelves", event: true },
  { title: "Shortage (Winter Drops 2027)", event: true },
  { title: "Winter Stockpile", event: true },
  { title: "Who's in Charge Here", event: true },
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

/** Whether the wiki's page had this title, or our page this slug, before a rename. */
export const wasCalled = (quest: Pick<WikiQuest, "formerly">, reference: string) =>
  Boolean(quest.formerly?.some((title) => questSlug(title) === questSlug(reference)));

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

/** The section with that heading (some pages have "Requirement" for "Requirements"), then its subsections. */
function sectionsUnder(page: WikiPageRecord, heading: string): WikiSection[] {
  const headings = [heading, heading.replace(/s$/, "")];
  const start = page.sections.findIndex((section) => headings.includes(section.heading.trim().toLowerCase()));
  if (start < 0) return [];
  const rest = page.sections.slice(start + 1);
  const end = rest.findIndex((section) => section.level <= page.sections[start].level);
  return [page.sections[start], ...(end < 0 ? rest : rest.slice(0, end))];
}

/** The names under "Item name" in a section's tables; a cell can hold several ("A; or; B"). */
function tableItemNames(text: string) {
  const names: string[] = [];
  let column = -1;
  for (const line of text.split("\n")) {
    if (!line.startsWith("|")) {
      column = -1;
      continue;
    }
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const heading = cells.findIndex((cell) => cell.toLowerCase() === "item name");
    if (heading >= 0) column = heading;
    else if (column >= 0) names.push(...(cells[column] ?? "").split(";").map((name) => name.trim()).filter((name) => name && name.toLowerCase() !== "or" && !isPlaceholder(name)));
  }
  return names;
}

const hasUnknown = (text: string) => text.includes("???");

/** "??? Euros" or "???,??? Roubles" says there's an amount nobody has written down yet: keep the reward, and say so. */
function rewardText(text: string) {
  return hasUnknown(text) ? `${text.replace(/\?{3,}(?:[,. ]\?{3,})*\s*/g, "").trim()} (amount not known yet)` : text;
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
  const rewardSections = new Set(sectionsUnder(page, "rewards"));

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
    itemNames: [...new Set(page.sections.flatMap((section) => (rewardSections.has(section) ? [] : tableItemNames(section.text))))],
    rewards,
    unknown,
  };
}

/** The wiki tells pages apart with a bracket ("Christmas Dinner (2026)") that the game's name doesn't have. */
export const withoutBracket = (title: string) => title.replace(/\s*\([^)]*\)$/, "");
const plainName = (title: string) => questNameKey(withoutBracket(title));

/** The other quest whose page has this title without its bracket: "Shortage" for "Shortage (Winter Drops 2027)". */
async function findNamesake(title: string): Promise<WikiQuest["namesake"]> {
  const plain = withoutBracket(title);
  if (plain === title) return undefined;
  const page = (await findWikiPage(plain))?.page;
  if (page?.kind !== "quest" || questNameKey(page.title) !== questNameKey(plain)) return undefined;
  return { trader: entries(page.infobox["given by"])[0] ?? null };
}

/**
 * The full title of the quest a before or after link means: the wiki leaves the bracket out of those. When another
 * quest has the bare name, it only means this one if this one links back; otherwise the name stays as the wiki has it.
 */
function linkedName(quests: WikiQuest[], from: WikiQuest, name: string, back: "after" | "leadsTo") {
  if (quests.some((quest) => quest.name === name)) return name;
  const sameName = quests.filter((quest) => plainName(quest.name) === questNameKey(name));
  const linkingBack = sameName.filter((quest) => quest[back].some((other) => [questNameKey(from.name), plainName(from.name)].includes(questNameKey(other))));
  const meant = linkingBack.length > 0 ? linkingBack : sameName.filter((quest) => !quest.namesake);
  return meant.length === 1 ? meant[0].name : name;
}

let loaded: { snapshotDate: string; quests: WikiQuest[] } | null = null;
const NONE: WikiQuest[] = [];

/** Every quest of WIKI_QUESTS the snapshot has, in order; the same array while the snapshot is. None when it can't be read. */
export async function readWikiQuests(): Promise<WikiQuest[]> {
  try {
    const snapshotDate = await wikiSnapshotDate();
    if (loaded?.snapshotDate === snapshotDate) return loaded.quests;
    const pages = await Promise.all(
      WIKI_QUESTS.map(async (entry) => ({ ...entry, found: await findWikiPage(entry.title), namesake: await findNamesake(entry.title) }))
    );
    const read = pages.flatMap(({ found, title, formerly, event, namesake }): WikiQuest[] =>
      found?.page.kind === "quest" && found.page.title === title
        ? [{ ...wikiQuestFrom(found.page, snapshotDate, event), ...(formerly ? { formerly } : {}), ...(namesake ? { namesake } : {}) }]
        : []
    );
    const quests = read.map((quest) => ({
      ...quest,
      after: quest.after.map((name) => linkedName(read, quest, name, "leadsTo")),
      leadsTo: quest.leadsTo.map((name) => linkedName(read, quest, name, "after")),
    }));
    loaded = { snapshotDate, quests };
    return quests;
  } catch (error) {
    console.warn("Wiki quests could not be read:", error instanceof Error ? error.message : error);
    return NONE;
  }
}

/**
 * Whether a tarkov.dev task is the wiki's quest: it links the quest's page, or has its name. The name without its
 * bracket can be another quest's too, so it doesn't count when the task links a page with another bracket ("Christmas
 * Dinner (2024)") or has another trader, nor, where the wiki has another quest of that name, unless the trader tells
 * them apart. A link to the bare name decides nothing: tarkov.dev may link by name.
 */
export function isSameQuest(
  quest: Pick<WikiQuest, "name" | "trader" | "namesake" | "formerly">,
  task: { name: string; trader: string | null; wikiLink?: string | null }
) {
  let linked: string | undefined;
  try {
    linked = task.wikiLink ? parseWikiLink(task.wikiLink)?.title : undefined;
  } catch {
    // A link to another site: go by the name.
  }
  if (linked && (questNameKey(linked) === questNameKey(quest.name) || wasCalled(quest, linked))) return true;
  const name = questNameKey(task.name);
  if (name === questNameKey(quest.name)) return true;
  if (name !== plainName(quest.name) || (linked && withoutBracket(linked) !== linked)) return false;
  const trader = task.trader && questNameKey(task.trader);
  const giver = quest.trader && questNameKey(quest.trader);
  if (trader && giver && trader !== giver) return false;
  if (!quest.namesake) return true;
  return Boolean(trader && giver && quest.namesake.trader && questNameKey(quest.namesake.trader) !== giver);
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Takes a whole name out of the text, everywhere it stands; null when it isn't there. */
function withoutName(text: string, name: string): string | null {
  let rest = text;
  let found = false;
  for (let at = rest.indexOf(name); at >= 0; at = rest.indexOf(name, at + 1)) {
    const end = at + name.length;
    if (LETTER_OR_DIGIT.test(rest[at - 1] ?? "") || LETTER_OR_DIGIT.test(rest[end] ?? "")) continue;
    found = true;
    rest = rest.slice(0, at) + "\n".repeat(name.length) + rest.slice(end);
  }
  return found ? rest : null;
}

/**
 * The items a wiki quest names, by their full name, in its objectives or its page's item tables. Being named doesn't
 * say how many it takes, or that it takes any: an item can be a key, a tool or one of several that will do. Where a
 * name holds a shorter one, only the longer counts.
 */
export function itemsNamedBy<T extends { name: string }>(quest: Pick<WikiQuest, "objectives" | "itemNames">, items: readonly T[]): T[] {
  const listed = new Set(quest.itemNames.map((name) => name.toLowerCase()));
  let text = quest.objectives.map((objective) => objective.text).join("\n").toLowerCase();
  const candidates = items
    .map((item) => ({ item, name: item.name.toLowerCase() }))
    .filter(({ name }) => name && (listed.has(name) || text.includes(name)));
  const named = new Set<string>();
  for (const name of [...new Set(candidates.map((entry) => entry.name))].sort((a, b) => b.length - a.length)) {
    const rest = withoutName(text, name);
    if (rest !== null) text = rest;
    if (rest !== null || listed.has(name)) named.add(name);
  }
  return candidates.filter((entry) => named.has(entry.name)).map((entry) => entry.item);
}

/** The mode to show a quest in: the visitor's when the quest is in it, else one it is in. */
export function wikiQuestMode(quest: Pick<WikiQuest, "modes">, gameMode: GameMode): GameMode {
  return quest.modes.includes(gameMode) ? gameMode : quest.modes[0];
}
