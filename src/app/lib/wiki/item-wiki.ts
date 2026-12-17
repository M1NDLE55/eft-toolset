import { groupWikiSections, type WikiPageSection } from "./page-sections";
import { findItemWikiPage, wikiSnapshotDate } from "./snapshot";

export type ItemWikiSection = WikiPageSection;

/** What the item page shows from an item's wiki page. Wiki text is written by anyone: show it as text only. */
export interface ItemWiki {
  title: string;
  url: string;
  lastEdited: string;
  snapshotDate: string;
  facts: { label: string; value: string }[];
  /** Where the item or its lock is found: spawns, key and lock locations, what's behind the lock. */
  whereToFind: ItemWikiSection[];
  /** Everything else: notes, trivia, quest rewards, usage. */
  notes: ItemWikiSection[];
}

// tarkov.dev serves these, or they hold nothing worth reading as text.
const LEFT_OUT = new Set([
  "introduction",
  "description",
  "trading",
  "crafting",
  "hideout",
  "gallery",
  "requirements",
  "mods",
  "see also",
]);
const WHERE = /location|spawn|where to find|behind the lock|loot table/i;

const FACTS: [key: string, label: string][] = [
  ["type", "Type"],
  ["usage", "Opens"],
  ["effect", "Effect"],
  ["effects", "Effects"],
  ["use time", "Use time"],
  ["material", "Material"],
  ["armor", "Armour class"],
  ["armor coverage", "Coverage"],
  ["durability", "Durability"],
  ["capacity", "Capacity"],
  ["caliber", "Calibre"],
  ["loot xp", "Loot XP"],
  ["exam xp", "Examine XP"],
];

/** An infobox value worth showing as a short fact, trimmed; null when empty, too long, or a template's leftover labels. */
export function infoboxFact(raw: string | undefined): string | null {
  const value = raw?.trim();
  // Some infobox templates leave empty labels behind ("Buffs:, Removes:,"); skip those values.
  return value && value.length <= 300 && !/:\s*(,|$)/.test(value) ? value : null;
}

/** Sections that say what an item is for beyond tasks and the hideout: transit fares, story chapters, and so on. */
const USE_HEADINGS = new Set(["notes", "usage"]);
/** Story-chapter, transit, and unlock uses that wiki editors list under Quests (not modeled in tarkov.dev tasks). */
const QUEST_NON_TASK_USE = /\b(?:story chapter|transit|extract(?:ion)?)\b/i;
const MAX_USE_LINES = 12;
const MAX_USE_LINE_CHARS = 300;

/** What an item's wiki page says it is for, as one line per note. */
export interface ItemWikiUses {
  title: string;
  url: string;
  lastEdited: string;
  snapshotDate: string;
  lines: string[];
}

function cleanWikiLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
    .filter(Boolean)
    .map((line) => (line.length > MAX_USE_LINE_CHARS ? `${line.slice(0, MAX_USE_LINE_CHARS - 1).trimEnd()}…` : line));
}

/**
 * The key unlock summary (infobox usage), Notes/Usage lines, and non-task story/transit lines
 * of an item's wiki page, or null when there are none or the page can't be read. These hold uses
 * tarkov.dev doesn't model, such as transit fares, story chapters, and what a key unlocks, so
 * keep-or-sell advice doesn't rest on task and hideout counts alone.
 */
export async function readItemWikiUses(id: string): Promise<ItemWikiUses | null> {
  try {
    const page = await findItemWikiPage(id);
    if (!page) return null;
    const usage = infoboxFact(page.infobox?.usage);
    const lines = [
      ...(usage ? [usage] : []),
      ...page.sections.flatMap((section) => {
        const heading = section.heading.trim().toLowerCase();
        if (USE_HEADINGS.has(heading)) return cleanWikiLines(section.text);
        if (heading === "quests") return cleanWikiLines(section.text).filter((line) => QUEST_NON_TASK_USE.test(line));
        return [];
      }),
    ];
    const unique = [...new Set(lines)].slice(0, MAX_USE_LINES);
    if (unique.length === 0) return null;
    return { title: page.title, url: page.url, lastEdited: page.lastEdited, snapshotDate: await wikiSnapshotDate(), lines: unique };
  } catch (error) {
    console.warn("Item wiki notes could not be read:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** The item's wiki page shaped for the item page, or null when there is none or it can't be read. */
export async function readItemWiki(id: string): Promise<ItemWiki | null> {
  try {
    const page = await findItemWikiPage(id);
    if (!page) return null;
    const sections = groupWikiSections(page.sections, LEFT_OUT);
    const facts = FACTS.flatMap(([key, label]) => {
      const value = infoboxFact(page.infobox[key]);
      return value ? [{ label, value }] : [];
    });
    return {
      title: page.title,
      url: page.url,
      lastEdited: page.lastEdited,
      snapshotDate: await wikiSnapshotDate(),
      facts,
      whereToFind: sections.filter((section) => WHERE.test(section.heading)),
      notes: sections.filter((section) => !WHERE.test(section.heading)),
    };
  } catch (error) {
    console.warn("Item wiki page could not be read:", error instanceof Error ? error.message : error);
    return null;
  }
}
