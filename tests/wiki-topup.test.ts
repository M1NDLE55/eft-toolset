// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildSnapshotFromPages } from "../scripts/wiki-snapshot.mjs";
import { holdBack, topUpPages } from "../scripts/wiki-topup.mjs";
import { FIXTURE_SOURCE } from "./fixtures/wiki";

const LONG = "The quest is given by a trader and has several steps that take a while to do. ".repeat(12);
const quest = (body = LONG, node = "") =>
  `{{Infobox quest\n|given by = [[Jaeger]]\n${node ? `|node = ${node}\n` : ""}}}\n==Objectives==\n* ${body}\n==Rewards==\n* 1 EXP\n==Guide==\n${body}\n[[Category:Quests]]`;

interface Page {
  pageId: number;
  title: string;
  redirect: string | undefined;
  revisionId: number;
  lastEdited: string;
  wikitext: string;
}
const page = (pageId: number, title: string, revisionId: number, wikitext = quest()): Page => ({ pageId, title, redirect: undefined, revisionId, lastEdited: "2026-12-26T00:00:00Z", wikitext });

/** The wiki's API over these pages, a few per answer so continuation is followed. */
function wiki(pages: Page[]) {
  const asked: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    const params = new URL(url).searchParams;
    let body: unknown;
    if (params.get("generator") === "allpages") {
      const start = Number(params.get("gapcontinue") ?? 0);
      body = {
        ...(start + 2 < pages.length ? { continue: { gapcontinue: String(start + 2), continue: "-||" } } : {}),
        query: { pages: pages.slice(start, start + 2).map((entry) => ({ pageid: entry.pageId, ns: 0, title: entry.title, lastrevid: entry.revisionId })) },
      };
    } else {
      const ids = params.get("pageids")!.split("|").map(Number);
      asked.push(...pages.filter((entry) => ids.includes(entry.pageId)).map((entry) => entry.title));
      body = {
        query: {
          pages: pages
            .filter((entry) => ids.includes(entry.pageId))
            .map((entry) => ({ pageid: entry.pageId, ns: 0, title: entry.title, revisions: [{ revid: entry.revisionId, timestamp: entry.lastEdited, slots: { main: { content: entry.wikitext } } }] })),
        },
      };
    }
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, asked };
}

const run = (dump: Page[], live: Page[]) => {
  const api = wiki(live);
  return topUpPages(dump, { fetch: api.fetch, userAgent: "test", delayMs: 0, now: () => new Date("2026-12-27T00:00:00Z") }).then((result) => ({ ...result, asked: api.asked }));
};

describe("topping up the wiki snapshot", () => {
  const dump = [page(1, "Same", 10), page(2, "Edited", 20), page(3, "Old name", 5), page(4, "Deleted", 6), ...Array.from({ length: 40 }, (_, index) => page(100 + index, `Filler ${index}`, 7))];
  const filler = dump.slice(4);

  it("reads only pages changed since the dump, and lays them over it", async () => {
    const { pages, topUp, added, changed, asked } = await run(dump, [
      dump[0],
      page(2, "Edited", 30, quest(`${LONG} More.`)),
      { ...page(9, "Old name", 32, "#REDIRECT [[New name#guide]]") },
      page(3, "New name", 31),
      page(8, "Brand new", 33),
      ...filler,
    ]);
    const byTitle = new Map(pages.map((entry) => [entry.title, entry]));
    expect(asked.sort()).toEqual(["Brand new", "Edited", "New name", "Old name"]);
    expect(byTitle.get("Edited")!.wikitext).toContain("More.");
    expect(byTitle.get("Old name")!.redirect).toBe("New name#guide");
    expect(byTitle.get("New name")!.redirect).toBeUndefined();
    expect(added).toEqual(["Brand new"]);
    expect(changed).toContain("New name");
    // Deleted on the wiki: kept as the dump has it, and reported.
    expect(byTitle.has("Deleted")).toBe(true);
    expect(topUp).toMatchObject({ afterRevision: 20, gone: ["Deleted"], heldBack: [] });
  });

  it("keeps the dump's version of a damaged page, and leaves out junk", async () => {
    const { pages, topUp } = await run(dump, [
      dump[0],
      page(2, "Edited", 30, "lol"),
      ...dump.slice(2, 4),
      page(8, 'Brand new"', 33),
      page(9, "Empty", 34, ""),
      ...filler,
    ]);
    const byTitle = new Map(pages.map((entry) => [entry.title, entry]));
    expect(byTitle.get("Edited")).toMatchObject({ revisionId: 20 });
    expect(byTitle.has('Brand new"')).toBe(false);
    expect(byTitle.has("Empty")).toBe(false);
    expect(topUp.heldBack.map((entry: { title: string }) => entry.title).sort()).toEqual(['Brand new"', "Edited", "Empty"]);
  });

  it("refuses a page list that is much shorter than the dump", async () => {
    await expect(run(dump, filler.slice(0, 5))).rejects.toThrow(/listed/);
  });

  it("holds back a page that lost its infobox or most of its text, not an ordinary edit", () => {
    const before = page(1, "Quest", 1);
    expect(holdBack(page(1, "Quest", 2, quest(`${LONG} And one more line.`)), before)).toBeNull();
    expect(holdBack(page(1, "Quest", 2, quest("short text that says little about the quest at all")), before)).toMatch(/shrank/);
    expect(holdBack(page(1, "Quest", 2, `==Guide==\n${LONG}${LONG}\n[[Category:Quests]]`), before)).toMatch(/infobox/);
    expect(holdBack(page(1, "Quest", 2, `{{Delete}}${quest()}`), before)).toMatch(/deletion/);
  });
});

describe("building from topped-up pages", () => {
  it("keeps season pages and gives every item id a page lists", () => {
    const item = `{{Infobox item\n|node = 0123456789abcdef01234567, 0123456789abcdef01234568\n|type = Handguard\n}}\n${LONG}\n==Notes==\n* ${LONG}\n[[Category:Weapon mods]]`;
    const { files, manifest } = buildSnapshotFromPages(
      [page(1, "Season 9: Test", 1, `${LONG}\n[[Category:Seasons]]`), page(2, "Colour handguard", 2, item)],
      FIXTURE_SOURCE
    );
    const json = (path: string) => JSON.parse(files.get(path)!);
    expect(json("index.json").pages).toMatchObject([{ title: "Season 9: Test", kind: "game" }]);
    expect(json("item-ids.json")).toEqual({
      "0123456789abcdef01234567": "items/colour-handguard.json",
      "0123456789abcdef01234568": "items/colour-handguard.json",
    });
    expect(manifest.topUp).toBeUndefined();
  });
});
