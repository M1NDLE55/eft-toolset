// Brings a dump's pages up to date from the wiki's live API (see DATA_ARCHITECTURE.md).
import { wikitextToPage } from "../src/app/lib/wiki/wikitext.ts";
import { WIKI_API, apiGet } from "./wiki-image-credits.mjs";
import { classify } from "./wiki-snapshot.mjs";

const PAGES_PER_REQUEST = 50;
// A page this long that loses half its text or sections was more likely blanked or vandalised than tidied.
const SHRINK_FROM_CHARS = 600;
const KEPT_SHARE = 0.5;
// Fewer characters of readable text than this is an empty page someone has only just started.
const MIN_TEXT_CHARS = 60;
const FOR_DELETION = /\{\{\s*(delete|deletion|speedy|candidates? for deletion|vandalism)\b/i;

/**
 * @typedef {{ pageId?: number, title: string, redirect?: string, revisionId: number, lastEdited: string, wikitext: string }} WikiPage
 * @typedef {{ pageid: number, title: string, lastrevid: number }} ListedPage
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every answer to a query, following its continuation, one request after another. */
async function* queryAll(params, options) {
  let next = {};
  do {
    const body = await apiGet({ action: "query", ...params, ...next }, options);
    yield body.query?.pages ?? [];
    next = body.continue ?? null;
    if (next) await sleep(options.delayMs);
  } while (next);
}

/** Every main-namespace page the wiki has now, with its latest revision. @returns {Promise<ListedPage[]>} */
async function listPages(options) {
  const pages = [];
  const params = { generator: "allpages", gapnamespace: "0", gaplimit: "500", prop: "info" };
  for await (const batch of queryAll(params, options)) pages.push(...batch);
  return pages.filter((page) => page.ns === 0 && page.lastrevid);
}

/** @returns {Promise<WikiPage[]>} */
async function readPages(ids, options) {
  const pages = [];
  for (let start = 0; start < ids.length; start += PAGES_PER_REQUEST) {
    await sleep(options.delayMs);
    const pageids = ids.slice(start, start + PAGES_PER_REQUEST).join("|");
    const params = { pageids, prop: "revisions", rvprop: "ids|timestamp|content", rvslots: "main" };
    for await (const batch of queryAll(params, options)) {
      for (const page of batch) {
        const revision = page.revisions?.[0];
        const wikitext = revision?.slots?.main?.content;
        if (page.ns !== 0 || typeof wikitext !== "string") continue;
        // As readDumpPages gives it: the target with its section.
        const link = /^\s*#REDIRECT\s*:?\s*\[\[([^\]|]+)/i.exec(wikitext)?.[1];
        pages.push({
          pageId: page.pageid,
          title: page.title,
          redirect: link ? redirectTarget(link) : undefined,
          revisionId: revision.revid,
          lastEdited: revision.timestamp,
          wikitext,
        });
      }
    }
  }
  return pages;
}

function redirectTarget(link) {
  const [title, fragment] = link.replace(/^:/, "").replace(/_/g, " ").split("#").map((part) => part.trim());
  return `${title.charAt(0).toUpperCase()}${title.slice(1)}${fragment ? `#${fragment}` : ""}`;
}

function measure(page) {
  const { infobox, sections } = wikitextToPage(page.wikitext, page.title);
  const fields = Object.values(infobox);
  return {
    chars: [...fields, ...sections.map((section) => section.text)].reduce((total, text) => total + text.length, 0),
    sections: sections.length,
    infobox: fields.length > 0,
  };
}

/** Why the live page shouldn't be taken, or null when it's fine. `before` is the dump's version. */
export function holdBack(live, before) {
  if (live.redirect) return null;
  // A slip while creating a page; the wiki has or will have the same page under its proper title.
  if (!before && (live.title.match(/"/g) ?? []).length % 2 === 1) return "stray quote in its title";
  if (FOR_DELETION.test(live.wikitext)) return "marked for deletion";
  const now = measure(live);
  if (now.chars < MIN_TEXT_CHARS && !(before && measure(before).chars < MIN_TEXT_CHARS)) return "empty";
  if (!before || before.redirect) return null;
  const was = measure(before);
  if (was.infobox && !now.infobox) return "lost its infobox";
  if (was.chars >= SHRINK_FROM_CHARS && now.chars < was.chars * KEPT_SHARE) return `shrank from ${was.chars} to ${now.chars} characters`;
  if (was.sections >= 4 && now.sections < was.sections * KEPT_SHARE) return `went from ${was.sections} to ${now.sections} sections`;
  const [kindWas, kindNow] = [classify(before), classify(live)];
  if (kindWas.kept && !kindNow.kept && kindNow.kind !== "historical") return `no longer reads as a ${kindWas.kind} page`;
  return null;
}

/**
 * The dump's pages with every page created, edited or moved since taken from the live wiki instead. Revision ids
 * only grow, so those are the pages whose latest revision is above the dump's highest. A page the wiki no longer
 * has, or whose live version `holdBack` refuses, stays as the dump has it.
 *
 * @param {WikiPage[]} dumpPages
 * @param {{ fetch?: typeof globalThis.fetch, userAgent?: string, delayMs?: number, now?: () => Date }} [options]
 */
export async function topUpPages(dumpPages, { fetch = globalThis.fetch, userAgent = "", delayMs = 1000, now = () => new Date() } = {}) {
  const options = { fetch, userAgent, delayMs };
  const afterRevision = dumpPages.reduce((highest, page) => Math.max(highest, page.revisionId), 0);
  const fetchedAt = now().toISOString();
  const listed = await listPages(options);
  // A short list is a failed read, not a wiki that lost its pages.
  if (listed.length < dumpPages.length * 0.95) throw new Error(`The wiki listed ${listed.length} pages; the dump has ${dumpPages.length}.`);
  const live = await readPages(listed.filter((page) => page.lastrevid > afterRevision).map((page) => page.pageid), options);

  const pages = new Map(dumpPages.map((page) => [page.title, page]));
  const dumpById = new Map(dumpPages.map((page) => [page.pageId, page]));
  const titleNow = new Map(listed.map((page) => [page.pageid, page.title]));
  const titles = new Set(listed.map((page) => page.title));
  const gone = [];
  for (const page of dumpPages) {
    if (titles.has(page.title)) continue;
    // Moved without leaving a redirect: only its new title counts. Else deleted: keep what the dump says.
    if (titleNow.has(page.pageId)) pages.delete(page.title);
    else gone.push(page.title);
  }
  const added = [];
  const changed = [];
  const heldBack = [];
  for (const page of live) {
    const before = dumpById.get(page.pageId) ?? pages.get(page.title);
    const reason = holdBack(page, before);
    if (reason) {
      heldBack.push({ title: page.title, reason });
      // Under its new title when it also moved.
      if (before) pages.set(page.title, { ...before, title: page.title });
      continue;
    }
    pages.set(page.title, page);
    (before ? changed : added).push(page.title);
  }
  return {
    pages: [...pages.values()],
    topUp: { api: WIKI_API, fetchedAt, afterRevision, added: added.length, changed: changed.length, heldBack, gone },
    added,
    changed,
  };
}
