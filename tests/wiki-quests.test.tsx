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
import { findLeftOutPage, findWikiPage, type WikiPageRecord } from "@/app/lib/wiki/snapshot";
import { wikitextToPage } from "@/app/lib/wiki/wikitext";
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

const wikiUrl = (title: string) => `https://escapefromtarkov.fandom.com/wiki/${title}`;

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

  it("reads a page with spaces around its markup and its dialogue in a blockquote", () => {
    const wikitext = [
      "",
      "{{Infobox quest",
      "|given by        = [[Peacekeeper]]",
      "|location        = ",
      "|previous        = [[First]]",
      "|leads to        = [[Third]]",
      "}}",
      "== Dialogue ==",
      "<blockquote> First line. ",
      "",
      "Second line.</blockquote>",
      "== Requirements ==",
      "",
      "* Must be playing in the [[Season 2: UNTAR Control|Seasonal mode]].",
      "== Objectives ==",
      "* Find 10 [[weapons]] on [[Reserve]]",
      "** Hand over the weapons",
      "",
      "*",
      "== Rewards ==",
      "* +35,000 [[Experience|EXP]]",
      "*",
      "{{quote|TBA}}",
      "== Guide ==",
      "TBA",
    ].join("\n");
    const page = { ...wikiPage([]), ...wikitextToPage(wikitext, "Test Quest") };
    const quest = wikiQuestFrom(page, "2026-12-30T00:00:00Z");
    expect(quest).toMatchObject({ trader: "Peacekeeper", maps: ["Reserve"], after: ["First"], leadsTo: ["Third"], modes: ["pvp-season"], unknown: ["guide"] });
    expect(quest.objectives.map((objective) => objective.text)).toEqual(["Find 10 weapons on Reserve", "Hand over the weapons"]);
    expect(quest.rewards.flatMap((group) => group.lines.map((line) => line.text))).toEqual(["+35,000 EXP"]);
    expect(page.sections.find((section) => section.heading === "Dialogue")?.text).toBe("First line.\n\nSecond line.");
  });

  it("keeps objectives optional and amounts unknown when they're nested, and the map an empty location leaves to the objectives", () => {
    const quest = wikiQuestFrom(
      wikiPage(
        [
          ["Objectives", 2, "- Stash the drive on End of the Line\n  - (Optional) Inspect the office on End of the Line\n- Survive and extract"],
          ["Rewards", 2, "- ??? Roubles\n  - ??? Roubles with Intelligence Center Level 1\n- 1× Test rifle"],
        ],
        { location: "" }
      ),
      "2027-01-02T00:00:00Z"
    );
    expect(quest.maps).toEqual(["End of the Line"]);
    expect(quest.objectives.map((objective) => [objective.text, objective.optional])).toEqual([
      ["Stash the drive on End of the Line", false],
      ["Inspect the office on End of the Line", true],
      ["Survive and extract", false],
    ]);
    expect(quest.rewards[0].lines).toEqual([
      { text: "Roubles (amount not known yet)", detail: false },
      { text: "Roubles with Intelligence Center Level 1 (amount not known yet)", detail: true },
      { text: "1× Test rifle", detail: false },
    ]);
    expect(quest.unknown).toContain("rewards");
  });

  it("reads headings written without their s", () => {
    const quest = wikiQuestFrom(
      wikiPage([
        ["Requirement", 2, "- Must be playing in the Seasonal mode."],
        ["Objective", 2, "- Eliminate 5 Scavs on Customs"],
        ["Reward", 2, "- +100 EXP"],
      ]),
      "2026-12-31T00:00:00Z"
    );
    expect(quest).toMatchObject({ modes: ["pvp-season"], maps: ["Customs"], objectives: [{ text: "Eliminate 5 Scavs on Customs" }], rewards: [{ lines: [{ text: "+100 EXP" }] }] });
  });

  it("matches tarkov.dev's version by name or wiki link", () => {
    const quest = { name: "Christmas Dinner (2026)", trader: "Prapor" };
    const trader = "Prapor";
    expect(isSameQuest(quest, { name: "Christmas Dinner", trader })).toBe(true);
    expect(isSameQuest(quest, { name: "Christmas Dinner", trader: null })).toBe(true);
    expect(isSameQuest(quest, { name: "Christmas Dinner", trader, wikiLink: wikiUrl("Christmas_Dinner") })).toBe(true);
    expect(isSameQuest(quest, { name: "Other", trader: "Skier", wikiLink: wikiUrl("Christmas_Dinner_(2026)") })).toBe(true);
    expect(isSameQuest(quest, { name: "Other", trader, wikiLink: "https://example.com/x" })).toBe(false);
    const renamed = { name: "In and Out (2026)", trader, formerly: ["Season 2: In and Out", "In and Out (Season 2)"] };
    for (const link of ["In_and_Out_(2026)", "In_and_Out_(Season_2)", "Season_2:_In_and_Out"]) {
      expect(isSameQuest(renamed, { name: "Other", trader: "Skier", wikiLink: wikiUrl(link) }), link).toBe(true);
    }
  });

  it("doesn't match another quest that only shares the name without its bracket", () => {
    const dinner = { name: "Christmas Dinner (2026)", trader: "Prapor" };
    expect(isSameQuest(dinner, { name: "Christmas Dinner", trader: "Prapor", wikiLink: wikiUrl("Christmas_Dinner_(2024)") })).toBe(false);
    expect(isSameQuest(dinner, { name: "Christmas Dinner", trader: "Skier" })).toBe(false);

    const shortage = { name: "Shortage (Winter Drops 2027)", trader: "Ragman", namesake: { trader: "Therapist" } };
    expect(isSameQuest(shortage, { name: "Shortage", trader: "Therapist", wikiLink: wikiUrl("Shortage") })).toBe(false);
    expect(isSameQuest(shortage, { name: "Shortage", trader: null })).toBe(false);
    // tarkov.dev has the event quest: by its own link, its full name, or its trader even if linked by name.
    expect(isSameQuest(shortage, { name: "Shortage", trader: "Ragman", wikiLink: wikiUrl("Shortage_(Winter_Drops_2027)") })).toBe(true);
    expect(isSameQuest(shortage, { name: "Shortage (Winter Drops 2027)", trader: null })).toBe(true);
    expect(isSameQuest(shortage, { name: "Shortage", trader: "Ragman", wikiLink: wikiUrl("Shortage") })).toBe(true);
    // The same trader gives both: only the link or the full name can tell.
    expect(isSameQuest({ ...shortage, namesake: { trader: "Ragman" } }, { name: "Shortage", trader: "Ragman", wikiLink: wikiUrl("Shortage") })).toBe(false);
  });

  it("finds every listed quest in the shipped snapshot, each with its own address", async () => {
    const quests = await readWikiQuests();
    expect(quests.map((quest) => quest.name)).toEqual(expect.arrayContaining(["Peace Begins with Me", "The Guiding Hand - Invitation", "Christmas Dinner (2026)"]));
    const addresses = quests.flatMap((quest) => [quest.slug, ...(quest.formerly ?? []).map(slugOf)]);
    expect(new Set(addresses).size).toBe(addresses.length);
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
    // The wiki has written the amount with spaces and with commas.
    expect(html.match(/\b1[ ,]000[ ,]000\b/g)).toHaveLength(2);
    expect(html.match(/\b1[ ,]000[ ,]000 from all players together/g)).toHaveLength(2);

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

  it("links quests named without their bracket", async () => {
    const data = await loadQuestPage("pvp-season", "rerouting");
    if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
    expect(data.wikiQuest.leadsTo.map((name) => data.slugs[name])).toEqual(["decapitate-the-hydra", "in-and-out-2026"]);
    expect(data.wikiQuest.leadsTo).toEqual(["Decapitate the Hydra", "In and Out (2026)"]);
  });

  it("narrows by text, trader and map, and hides under filters the wiki can't answer", async () => {
    const list = await getQuestList("pvp-season");
    const names = (filter: Parameters<typeof filterWikiQuests>[1]) => filterWikiQuests(list, filter).map((quest) => quest.name);
    expect(names({ text: "cable" })).toEqual(["Lay the Cable"]);
    expect(names({ text: "end of the line" })).toEqual(["The Guiding Hand - Invitation", "The Guiding Hand - Price of Scientific Discovery", "Break the Leash", "No Knock Entry", "Clear Your Head", "Junction Station", "Risk Management", "Suspicious Med History", "Strategic Reserve - Reconnaissance", "Strategic Reserve - Bunker", "Strategic Reserve - Securing the Perimeter", "Strategic Reserve - Comms Check", "Sunset of the Old World - Part 1", "Sunset of the Old World - Part 2"]);
    expect(names({ trader: "Ragman" })).toEqual(["Junction Station", "No One Walks Away from This Business", "Shortage (Winter Drops 2027)"]);
    expect(names({ map: "reserve", trader: "Skier" })).toEqual(["In and Out (2026)"]);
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
    // The parts the wiki hasn't written yet, whatever its page says by now.
    const unwritten = wikiQuestFrom(wikiPage([["Rewards", 2, "- ??? Euros\n- ???,??? Roubles"]]), "2026-12-31T00:00:00Z");
    const html = renderToStaticMarkup(
      <GameModeProvider>
        <WikiQuestPage data={{ ...data, wikiQuest: { ...data.wikiQuest, rewards: unwritten.rewards }, guide: [] }} />
      </GameModeProvider>
    );
    expect(html).toMatch(/<h1[^>]*>.*Decapitate the Hydra/s);
    expect(html).toContain("Only in Seasonal");
    expect(html).toContain(">Euros (amount not known yet)");
    expect(html).toContain(">Roubles (amount not known yet)");
    expect(html).toContain("the wiki has no guide for this quest");
    expect(html).toContain('href="https://escapefromtarkov.fandom.com/wiki/Decapitate_the_Hydra"');
    expect(html).not.toMatch(/TBA|\?\?\?/);
  });
});

