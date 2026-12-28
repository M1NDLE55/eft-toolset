// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPublishedQuest, getQuestList } from "@/app/lib/api/tarkov-server";
import { WikiQuestRows } from "@/app/components/quests/wiki-quest-rows";
import { questToolHandlers } from "@/app/lib/mcp/quest-tools";
import { getQuestOutput, listQuestsOutput } from "@/app/lib/mcp/quest-schemas";
import type { ToolContext } from "@/app/lib/mcp/context";
import { filterWikiQuests } from "@/app/lib/quests/filters";
import { isQuestList } from "@/app/lib/quests/query";
import { isSameQuest, knownText, readWikiQuests, wikiQuestFrom } from "@/app/lib/quests/wiki-quests";
import { markSharedAmounts } from "@/app/lib/wiki/community-goal";
import type { WikiPageRecord } from "@/app/lib/wiki/snapshot";
import { loadQuestPage } from "@/app/quests/quests.server";
import { WikiQuestPage } from "@/app/quests/wiki-quest-page";
import { GameModeProvider } from "@/components/game-mode/context";
import { agent, setupMcp } from "./helpers/mcp";
import { createQuestFixtures } from "./fixtures/tarkov";

vi.mock("@/app/gun-builder/gunsmith/load", () => ({ loadGunsmithTasks: async () => [] }));

const wikiPage = (sections: [string, number, string][], infobox: Record<string, string> = {}): WikiPageRecord =>
  ({
    title: "Test Quest",
    url: "https://escapefromtarkov.fandom.com/wiki/Test_Quest",
    kind: "quest",
    lastEdited: "2026-12-26T00:00:00Z",
    infobox,
    sections: sections.map(([heading, level, text]) => ({ heading, level, text })),
  }) as unknown as WikiPageRecord;

describe("reading a quest from its wiki page", () => {
  it("says what isn't known instead of guessing", () => {
    const quest = wikiQuestFrom(
      wikiPage(
        [
          ["Requirements", 2, "- Must be playing in the Seasonal mode."],
          ["Objectives", 2, "- Eliminate 3 targets on Woods\n- (Optional) Find the note"],
          ["Rewards", 2, '- +10 EXP\n- ??? Euros\n  - 5 Euros with Intelligence Center Level 1\n"TBA"'],
          ["Guide", 2, "TBA"],
        ],
        { "given by": "Peacekeeper", previous: "First, Second", "leads to": "TBA", location: "" }
      ),
      "2026-12-27T00:00:00Z"
    );
    expect(quest).toMatchObject({ trader: "Peacekeeper", modes: ["pvp-season"], maps: ["Woods"], after: ["First", "Second"], leadsTo: [], loyaltyLevel: null });
    expect(quest.objectives).toEqual([{ text: "Eliminate 3 targets on Woods", optional: false }, { text: "Find the note", optional: true }]);
    expect(quest.rewards[0].lines.map((line) => line.text)).toEqual(["+10 EXP", "Euros (amount not known yet)", "5 Euros with Intelligence Center Level 1"]);
    expect(quest.unknown).toEqual(["rewards", "guide"]);
  });

  it("is unknown throughout for an empty page, and in every mode when none is named", () => {
    const quest = wikiQuestFrom(wikiPage([["Objectives", 2, "- TBA"]]), "2026-12-27T00:00:00Z");
    expect(quest).toMatchObject({ trader: null, objectives: [], rewards: [], modes: ["regular", "pve", "pvp-season"] });
    expect(quest.unknown).toEqual(["map", "objectives", "rewards", "guide"]);
    expect(knownText('"TBA"\nReal line\nTBA')).toBe("Real line");
  });

  it("matches tarkov.dev's version by name or wiki link", () => {
    const quest = { name: "Christmas Dinner (2026)" };
    expect(isSameQuest(quest, { name: "Christmas Dinner" })).toBe(true);
    expect(isSameQuest(quest, { name: "Other", wikiLink: "https://escapefromtarkov.fandom.com/wiki/Christmas_Dinner_(2026)" })).toBe(true);
    expect(isSameQuest(quest, { name: "Other", wikiLink: "https://example.com/x" })).toBe(false);
  });

  it("finds every listed quest in the shipped snapshot, each with its own address", async () => {
    const quests = await readWikiQuests();
    expect(quests.map((quest) => quest.name)).toEqual(expect.arrayContaining(["Peace Begins with Me", "The Guiding Hand - Invitation", "Christmas Dinner (2026)"]));
    expect(new Set(quests.map((quest) => quest.slug)).size).toBe(quests.length);
    expect(quests.every((quest) => quest.trader && quest.objectives.length > 0)).toBe(true);
  });
});

