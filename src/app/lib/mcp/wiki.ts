import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { COMMUNITY_GOAL_NOTE, isCommunityGoal } from "@/app/lib/wiki/community-goal";
import {
  findLeftOutPage,
  findWikiPage,
  isPossibleTitle,
  normalize,
  parseWikiLink,
  searchWiki,
  wikiSnapshotDate,
  type WikiPageRecord,
} from "@/app/lib/wiki/snapshot";
import { WIKI_LICENCE, WIKI_NAME, WIKI_ORIGIN } from "@/app/lib/wiki/wiki-url";
import { INTRODUCTION, type WikiSection } from "@/app/lib/wiki/wikitext";
import type { ToolContext } from "./context";
import { toolDefiner } from "./define-tool";
import { getWikiPageOutput } from "./output-schemas";

// Read longer pages by section.
export const MAX_WIKI_CONTENT_CHARS = 12_000;
// Pages up to this long come back whole; longer ones as their introduction and section list.
export const WHOLE_PAGE_CHARS = 4_000;
const MAX_SECTIONS = 20;
// A summary adds a character page's Biography, Trivia and the like while it stays this short.
export const SUMMARY_CHARS = 3_500;
/** Sections a summary adds after the introduction, in order: lore first, then where to find them. */
const SUMMARY_HEADINGS = ["biography", "background", "description", "trivia", "location", "bosses"];
// An inline heading's text (in a tab or template the page's own headings miss) is cut at this length.
const MAX_INLINE_CHARS = 6_000;

/**
 * Common names the wiki has no page or redirect for, as "Title" or "Title#Section". Keys are
 * normalized titles.
 */
const WIKI_ALIASES: Record<string, string> = {
  goons: "Knight",
  "the goons": "Knight",
  "pmc karma": "Karma",
  pve: "Game modes#PvE and PvE Co-op game mode",
  "pve mode": "Game modes#PvE and PvE Co-op game mode",
  seasonal: "Game modes#Seasonal PvP game mode",
  "seasonal pvp": "Game modes#Seasonal PvP game mode",
  "seasonal mode": "Game modes#Seasonal PvP game mode",
  "ground zero 21": "Ground Zero",
  "ground zero 21+": "Ground Zero",
};

/** The page an alias stands for, as [title, fragment], or null. */
export function wikiAlias(title: string): [string, string | undefined] | null {
  const target = WIKI_ALIASES[title.trim().toLowerCase().replace(/\s+/g, " ")];
  return target ? splitFragment(target) : null;
}

const LEFT_OUT: Record<string, { page: string; instead?: string }> = {
  weapon: {
    page: "a weapon or weapon part page",
    instead: "use get_weapon for a gun, or search_items and get_item for a part",
  },
  ammo: { page: "an ammunition page", instead: "use get_ammo_options, or search_items and get_item" },
  item: { page: "an item page", instead: "use search_items and get_item" },
  historical: { page: "about something removed from the game" },
};