describe("the Winter Drops 2027 quests beside tarkov.dev's older Shortage", () => {
  const CHAIN = [
    ["Undesirable Elements", "Peacekeeper"],
    ["A Package for Good People", "Peacekeeper"],
    ["Supply Disruptions", "Prapor"],
    ["Empty Shelves", "Therapist"],
    ["Shortage (Winter Drops 2027)", "Ragman"],
    ["Winter Stockpile", "Jaeger"],
    ["Who's in Charge Here", "Peacekeeper"],
  ];
  const EVENT_SHORTAGE = "Shortage (Winter Drops 2027)";
  const EVENT_SLUG = "shortage-winter-drops-2027";
  const middle = CHAIN.slice(1, -1).map(([name]) => name);

  /** tarkov.dev with the older Shortage, and with the event's too once it's published. */
  function setup({ published }: { published: boolean }) {
    const fixtures = createQuestFixtures() as Record<string, { data: Record<string, Record<string, unknown>> }>;
    Object.assign(fixtures.traders.data, { therapist: { id: "therapist", name: "therapist-name" }, ragman: { id: "ragman", name: "ragman-name" } });
    Object.assign(fixtures.traders_en.data, { "therapist-name": "Therapist", "ragman-name": "Ragman" });
    // Both link by name, as tarkov.dev may.
    const shortage = { name: "shortage-name", wikiLink: wikiUrl("Shortage"), normalizedName: "shortage", objectives: [] };
    Object.assign(fixtures.tasks.data.tasks, {
      older: { ...shortage, id: "older", trader: "therapist" },
      ...(published ? { event: { ...shortage, id: "event", trader: "ragman" } } : {}),
    });
    Object.assign(fixtures.tasks_en.data, { "shortage-name": "Shortage" });
    setupMcp(fixtures);
  }

  async function page(slug: string) {
    const data = await loadQuestPage("pvp-season", slug);
    if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
    const html = renderToStaticMarkup(
      <GameModeProvider>
        <WikiQuestPage data={data} />
      </GameModeProvider>
    );
    return { data, html };
  }

  it("lists all seven in play order, for Seasonal only, as event quests", async () => {
    setup({ published: false });
    const list = await getQuestList("pvp-season");
    const names = CHAIN.map(([name]) => name);
    const listed = list.wikiQuests!.filter((quest) => names.includes(quest.name));
    expect(listed.map((quest) => [quest.name, quest.trader])).toEqual(CHAIN);
    expect(listed.every((quest) => quest.event && quest.modes.join() === "pvp-season")).toBe(true);
    expect(listed[0].after).toEqual(["Peace Begins with Me"]);
    expect(listed.slice(1, -1).every((quest) => quest.after.join() === "Undesirable Elements")).toBe(true);
    expect(listed.at(-1)!.after).toEqual(middle);
    const rows = renderToStaticMarkup(<WikiQuestRows quests={listed} />);
    expect(rows.match(/>Event</g)).toHaveLength(7);
    expect(rows.match(/>Seasonal only</g)).toHaveLength(7);
    expect((await getQuestList("regular")).wikiQuests?.some((quest) => names.includes(quest.name))).toBe(false);
  });

  it("links the event's Shortage from the quests around it, and asks for the Twitch stream", async () => {
    setup({ published: false });
    const first = await page("undesirable-elements");
    expect(first.data.wikiQuest.leadsTo).toEqual(middle);
    expect(first.html).toMatch(/15 minutes/);
    expect(first.html).toMatch(/Twitch/);
    for (const { html } of [first, await page("whos-in-charge-here")]) {
      expect(html).toContain(`href="/quests/${EVENT_SLUG}"`);
      expect(html).not.toContain('href="/quests/shortage"');
      expect(html).not.toMatch(/TBA/);
    }
    expect((await page(EVENT_SLUG)).data.wikiQuest).toMatchObject({ name: EVENT_SHORTAGE, after: ["Undesirable Elements"], leadsTo: ["Who's in Charge Here"] });
  });

  it("keeps the older Shortage at its address and under its name", async () => {
    setup({ published: false });
    const older = await loadQuestPage("pvp-season", "shortage");
    expect("detail" in older && older.detail.quest).toMatchObject({ id: "older", trader: "Therapist", slug: "shortage" });

    const { call } = await agent();
    const get = (quest: string) => call<Record<string, unknown>>("get_quest", { quest, gameMode: "pvp-season" });
    for (const quest of ["Shortage", "the Shortage quest", "http://localhost/quests/shortage"]) {
      expect(await get(quest), quest).toMatchObject({ id: "older", trader: "Therapist" });
    }
    for (const quest of [EVENT_SHORTAGE, "shortage winter drops 2027", EVENT_SLUG, wikiUrl("Shortage_(Winter_Drops_2027)")]) {
      expect(await get(quest), quest).toMatchObject({ id: null, name: EVENT_SHORTAGE, trader: "Ragman", event: true });
    }
    const first = await get("Undesirable Elements");
    expect(first.unlocks).toEqual(middle.map((name) => ({ name })));
    expect(JSON.stringify(first.requirements)).toMatch(/Twitch for 15 minutes/);
    expect((await get("Who's in Charge Here")).requires).toEqual(middle.map((name) => ({ name })));
    expect(await call("list_quests", { gameMode: "pvp-season", query: "shortage" })).toMatchObject({
      quests: [{ id: "older" }],
      wikiQuests: [{ name: EVENT_SHORTAGE, after: ["Undesirable Elements"], event: true }],
    });
  });

  it("gives way once tarkov.dev has the event's Shortage, and sends its address there, not to the older one", async () => {
    setup({ published: true });
    const list = await getQuestList("pvp-season");
    expect(list.wikiQuests!.map((quest) => quest.name)).not.toContain(EVENT_SHORTAGE);
    expect(list.wikiQuests!.map((quest) => quest.name)).toContain("Winter Stockpile");
    const slugOf = (id: string) => list.quests.find((quest) => quest.id === id)!.slug;
    expect(slugOf("event")).not.toBe(slugOf("older"));
    await expect(loadQuestPage("pvp-season", EVENT_SLUG)).rejects.toMatchObject({ options: { href: `/quests/${slugOf("event")}` } });
  });
});

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "");