describe("a community goal", () => {
  it("marks only the shared targets of an item table as everyone's", () => {
    const table = "| Item name | Amount | Requirement |\n| Metal fuel tank | 1 000 000 | Handover item |\n| BEAR Buddy plush toy | 1 | Handover item |";
    expect(markSharedAmounts(table)).toBe(table.replace("1 000 000", "1 000 000 from all players together"));
    expect(markSharedAmounts("| Name | Price |\n| Fuel | 50 000 |")).toBe("| Name | Price |\n| Fuel | 50 000 |");
  });

  it("is told by the wiki's category, and a quoted placeholder after the rewards doesn't make them unknown", () => {
    const page = { ...wikiPage([["Rewards", 2, '- Unlocks the Flea market\n"???"']]), categories: ["Quests", "Community Goal Quests"] };
    const quest = wikiQuestFrom(page, "2026-12-28T00:00:00Z");
    expect(quest.communityGoal).toBe(true);
    expect(quest.unknown).not.toContain("rewards");
    expect(wikiQuestFrom(wikiPage([]), "2026-12-28T00:00:00Z")).not.toHaveProperty("communityGoal");
  });

  it("reads as a shared target on its page, in the list and in the quest and wiki tools", async () => {
    setupMcp(createQuestFixtures());
    const name = "Reshaping the Market";
    expect((await getQuestList("regular")).wikiQuests?.map((quest) => quest.name)).not.toContain(name);
    const list = await getQuestList("pvp-season");
    expect(isQuestList(list)).toBe(true);
    const listed = list.wikiQuests!.filter((quest) => quest.name === name);
    expect(listed).toMatchObject([{ trader: "Peacekeeper", modes: ["pvp-season"], communityGoal: true }]);
    expect(renderToStaticMarkup(<WikiQuestRows quests={listed} />)).toContain("Community goal");

    const data = await loadQuestPage("pvp-season", "reshaping-the-market");
    if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
    const html = renderToStaticMarkup(
      <GameModeProvider>
        <WikiQuestPage data={data} />
      </GameModeProvider>
    );
    expect(html).toContain("all players work towards one shared target");
    expect(html.match(/1 000 000/g)).toHaveLength(2);
    expect(html.match(/1 000 000 from all players together/g)).toHaveLength(2);

    const { call } = await agent();
    const found = await call<{ neededItems: unknown[]; communityGoal: string }>("get_quest", { quest: name, gameMode: "pvp-season" });
    expect(found.neededItems).toEqual([]);
    expect(found.communityGoal).toContain("one shared target");
    expect(JSON.stringify(found)).not.toMatch(/1[ ,.]?000[ ,.]?000/);
    expect((await call<{ note: string }>("get_wiki_page", { page: name, sections: ["Guide"] })).note).toContain("one shared target");
  });
});