export function registerWikiTools(server: McpServer, context: ToolContext) {
  const define = toolDefiner(server, context);
  define(
    "get_wiki_page",
    {
      outputSchema: getWikiPageOutput,
      inputSchema: {
        page: z.string().trim().min(1).max(500).describe("A title, a wiki link (such as wikiLink), or search text."),
        sections: z
          .array(z.string().trim().min(1).max(200))
          .max(MAX_SECTIONS)
          .optional()
          .describe("Headings to return, with their subsections. Omit for the summary."),
      },
    },
    async ({ page, sections }) => {
      const link = parseWikiLink(page);
      const [asked, askedFragment] = link ? [link.title, link.fragment] : splitFragment(page);
      const alias = wikiAlias(asked);
      const [title, fragment] = alias ? [alias[0], askedFragment ?? alias[1]] : [asked, askedFragment];
      const date = (await wikiSnapshotDate()).slice(0, 10);

      const found = isPossibleTitle(title) ? await findWikiPage(title) : null;
      const wiki = found && alias ? { ...found, redirectedFrom: asked.trim() } : found;
      if (!wiki) {
        const [candidates, leftOut] = await Promise.all([searchWiki(title || page), findLeftOutPage(title || page)]);
        const about = leftOut ? LEFT_OUT[leftOut.kind] : undefined;
        const exact = leftOut !== null && normalize(leftOut.title) === normalize(title);
        let note: string;
        if (leftOut && about && (exact || candidates.length === 0)) {
          const subject = exact ? `"${leftOut.title}" is` : `"${title}" matches "${leftOut.title}",`;
          note = `${subject} ${about.page}, which the wiki snapshot leaves out${about.instead ? `: ${about.instead}` : ""}.`;
          if (candidates.length > 0) note += " Related wiki pages are in candidates.";
        } else {
          note =
            candidates.length > 0
              ? `No page is titled "${title}". Call again with one of the candidate titles.`
              : `Nothing in the wiki snapshot matches "${title}". Try other words.`;
        }
        return {
          found: false,
          candidates,
          note,
          credit: `Titles from the ${WIKI_NAME} (${WIKI_ORIGIN}), ${WIKI_LICENCE.name} (${WIKI_LICENCE.url}), as of ${date}.`,
        };
      }

      const all = pageSections(wiki.page);
      const whole = all.reduce((total, section) => total + section.text.length, 0) <= WHOLE_PAGE_CHARS;
      const notes: string[] = isCommunityGoal(wiki.page) ? [COMMUNITY_GOAL_NOTE] : [];
      let wanted = sections ?? (fragment ? [fragment] : undefined);
      let inline: { heading: string; text: string } | null = null;
      if (!wanted && wiki.redirectedFrom) {
        // A redirect's own title names its subject best ("Cultist Circle" in Hideout#Modules), then its fragment.
        const target = redirectTarget(all, [wiki.redirectedFrom, wiki.redirectFragment]);
        if (typeof target === "string") wanted = [target];
        else if (target) inline = target;
        else if (wiki.redirectFragment) notes.push(`"${wiki.redirectedFrom}" points at a section this page lacks, so this is the page's summary.`);
      }
      const { chosen, missing } = inline
        ? { chosen: [], missing: [] }
        : wanted
          ? selectSections(all, wanted)
          : { chosen: whole ? all.map((_, index) => index) : summary(all), missing: [] };
      const { content, truncatedIn } = inline
        ? { content: inline.text, truncatedIn: null }
        : assemble(all, chosen);
      if (missing.length > 0) notes.push(`No section matches ${missing.map((name) => `"${name}"`).join(", ")}; see sections.`);
      if (!inline && !wanted && !whole) notes.push("This is the page's summary. Ask for other sections by heading.");
      if (truncatedIn !== null) {
        notes.push(
          `Content was cut at ${MAX_WIKI_CONTENT_CHARS.toLocaleString("en-US")} characters, in "${truncatedIn}". Ask for later sections by heading.`
        );
      }
      return {
        found: true,
        title: wiki.page.title,
        url: wiki.page.url,
        lastEdited: wiki.page.lastEdited,
        revisionId: wiki.page.revisionId,
        ...(wiki.redirectedFrom ? { redirectedFrom: wiki.redirectedFrom } : {}),
        ...(wiki.matchedBy === "search" ? { matchedBy: wiki.matchedBy } : {}),
        sections: all.map((section) => ({ heading: section.heading, level: section.level, chars: section.text.length })),
        ...(missing.length > 0 ? { missingSections: missing } : {}),
        content,
        ...(truncatedIn !== null ? { truncated: true } : {}),
        ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
        credit: credit(wiki.page, date),
      };
    }
  );
}

function pageSections(page: WikiPageRecord): WikiSection[] {
  const fields = Object.entries(page.infobox).map(([key, value]) => `${key}: ${value}`).join("\n");
  if (!fields) return page.sections;
  const [first, ...rest] = page.sections;
  if (first && isIntroduction(first)) return [{ ...first, text: first.text ? `${fields}\n\n${first.text}` : fields }, ...rest];
  return [{ heading: INTRODUCTION, level: 1, text: fields }, ...page.sections];
}

/** A section and its subsections, as indexes. */
function withSubsections(all: WikiSection[], start: number) {
  const chosen = [start];
  if (isIntroduction(all[start])) return chosen;
  for (let index = start + 1; index < all.length && all[index].level > all[start].level; index += 1) chosen.push(index);
  return chosen;
}

/**
 * The introduction, then a character or location page's Biography, Description, Trivia,
 * Location, and Bosses while they fit in SUMMARY_CHARS (Biography always), so one call gives
 * the lore. Other pages start with their first section.
 */
export function summary(all: WikiSection[]) {
  const first = all.findIndex((section) => section.text);
  if (first < 0) return [];
  const chosen = withSubsections(all, first);
  if (!isIntroduction(all[first])) return chosen;
  const size = (indexes: number[]) => indexes.reduce((total, index) => total + all[index].text.length, 0);
  let total = size(chosen);
  for (const name of SUMMARY_HEADINGS) {
    const start = all.findIndex((section, index) => index !== first && section.level === 2 && normalize(section.heading) === name);
    if (start < 0) continue;
    const part = withSubsections(all, start).filter((index) => !chosen.includes(index));
    const added = size(part);
    if (added === 0 || (name !== "biography" && total + added > SUMMARY_CHARS)) continue;
    chosen.push(...part);
    total += added;
  }
  return chosen.toSorted((a, b) => a - b);
}