/** tarkov.dev with these quests, each with its trader and linked by its name, in Seasonal but not in the other modes. */
function publishInSeasonal(published: string[][]) {
  setupMcp({});
  const plain = createQuestFixtures() as Record<string, { data: Record<string, Record<string, unknown>> }>;
  const seasonal = structuredClone(plain);
  for (const { traders, traders_en: names } of [plain, seasonal]) {
    for (const trader of new Set(published.map((entry) => entry[1]))) {
      traders.data[trader] = { id: trader, name: `${trader}-name` };
      Object.assign(names.data, { [`${trader}-name`]: trader });
    }
  }
  for (const [name, trader] of published) {
    const id = slugOf(name);
    seasonal.tasks.data.tasks[id] = { id, trader, name: `${id}-name`, wikiLink: wikiUrl(name.replaceAll(" ", "_")), normalizedName: id, objectives: [] };
    Object.assign(seasonal.tasks_en.data, { [`${id}-name`]: name });
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname.split("/");
    const fixture = (path.includes("pvp-season") ? seasonal : plain)[path.at(-1)!];
    return fixture ? new Response(JSON.stringify(fixture)) : new Response("missing", { status: 404 });
  });
}

describe("the Christmas quests, which tarkov.dev has for Seasonal only", () => {
  // In play order, each with its trader.
  const CHAIN = [
    ["Christmas Dinner", "Prapor"],
    ["Cheer Up", "Prapor"],
    ["Holiday Beyond the Means", "Skier"],
    ["Illegal Logging", "Jaeger"],
  ];
  const NAMES = CHAIN.map(([name]) => name);
  const wikiName = (name: string) => `${name} (2026)`;
  /** The wiki version just before a quest, as its page names it. */
  const before = (name: string) => NAMES.slice(0, NAMES.indexOf(name)).slice(-1).map(wikiName);

  const setup = () => publishInSeasonal(CHAIN);

  const listed = async (mode: "regular" | "pve" | "pvp-season") => {
    const list = await getQuestList(mode);
    const names = (quests: { name: string }[] = []) => quests.map((quest) => quest.name).filter((name) => NAMES.some((entry) => name.startsWith(entry)));
    return { tarkovDev: names(list.quests).toSorted(), wiki: names(list.wikiQuests) };
  };

  it("doesn't take the wiki's historical 2024 quests, from the same traders, for namesakes or for the new ones", async () => {
    const quests = await readWikiQuests();
    for (const [name, trader] of CHAIN) {
      const older = `${name} (2024)`;
      expect(await findWikiPage(older), older).toBeNull();
      expect(await findLeftOutPage(older)).toEqual({ title: older, kind: "historical" });
      const quest = quests.find((entry) => entry.name === wikiName(name))!;
      expect(quest).toMatchObject({ trader, event: true, modes: ["regular", "pve", "pvp-season"], after: before(name) });
      expect(quest.namesake).toBeUndefined();
      expect(isSameQuest(quest, { name, trader, wikiLink: wikiUrl(name.replaceAll(" ", "_")) })).toBe(true);
      expect(isSameQuest(quest, { name, trader, wikiLink: wikiUrl(older.replaceAll(" ", "_")) })).toBe(false);
    }
  });

  it("lists each once in every mode: tarkov.dev's in Seasonal, the wiki's in PVP and PVE", async () => {
    setup();
    expect(await listed("pvp-season")).toEqual({ tarkovDev: NAMES.toSorted(), wiki: [] });
    for (const mode of ["regular", "pve"] as const) expect(await listed(mode)).toEqual({ tarkovDev: [], wiki: NAMES.map(wikiName) });
  });

  it("sends the wiki versions' addresses to tarkov.dev's pages in Seasonal only, and links the wiki's to each other", async () => {
    setup();
    for (const name of NAMES) {
      const slug = `${slugOf(name)}-2026`;
      await expect(loadQuestPage("pvp-season", slug)).rejects.toMatchObject({ options: { href: `/quests/${slugOf(name)}` } });
      for (const mode of ["regular", "pve"] as const) {
        const data = await loadQuestPage(mode, slug);
        if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
        const html = renderToStaticMarkup(
          <GameModeProvider>
            <WikiQuestPage data={data} />
          </GameModeProvider>
        );
        const links = [...html.matchAll(/href="\/quests\/([^"]+)"/g)].map((match) => match[1]);
        for (const other of before(name)) expect(links).toContain(data.slugs[other]);
        expect(links.every((link) => link.endsWith("-2026") && link !== slug)).toBe(true);
        expect(html).not.toMatch(/TBA|\?\?\?/);
      }
    }
  });

  it("answers get_quest the same way, by either version's name or address", async () => {
    setup();
    const { call } = await agent();
    const get = (quest: string, gameMode: string) => call<Record<string, unknown>>("get_quest", { quest, gameMode });
    for (const name of NAMES) {
      const slug = `${slugOf(name)}-2026`;
      for (const quest of [name, wikiName(name), slug, `http://localhost/quests/${slug}`, wikiUrl(wikiName(name).replaceAll(" ", "_"))]) {
        expect(await get(quest, "pvp-season"), quest).toMatchObject({ id: slugOf(name), name });
        for (const mode of ["regular", "pve"]) {
          expect(await get(quest, mode), quest).toMatchObject({ id: null, name: wikiName(name), requires: before(name).map((other) => ({ name: other })) });
        }
      }
    }
  });
});