describe("wiki quests beside tarkov.dev's", () => {
  const context: ToolContext = { origin: "http://localhost", signal: new AbortController().signal, requestId: "test" };
  const read = <T,>(work: () => Promise<T>) => work();

  beforeEach(() => {
    setupMcp(createQuestFixtures());
  });

  it("lists a mode's own, and passes the browser's check", async () => {
    const names = async (mode: "regular" | "pvp-season") => (await getQuestList(mode)).wikiQuests?.map((quest) => quest.name) ?? [];
    expect(await names("regular")).toContain("The Guiding Hand - Trails");
    expect(await names("regular")).not.toContain("Lay the Cable");
    expect(await names("pvp-season")).toContain("Lay the Cable");
    expect(isQuestList(await getQuestList("pvp-season"))).toBe(true);
  });

  it("gives way to tarkov.dev's version", async () => {
    const [first] = (await getQuestList("regular")).quests;
    // tarkov.dev has published it: the fixtures' first task, under the quest's name.
    setupMcp(JSON.parse(JSON.stringify(createQuestFixtures()).replaceAll(JSON.stringify(first.name), JSON.stringify("The Guiding Hand - Trails"))));
    const list = await getQuestList("regular");
    expect(list.quests.some((quest) => quest.name === "The Guiding Hand - Trails")).toBe(true);
    expect(list.wikiQuests?.map((quest) => quest.name)).not.toContain("The Guiding Hand - Trails");
    const trails = (await readWikiQuests()).find((quest) => quest.name === "The Guiding Hand - Trails")!;
    expect((await getPublishedQuest("regular", trails))?.name).toBe("The Guiding Hand - Trails");
    const slug = list.quests.find((quest) => quest.name === "The Guiding Hand - Trails")!.slug;
    expect(slug).not.toBe(trails.slug);
    await expect(loadQuestPage("regular", trails.slug)).rejects.toMatchObject({ options: { href: `/quests/${slug}` } });
  });

  it("redirects a renamed page's old address, and links quests named without their bracket", async () => {
    await expect(loadQuestPage("pvp-season", "untar-control-in-and-out")).rejects.toMatchObject({ options: { href: "/quests/in-and-out-untar-control" } });
    const data = await loadQuestPage("pvp-season", "rerouting");
    if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
    expect(data.wikiQuest.leadsTo.map((name) => data.slugs[name])).toEqual(["decapitate-the-hydra", "in-and-out-untar-control"]);
  });

  it("narrows by text, trader and map, and hides under filters the wiki can't answer", async () => {
    const list = await getQuestList("pvp-season");
    const names = (filter: Parameters<typeof filterWikiQuests>[1]) => filterWikiQuests(list, filter).map((quest) => quest.name);
    expect(names({ text: "cable" })).toEqual(["Lay the Cable"]);
    expect(names({ text: "end of the line" })).toEqual(["The Guiding Hand - Invitation", "Junction Station"]);
    expect(names({ trader: "Ragman" })).toEqual(["Junction Station"]);
    expect(names({ map: "reserve", trader: "Peacekeeper" })).toEqual(["In and Out (UNTAR Control)"]);
    expect(names({ kappa: true })).toEqual([]);
    expect(names({ states: ["available"] })).toEqual([]);
  });

  it("answers the quest tools, marked as the wiki's", async () => {
    const tools = questToolHandlers(context);
    const listed = await tools.list_quests({ gameMode: "pvp-season", query: "cable", limit: 50, offset: 0 }, { read });
    listQuestsOutput.parse(listed);
    expect(listed).toMatchObject({ wikiQuests: [{ name: "Lay the Cable", trader: "Peacekeeper" }] });

    for (const quest of ["Rerouting", "rerouting", "https://escapefromtarkov.fandom.com/wiki/Rerouting...", "http://localhost/quests/rerouting"]) {
      const found = await tools.get_quest({ quest, gameMode: "pvp-season" }, { read });
      getQuestOutput.parse(found);
      expect(found).toMatchObject({ id: null, name: "Rerouting...", minLevel: null, source: expect.stringContaining("CC BY-NC-SA") });
    }
    expect(await tools.get_quest({ quest: "Blind Ones", gameMode: "pve" }, { read })).toMatchObject({ name: "The Guiding Hand - Blind Ones" });
    expect(await tools.get_quest({ quest: "Lay the Cable", gameMode: "regular" }, { read })).toMatchObject({ fromGameMode: "pvp-season" });
    await expect(tools.get_quest({ quest: "guiding hand", gameMode: "pve" }, { read })).rejects.toThrow(/Several quests match/);
  });

  it("renders the list section and the page with its source and unknown parts", async () => {
    const rows = renderToStaticMarkup(<WikiQuestRows quests={(await getQuestList("pvp-season")).wikiQuests!} />);
    expect(rows).toMatch(/href="\/quests\/lay-the-cable"[^>]*>Lay the Cable/);

    const data = await loadQuestPage("regular", "decapitate-the-hydra");
    if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
    const html = renderToStaticMarkup(
      <GameModeProvider>
        <WikiQuestPage data={data} />
      </GameModeProvider>
    );
    expect(html).toMatch(/<h1[^>]*>.*Decapitate the Hydra/s);
    expect(html).toContain("Only in Seasonal");
    expect(html).toContain("Euros (amount not known yet)");
    expect(html).toContain("the wiki has no guide for this quest");
    expect(html).toContain('href="https://escapefromtarkov.fandom.com/wiki/Decapitate_the_Hydra"');
    expect(html).not.toMatch(/TBA|\?\?\?/);
  });
});
