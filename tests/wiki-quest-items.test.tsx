// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CARD_DEFINITIONS, type CardContext } from "@/app/components/item/cards";
import { ItemRundownBody } from "@/app/components/item/rundown/rundown-card";
import { getItemDetail, getItemUses } from "@/app/lib/api/tarkov-server";
import { itemDetailQuery } from "@/app/lib/cache/fetcher";
import type { ComposedItem } from "@/app/lib/cache/types";
import { summarizeNeeds } from "@/app/lib/item-needs";
import { getItemOutput, getItemPricesOutput } from "@/app/lib/mcp/output-schemas";
import { itemsNamedBy, readWikiQuests } from "@/app/lib/quests/wiki-quests";
import { itemPageDescription, itemSummary } from "@/app/lib/seo/item";
import { GameModeProvider } from "@/components/game-mode/context";
import type { GameMode } from "@/components/game-mode/mode";
import { createQuestFixtures } from "./fixtures/tarkov";
import { agent, setupMcp } from "./helpers/mcp";

const MODES = ["regular", "pve", "pvp-season"] as const;
const COMMS_CHECK = { name: "Strategic Reserve - Comms Check", slug: "strategic-reserve-comms-check", trader: "Prapor" };
const NAMES = ["Radio repeater", "Signal Jammer", "Povodyr's map", "Secure Flash drive", "Unused thing"];
const SAFE = "Safe to sell";

const slugOf = (name: string) => name.toLowerCase().replaceAll("'", "").replaceAll(" ", "-");

type Fixtures = Record<string, { data: Record<string, Record<string, unknown>> }>;

/** tarkov.dev with items only wiki quests name, and one nothing names; `publish` gives Seasonal alone its own Comms Check. */
function setup({ publish = false } = {}) {
  const plain = createQuestFixtures() as Fixtures;
  for (const name of NAMES) {
    const id = slugOf(name);
    plain.items.data.items[id] = { id, name: `${id}-name`, shortName: `${id}-name`, normalizedName: id, types: [] };
    Object.assign(plain.items_en.data, { [`${id}-name`]: name });
  }
  const seasonal = structuredClone(plain);
  if (publish) {
    Object.assign(seasonal.traders.data, { prapor: { id: "prapor", name: "prapor-name" } });
    Object.assign(seasonal.traders_en.data, { "prapor-name": "Prapor" });
    seasonal.tasks.data.tasks["comms-check"] = {
      id: "comms-check",
      name: "comms-check-name",
      normalizedName: "strategic-reserve-comms-check",
      trader: "prapor",
      objectives: [{ id: "plant", type: "plantItem", description: "plant-text", items: ["radio-repeater"], count: 3, foundInRaid: false }],
    };
    Object.assign(seasonal.tasks_en.data, { "comms-check-name": COMMS_CHECK.name, "plant-text": "Install a Radio repeater" });
  }
  setupMcp(plain);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname.split("/");
    const fixture = (path.includes("pvp-season") ? seasonal : plain)[path.at(-1)!];
    return fixture ? new Response(JSON.stringify(fixture)) : new Response("missing", { status: 404 });
  });
}

async function load(name: string, mode: GameMode): Promise<ComposedItem> {
  const item = await getItemDetail(mode, { name });
  if (!item) throw new Error(`no ${name}`);
  expect(itemDetailQuery.validate!(item)).toBe(true);
  return item;
}

const render = (node: React.ReactNode) => renderToStaticMarkup(<GameModeProvider>{node}</GameModeProvider>);
const card = (id: "needs" | "tasks", item: ComposedItem) => render(CARD_DEFINITIONS[id].render({ item, needs: summarizeNeeds(item) } as CardContext));
const rundown = (item: ComposedItem) => render(<ItemRundownBody item={item} quest={null} />);
const NO_QUESTS = { needed: [], keys: [] };