describe("the End of the Line quests after Invitation", () => {
  it.each([
    ["Risk Management", "Peacekeeper", "NODE-3 facility server"],
    ["Suspicious Med History", "Therapist", "NODE-3 patient medical records"],
    ["Strategic Reserve - Reconnaissance", "Prapor", "Tunnel map"],
    // The wiki's trader may be a slip, so whoever its page names is the one to show.
    ["The Guiding Hand - Price of Scientific Discovery", null, "Povodyr"],
  ])("shows %s in every mode, with what it asks for as the wiki names it", async (name, giver, item) => {
    setupMcp(createQuestFixtures());
    const trader = giver ?? (await findWikiPage(name))!.page.infobox["given by"];
    const { call } = await agent();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      expect((await getQuestList(mode)).wikiQuests!.filter((quest) => quest.name === name)).toMatchObject([{ trader, maps: ["End of the Line"], event: false }]);
      const found = await call<{ objectives: unknown[] }>("get_quest", { quest: name, gameMode: mode });
      expect(found).toMatchObject({ id: null, trader, requires: [{ name: "The Guiding Hand - Invitation" }], neededItems: [] });
      expect(JSON.stringify(found.objectives)).toContain(item);
      const data = await loadQuestPage(mode, slugOf(name));
      if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
      const html = renderToStaticMarkup(
        <GameModeProvider>
          <WikiQuestPage data={data} />
        </GameModeProvider>
      );
      expect(html).toContain(item);
      expect(html).toContain('href="/quests/the-guiding-hand-invitation"');
    }
    const invitation = await call<{ unlocks: unknown[] }>("get_quest", { quest: "The Guiding Hand - Invitation", gameMode: "pve" });
    expect(invitation.unlocks).toContainEqual({ name });
  });
});