/**
 * Where a redirect should land: the heading named like the redirect's title or else its fragment
 * (returned as that heading), else the text under an inline heading of that name (in a tab
 * or template), else null.
 */
function redirectTarget(all: WikiSection[], names: (string | undefined)[]): string | { heading: string; text: string } | null {
  const wanted = names.filter((name): name is string => Boolean(name?.trim()));
  for (const name of wanted) {
    const target = normalize(name);
    const section = all.find((entry) => !isIntroduction(entry) && normalize(entry.heading) === target);
    if (section) return section.heading;
  }
  for (const name of wanted) {
    const text = inlineSection(all, name);
    if (text) return { heading: name, text };
  }
  return null;
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Text under "===Name===" left inside a section (tabs and templates keep their headings as text),
 * up to the next heading at its level or above.
 */
export function inlineSection(all: WikiSection[], name: string): string | null {
  const heading = new RegExp(`(={2,6})[ \\t]*${escapeRegExp(name.trim())}[ \\t]*\\1`, "i");
  for (const section of all) {
    const match = heading.exec(section.text);
    if (!match) continue;
    const level = match[1].length;
    const rest = section.text.slice(match.index + match[0].length);
    const next = new RegExp(`(?:^|[\\n;]\\s*)={2,${level}}[^=\\n]+={2,${level}}(?!=)`).exec(rest);
    const body = (next ? rest.slice(0, next.index) : rest).replace(/^[\s;]+/, "").trimEnd();
    const text = `${"#".repeat(level)} ${name.trim()}\n${body}`;
    return text.length > MAX_INLINE_CHARS ? `${text.slice(0, MAX_INLINE_CHARS).trimEnd()}…` : text;
  }
  return null;
}

function credit(page: WikiPageRecord, date: string) {
  return `From "${page.title}" on the ${WIKI_NAME} (${page.url}) by its contributors (${page.url}?action=history), ${WIKI_LICENCE.name} (${WIKI_LICENCE.url}). Adapted: converted to plain text from the wiki's pages as of ${date}. Non-commercial use only.`;
}

function splitFragment(text: string): [string, string | undefined] {
  const at = text.indexOf("#");
  if (at < 0) return [text.trim(), undefined];
  return [text.slice(0, at).trim(), text.slice(at + 1).trim() || undefined];
}

function isIntroduction(section: WikiSection) {
  return section.heading === INTRODUCTION && section.level === 1;
}

function selectSections(all: WikiSection[], wanted: string[]) {
  const picked = new Set<number>();
  const missing: string[] = [];
  const headings = all.map((section) => normalize(section.heading));
  for (const name of wanted) {
    const target = normalize(name);
    const matches = (test: (heading: string) => boolean) =>
      headings.flatMap((heading, index) => (heading && test(heading) ? [index] : []));
    let found = matches((heading) => heading === target);
    if (found.length === 0) found = matches((heading) => heading.includes(target) || target.includes(heading));
    if (found.length === 0 && target.length >= 6) found = matches((heading) => heading.startsWith(target.slice(0, 6)));
    if (!target || found.length === 0 || (found.length > 1 && headings[found[0]] !== target)) {
      missing.push(name);
      continue;
    }
    const start = found[0];
    picked.add(start);
    if (isIntroduction(all[start])) continue;
    for (let index = start + 1; index < all.length && all[index].level > all[start].level; index += 1) picked.add(index);
  }
  return { chosen: [...picked].toSorted((a, b) => a - b), missing };
}

function assemble(all: WikiSection[], chosen: number[]) {
  const blocks = chosen.flatMap((index, position) => {
    const section = all[index];
    const next = all[chosen[position + 1]];
    if (!section.text && !(next && next.level > section.level)) return [];
    if (isIntroduction(section)) return [{ heading: section.heading, text: section.text }];
    const heading = `${"#".repeat(section.level)} ${section.heading}`;
    return [{ heading: section.heading, text: section.text ? `${heading}\n${section.text}` : heading }];
  });
  let content = "";
  for (const block of blocks) {
    const joined = content ? `${content}\n\n${block.text}` : block.text;
    if (joined.length <= MAX_WIKI_CONTENT_CHARS) {
      content = joined;
      continue;
    }
    const cut = joined.lastIndexOf("\n", MAX_WIKI_CONTENT_CHARS);
    content = joined.slice(0, cut > MAX_WIKI_CONTENT_CHARS / 2 ? cut : MAX_WIKI_CONTENT_CHARS).trimEnd();
    return { content, truncatedIn: block.heading };
  }
  return { content, truncatedIn: null };
}