describe("an item only a wiki quest names", () => {
  it("isn't safe to sell anywhere: each place names the quest and links it, without an amount", async () => {
    setup();
    for (const mode of MODES) {
      const item = await load("Radio repeater", mode);
      expect(item.wikiQuests).toEqual([COMMS_CHECK]);
      expect(summarizeNeeds(item)).toMatchObject({ total: 0, foundInRaid: 0, forTasks: 0, taskCount: 0, wikiQuests: [COMMS_CHECK] });
      expect(CARD_DEFINITIONS.tasks.empty!({ item } as CardContext)).toBe(false);
      for (const html of [card("needs", item), card("tasks", item), rundown(item)]) {
        expect(html).toContain(`href="/quests/${COMMS_CHECK.slug}"`);
        expect(html).toContain(COMMS_CHECK.name);
        expect(html).not.toMatch(/Safe to sell|No quest or hideout|No task|Keep \d|×3|FIR/);
      }
      expect(itemPageDescription(item, NO_QUESTS)).toContain(`Mentioned in the quest ${COMMS_CHECK.name}.`);
      expect(itemSummary(item, NO_QUESTS).at(-1)).toMatch(/^Strategic Reserve - Comms Check mentions it: /);
    }
  });

  it("counts when only the page's item table names it", async () => {
    setup();
    expect((await load("Povodyr's map", "pve")).wikiQuests).toMatchObject([{ name: "No Knock Entry", trader: "Jaeger" }]);
  });

  it("counts in every mode when the objective writes it in lower case, and not for a quest with a drive of its own", async () => {
    setup();
    for (const mode of MODES) {
      const item = await load("Secure Flash drive", mode);
      expect(item.wikiQuests).toEqual([{ name: "Sunset of the Old World - Part 1", slug: "sunset-of-the-old-world-part-1", trader: "Mechanic" }]);
      expect(card("needs", item)).toContain("Check its quests");
      expect(card("needs", item)).not.toMatch(/Safe to sell|Keep \d/);
    }
  });

  it("is told by get_item and get_item_prices, signed in too", async () => {
    setup();
    const { call } = await agent("ewan");
    const found = await call<Record<string, unknown>>("get_item", { item: "Radio repeater" });
    getItemOutput.parse(found);
    expect(found).toMatchObject({
      needed: { total: 0, summary: expect.stringContaining(COMMS_CHECK.name) },
      neededByYou: { total: 0 },
      wikiQuests: { quests: [{ name: COMMS_CHECK.name, trader: "Prapor", url: `http://localhost/quests/${COMMS_CHECK.slug}` }], note: expect.stringContaining("never call the item unneeded") },
    });
    const prices = await call<{ rows: Record<string, unknown>[] }>("get_item_prices", { items: ["Radio repeater", "Unused thing"] });
    getItemPricesOutput.parse(prices);
    expect(prices).toMatchObject({ rows: [{ wikiQuests: [COMMS_CHECK.name] }, { needed: null }], wikiQuestsNote: expect.any(String) });
    expect(prices.rows[1]).not.toHaveProperty("wikiQuests");
  });
});

it("counts a Seasonal-only quest in Seasonal only", async () => {
  setup();
  expect((await load("Signal Jammer", "pvp-season")).wikiQuests).toMatchObject([{ name: "Radio Silence" }]);
  for (const mode of ["regular", "pve"] as const) {
    const item = await load("Signal Jammer", mode);
    expect(item).not.toHaveProperty("wikiQuests");
    expect(card("needs", item)).toContain(SAFE);
  }
});

it("leaves a quest tarkov.dev has to tarkov.dev in that mode, counted once", async () => {
  setup({ publish: true });
  const seasonal = await load("Radio repeater", "pvp-season");
  expect(seasonal).not.toHaveProperty("wikiQuests");
  expect(summarizeNeeds(seasonal)).toMatchObject({ total: 3, taskCount: 1, wikiQuests: [] });
  expect(card("needs", seasonal)).toContain("Keep 3");
  expect(card("tasks", seasonal)).not.toContain("Mentioned in");
  expect((await load("Radio repeater", "regular")).wikiQuests).toEqual([COMMS_CHECK]);
});

it("still calls an item nothing needs safe to sell", async () => {
  setup();
  for (const mode of MODES) {
    const item = await load("Unused thing", mode);
    expect(summarizeNeeds(item)).toBeNull();
    expect(card("needs", item)).toContain(SAFE);
    expect(rundown(item)).toContain("No quest or hideout upgrade needs it.");
    expect(itemSummary(item, NO_QUESTS).at(-1)).toBe("No quest, hideout upgrade, barter or craft uses it.");
    expect((await getItemUses(mode, ["Unused thing"])).get("Unused thing")).not.toHaveProperty("wikiQuests");
  }
});

describe("the items a quest names", () => {
  const named = (objective: string, names: string[], itemNames: string[] = []) =>
    itemsNamedBy({ objectives: [{ text: objective, optional: false }], itemNames }, names.map((name) => ({ name }))).map((item) => item.name);

  it("are whole names, whatever their case, the longest where one holds another", () => {
    expect(named("Install a Signal jammer on Customs", ["Signal Jammer", "Signal", "Custom"])).toEqual(["Signal Jammer"]);
    expect(named("Stash an RB-PSP1 key or RB-PSP2 key", ["RB-PSP1 key", "RB-PSP2 key", "RB-PSP key", "key"])).toEqual(["RB-PSP1 key", "RB-PSP2 key"]);
    expect(named("Hand over any UNTAR helmet", ["Helmet A", "Helmet B"], ["Helmet A"])).toEqual(["Helmet A"]);
  });

  it("come from the item tables too, each item of a shared cell apart", async () => {
    const quests = await readWikiQuests();
    const itemNames = (name: string) => quests.find((quest) => quest.name === name)!.itemNames;
    expect(itemNames("No Knock Entry")).toEqual(["Povodyr's map"]);
    expect(itemNames("A Package for Good People")).toEqual(expect.arrayContaining(["MF-UNTAR body armor", "IWEAPONS UNTAR body armor"]));
    expect(itemNames("Undesirable Elements")).toEqual([]);
  });
});