describe("the Strategic Reserve quests after Reconnaissance", () => {
  const RECONNAISSANCE = "Strategic Reserve - Reconnaissance";
  const BUNKER = "Strategic Reserve - Bunker";
  const PERIMETER = "Strategic Reserve - Securing the Perimeter";
  const COMMS_CHECK = "Strategic Reserve - Comms Check";
  const REPORT = "RSC-1 garrison report";

  it.each([
    [BUNKER, RECONNAISSANCE, PERIMETER, "Inspect the RUAF checkpoint on End of the Line"],
    [PERIMETER, BUNKER, COMMS_CHECK, "Eliminate 10 PMC operatives on End of the Line"],
    [COMMS_CHECK, PERIMETER, null, "in the medical unit duty room on End of the Line"],
  ])("shows %s once in every mode, between the quests the wiki names", async (name, before, after, objective) => {
    setupMcp(createQuestFixtures());
    const { call } = await agent();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const listed = (await getQuestList(mode)).wikiQuests!.map((quest) => quest.name);
      expect(listed.filter((entry) => entry === name)).toHaveLength(1);
      expect(listed.indexOf(name)).toBe(listed.indexOf(before) + 1);
      expect(await call("get_quest", { quest: name, gameMode: mode })).toMatchObject({
        id: null, trader: "Prapor", maps: ["End of the Line"], gameModes: ["regular", "pve", "pvp-season"], requires: [{ name: before }], unlocks: after ? [{ name: after }] : [], neededItems: [],
      });
      expect(await call("get_quest", { quest: before, gameMode: mode })).toMatchObject({ unlocks: [{ name }] });

      const data = await loadQuestPage(mode, slugOf(name));
      if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
      const html = renderToStaticMarkup(
        <GameModeProvider>
          <WikiQuestPage data={data} />
        </GameModeProvider>
      );
      expect(html).toContain(objective);
      const links = [...html.matchAll(/href="\/quests\/([^"]+)"/g)].map((match) => match[1]);
      expect(links).toEqual([before, after].filter((entry) => entry !== null).map(slugOf));
      if (!after) expect(html).toContain("The wiki names no quest after it.");
      // The wiki's completion text for Securing the Perimeter is still to be written, and the report has no page to link.
      expect(html).not.toMatch(/TBD|TBA/);
      expect(html.includes(REPORT)).toBe(name === BUNKER);
      expect(html).not.toMatch(/href="[^"]*(RSC|garrison)/i);
    }
    expect(await findWikiPage(REPORT)).toBeNull();
  });

  it("links the Radio repeater Comms Check needs in the modes that have the item", async () => {
    const withRepeater = createQuestFixtures() as Record<string, { data: Record<string, unknown> }>;
    (withRepeater.items.data.items as Record<string, unknown>).repeater = { id: "63a0b2eabea67a6d93009e52", name: "repeater-name", shortName: "repeater-name", normalizedName: "radio-repeater", types: ["noFlea"] };
    withRepeater.items_en.data["repeater-name"] = "Radio repeater";
    for (const [fixtures, links] of [[withRepeater, 3], [createQuestFixtures(), 0]] as const) {
      setupMcp(fixtures);
      for (const mode of ["regular", "pve", "pvp-season"] as const) {
        const data = await loadQuestPage(mode, slugOf(COMMS_CHECK));
        if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
        const html = renderToStaticMarkup(
          <GameModeProvider>
            <WikiQuestPage data={data} />
          </GameModeProvider>
        );
        expect(html.match(/<a [^>]*href="\/item\/radio-repeater"[^>]*>Radio repeater<\/a> in the /g) ?? []).toHaveLength(links);
        expect(html.replace(/<[^>]+>/g, "")).toContain("Install a Radio repeater in the control room on End of the Line");
        expect(html).toContain("Radio repeater · 3 · ");
      }
    }
  });
});

describe("the quests after Price of Scientific Discovery", () => {
  const before = "The Guiding Hand - Price of Scientific Discovery";

  it.each([
    ["Break the Leash", "Jaeger", ["No Knock Entry"], "Locate and neutralize Povodyr"],
    ["Clear Your Head", "Prapor", [], "followers with light machine guns on End of the Line"],
  ])("shows %s once in every mode, linked both ways with the quest before it", async (name, trader, after, objective) => {
    setupMcp(createQuestFixtures());
    const { call } = await agent();
    const render = async (mode: "regular" | "pve" | "pvp-season", quest: string) => {
      const data = await loadQuestPage(mode, slugOf(quest));
      if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
      return renderToStaticMarkup(
        <GameModeProvider>
          <WikiQuestPage data={data} />
        </GameModeProvider>
      );
    };
    const questLinks = (html: string) => [...html.matchAll(/href="\/quests\/([^"]+)"/g)].map((match) => match[1]);
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const listed = (await getQuestList(mode)).wikiQuests!.map((quest) => quest.name);
      expect(listed.filter((entry) => entry === name)).toHaveLength(1);
      expect(listed.slice(listed.indexOf(before) + 1).slice(0, 3)).toEqual(["Break the Leash", "No Knock Entry", "Clear Your Head"]);
      expect(await call("get_quest", { quest: name, gameMode: mode })).toMatchObject({
        id: null, trader, maps: ["End of the Line"], gameModes: ["regular", "pve", "pvp-season"], requires: [{ name: before }], unlocks: after.map((entry) => ({ name: entry })), neededItems: [],
      });
      const html = await render(mode, name);
      expect(html).toContain(objective);
      expect(html).not.toMatch(/TBD|TBA/);
      expect(questLinks(html)).toEqual([before, ...after].map(slugOf));
      // The wiki names one more quest after it, which has no page yet, so it stays plain text.
      const previous = await render(mode, before);
      expect(questLinks(previous)).toEqual(["The Guiding Hand - Invitation", "Break the Leash", "Clear Your Head"].map(slugOf));
      expect(previous).toContain(">The Guiding Hand - Last Trump Card<");
    }
  });
});

describe("No One Walks Away from This Business, which tarkov.dev has for Seasonal only", () => {
  const name = "No One Walks Away from This Business";
  const slug = slugOf(name);

  it("shows once in every mode: tarkov.dev's in Seasonal, the wiki's in PVP and PVE", async () => {
    publishInSeasonal([[name, "Ragman"]]);
    const { call } = await agent();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const published = mode === "pvp-season";
      const list = await getQuestList(mode);
      expect(list.quests.filter((quest) => quest.name === name)).toHaveLength(published ? 1 : 0);
      expect(list.wikiQuests!.filter((quest) => quest.name === name)).toMatchObject(published ? [] : [{ trader: "Ragman", maps: ["Customs", "Shoreline"], event: false }]);

      const found = await call<{ quests: unknown[]; wikiQuests?: unknown[] }>("list_quests", { gameMode: mode, query: name });
      expect([...found.quests, ...(found.wikiQuests ?? [])]).toMatchObject([{ name, trader: "Ragman" }]);
      for (const quest of [name, slug, wikiUrl(name.replaceAll(" ", "_"))]) {
        expect(await call("get_quest", { quest, gameMode: mode }), quest).toMatchObject(published ? { id: slug, name } : { id: null, name, loyaltyLevel: 2 });
      }
      // Both have the same address, so there is nothing to redirect.
      expect("wikiQuest" in (await loadQuestPage(mode, slug))).toBe(!published);
    }
  });
});

describe("In and Out (2026), which the wiki has renamed twice", () => {
  const name = "In and Out (2026)";
  const slug = "in-and-out-2026";
  const FORMER = ["UNTAR Control: In and Out", "In and Out (UNTAR Control)"];
  const MODES = ["regular", "pve", "pvp-season"] as const;

  it("redirects both earlier addresses in every mode", async () => {
    setupMcp(createQuestFixtures());
    for (const mode of MODES) {
      for (const old of ["untar-control-in-and-out", "in-and-out-untar-control"]) {
        await expect(loadQuestPage(mode, old), old).rejects.toMatchObject({ options: { href: `/quests/${slug}` } });
      }
    }
  });

  it("is found by its old names, slugs and links, as by the new ones", async () => {
    setupMcp(createQuestFixtures());
    const { call } = await agent();
    for (const mode of MODES) {
      for (const title of [name, ...FORMER]) {
        for (const quest of [title, slugOf(title), wikiUrl(title.replaceAll(" ", "_"))]) {
          expect(await call("get_quest", { quest, gameMode: mode }), quest).toMatchObject({ id: null, name, trader: "Skier", gameModes: ["pvp-season"], requires: [{ name: "Rerouting..." }] });
        }
        const listed = await call<{ wikiQuests?: unknown[] }>("list_quests", { gameMode: mode, query: title });
        expect(listed.wikiQuests ?? [], title).toMatchObject(mode === "pvp-season" ? [{ name, url: expect.stringMatching(`/quests/${slug}$`) }] : []);
      }
    }
    expect(isQuestList(await getQuestList("pvp-season"))).toBe(true);
  });

  it("isn't the wiki's historical 2024 quest, which Prapor gave", async () => {
    const older = "In and Out (2024)";
    expect(await findWikiPage(older)).toBeNull();
    expect(await findLeftOutPage(older)).toEqual({ title: older, kind: "historical" });
    const quest = (await readWikiQuests()).find((entry) => entry.name === name)!;
    for (const link of ["In_and_Out", "In_and_Out_(2024)"]) {
      expect(isSameQuest(quest, { name: "In and Out", trader: "Prapor", wikiLink: wikiUrl(link) }), link).toBe(false);
    }
    expect(isSameQuest(quest, { name: "In and Out", trader: "Skier", wikiLink: wikiUrl("In_and_Out_(2024)") })).toBe(false);
    expect(isSameQuest(quest, { name: "In and Out", trader: "Skier", wikiLink: wikiUrl("In_and_Out") })).toBe(true);
  });

  it("gives way to tarkov.dev's, also when asked by an old name", async () => {
    publishInSeasonal([["In and Out", "Skier"]]);
    expect((await getQuestList("pvp-season")).wikiQuests!.map((quest) => quest.name)).not.toContain(name);
    await expect(loadQuestPage("pvp-season", slug)).rejects.toMatchObject({ options: { href: "/quests/in-and-out" } });
    const { call } = await agent();
    for (const quest of [name, ...FORMER]) expect(await call("get_quest", { quest, gameMode: "pvp-season" }), quest).toMatchObject({ id: "in-and-out" });
  });
});

describe("the Season 2 quests after Decapitate the Hydra", () => {
  it.each([
    ["Full Disclosure", "Decapitate the Hydra", null],
    ["Vanguard", "Full Disclosure", ["Customs", "Interchange", "Shoreline", "Streets of Tarkov"]],
    ["Radio Silence", "Vanguard", ["Customs", "Interchange", "Streets of Tarkov"]],
  ])("shows %s once, for Seasonal only, linked with %s", async (name, before, maps) => {
    setupMcp(createQuestFixtures());
    const { call } = await agent();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const once = mode === "pvp-season" ? 1 : 0;
      const listed = (await getQuestList(mode)).wikiQuests!.filter((quest) => quest.name === name);
      expect(listed).toHaveLength(once);
      if (maps) for (const quest of listed) expect(quest.maps.toSorted()).toEqual(maps);
      expect((await call<{ wikiQuests?: unknown[] }>("list_quests", { gameMode: mode, query: name })).wikiQuests ?? []).toHaveLength(once);
      expect(await call("get_quest", { quest: name, gameMode: mode })).toMatchObject({ id: null, name, trader: "Peacekeeper", gameModes: ["pvp-season"], requires: [{ name: before }] });
      expect(await call("get_quest", { quest: before, gameMode: mode })).toMatchObject({ unlocks: [{ name }] });
    }
  });
});

describe("No Knock Entry", () => {
  it("follows Break the Leash in every mode, with what the wiki says and a next quest it has no page for yet", async () => {
    setupMcp(createQuestFixtures());
    const { call } = await agent();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      expect((await getQuestList(mode)).wikiQuests!.filter((quest) => quest.name === "No Knock Entry")).toMatchObject([{ trader: "Jaeger", maps: ["End of the Line"], event: false }]);
      expect(await call("get_quest", { quest: "No Knock Entry", gameMode: mode })).toMatchObject({
        id: null, trader: "Jaeger", gameModes: ["regular", "pve", "pvp-season"], requires: [{ name: "Break the Leash" }], unlocks: [{ name: "Invisible Thread" }], neededItems: [],
      });
      const data = await loadQuestPage(mode, "no-knock-entry");
      if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
      const html = renderToStaticMarkup(
        <GameModeProvider>
          <WikiQuestPage data={data} />
        </GameModeProvider>
      );
      expect(html.replaceAll("&#x27;", "'")).toContain("Survive and extract from End of the Line through Povodyr's Path");
      expect([...html.matchAll(/href="\/quests\/([^"]+)"/g)].map((match) => match[1])).toEqual(["break-the-leash"]);
      expect(html).toContain(">Invisible Thread<");
    }
  });
});

describe("the Sunset of the Old World quests", () => {
  const PART_1 = "Sunset of the Old World - Part 1";
  const PART_2 = "Sunset of the Old World - Part 2";

  /** tarkov.dev with the Secure Flash drive, which Part 1 needs and Part 2's own drive isn't. */
  function setup() {
    const fixtures = createQuestFixtures() as Record<string, { data: Record<string, unknown> }>;
    (fixtures.items.data.items as Record<string, unknown>).drive = { id: "drive", name: "drive-name", shortName: "drive-name", normalizedName: "secure-flash-drive", types: [] };
    fixtures.items_en.data["drive-name"] = "Secure Flash drive";
    setupMcp(fixtures);
  }

  async function render(mode: "regular" | "pve" | "pvp-season", name: string) {
    const data = await loadQuestPage(mode, slugOf(name));
    if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
    return renderToStaticMarkup(
      <GameModeProvider>
        <WikiQuestPage data={data} />
      </GameModeProvider>
    );
  }

  it("are Mechanic's on End of the Line in every mode, one after the other, linked both ways", async () => {
    setup();
    const { call } = await agent();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const listed = (await getQuestList(mode)).wikiQuests!.filter((quest) => [PART_1, PART_2].includes(quest.name));
      expect(listed.map((quest) => quest.name)).toEqual([PART_1, PART_2]);
      for (const quest of listed) expect(quest).toMatchObject({ trader: "Mechanic", maps: ["End of the Line"], event: false });
      expect(await call("get_quest", { quest: PART_1, gameMode: mode })).toMatchObject({ id: null, unlocks: [{ name: PART_2 }], neededItems: [] });
      expect(await call("get_quest", { quest: PART_2, gameMode: mode })).toMatchObject({ id: null, requires: [{ name: PART_1 }], neededItems: [] });
      expect(await render(mode, PART_1)).toContain(`href="/quests/${slugOf(PART_2)}"`);
      expect(await render(mode, PART_2)).toContain(`href="/quests/${slugOf(PART_1)}"`);
    }
  });

  it("show Part 1's inspections as optional, and link only the drive that has a page", async () => {
    setup();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const first = await render(mode, PART_1);
      expect(first).toMatch(/<a [^>]*href="\/item\/secure-flash-drive"[^>]*>secure flash drive<\/a>/);
      const objectives = first.replace(/<[^>]+>/g, "");
      expect(objectives).toContain("Inspect the TerraGroup open-plan office on End of the Line (optional)");
      expect(objectives).not.toContain("Survive and extract from the location (optional)");
      // Part 2's drive is a quest item without a page, here or on the wiki.
      const second = await render(mode, PART_2);
      expect(second).toContain("Retrieve the flash drive with server data");
      expect(second).not.toContain('href="/item/');
      expect(second).not.toMatch(/href="[^"]*flash[^"]*"/i);
    }
  });

  it("list Part 2's rewards without question marks, whether or not the wiki knows the amounts", async () => {
    setup();
    for (const mode of ["regular", "pve", "pvp-season"] as const) {
      const html = await render(mode, PART_2);
      expect(html).toContain("1× Steyr AUG A1 5.56x45 assault rifle");
      expect(html).toMatch(/>(Roubles \(amount not known yet\)|[\d,]+ Roubles)</);
      expect(html).not.toMatch(/TBA|\?\?\?/);
    }
  });
});

describe("the links before and after a quest", () => {
  it("lead to the quest they name, and a quest without a page stays plain text", async () => {
    setupMcp(createQuestFixtures());
    const quests = await readWikiQuests();
    for (const { slug } of quests) {
      const data = await loadQuestPage("pvp-season", slug);
      if (!("wikiQuest" in data)) throw new Error("expected the wiki's version");
      const quest = { ...data.wikiQuest, leadsTo: [...data.wikiQuest.leadsTo, "A Quest Without a Page"] };
      const html = renderToStaticMarkup(
        <GameModeProvider>
          <WikiQuestPage data={{ ...data, wikiQuest: quest }} />
        </GameModeProvider>
      );
      const links = [...html.matchAll(/href="\/quests\/([^"]+)"/g)].map((match) => match[1]);
      const named = [...quest.after, ...quest.leadsTo];
      expect(links, slug).toEqual(named.flatMap((name) => quests.find((other) => other.name === name)?.slug ?? []));
      expect(html).toContain(">A Quest Without a Page<");
    }
  });
});
