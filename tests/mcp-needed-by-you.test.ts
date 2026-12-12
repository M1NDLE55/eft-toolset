// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agent, setupMcp } from "./helpers/mcp";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { writeQuestProgress } from "@/app/lib/quests/account-progress";
import type { QuestProgress } from "@/app/lib/quests/types";
import { createQuestFixtures } from "./fixtures/tarkov";
import { writeFixtureSnapshot } from "./fixtures/wiki";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

const USER = "user_dev_knight";
let durable: ReturnType<typeof setupMcp>;
/** This test's upstream responses, by resource; a describe's beforeEach can add to them. */
let fixtures: Record<string, unknown>;

beforeEach(() => {
  fixtures = createQuestFixtures();
  durable = setupMcp(fixtures);
});

interface NeededByYou {
  total: number;
  foundInRaid: number;
  forQuests: number;
  forHideout: number;
  quests: { id: string; name: string; count: number; fir: boolean }[];
  completedQuests: string[];
  progressKnown: boolean;
  note: string;
}
type Needed = { total: number; foundInRaid: number };
type ItemResult = { needed: Needed | null; neededByYou?: NeededByYou };
type PricesResult = { rows: { name: string; needed: Needed | null; neededByYou?: NeededByYou }[] };

const progress = (change: (current: QuestProgress) => QuestProgress, gameMode: "regular" | "pve" = "regular") => writeQuestProgress(durable.env, USER, gameMode, change);

describe("get_item neededByYou", () => {
  it("counts every quest while no progress is saved, and says so", async () => {
    const knight = await agent("knight");
    const mod = await knight.call<ItemResult>("get_item", { item: "Test Mod" });
    // Debut 2 FIR + Checking 3 FIR; hideout 2 FIR + 3.
    expect(mod.neededByYou).toMatchObject({
      total: 10,
      foundInRaid: 7,
      forQuests: 5,
      forHideout: 5,
      quests: [
        { id: "qa1", name: "Debut", count: 2, fir: true },
        { id: "qb2", name: "Checking", count: 3, fir: true },
      ],
      completedQuests: [],
      progressKnown: false,
    });
    expect(mod.neededByYou!.note).toMatch(/No quest progress is saved for regular/);
    expect(mod.neededByYou!.note).toMatch(/hideout levels aren't tracked/);
  });

  it("leaves out completed quests and ticked objectives, keeps hideout counts full, and leaves needed alone", async () => {
    const anonymous = await agent();
    const before = await anonymous.call<ItemResult>("get_item", { item: "Test Mod" });
    await progress((current) => ({ ...current, completed: ["qa1"] }));
    const knight = await agent("knight");
    const afterDebut = await knight.call<ItemResult>("get_item", { item: "Test Mod" });
    expect(afterDebut.needed).toEqual(before.needed);
    expect(afterDebut.neededByYou).toMatchObject({
      total: 8,
      foundInRaid: 5,
      forQuests: 3,
      forHideout: 5,
      quests: [{ id: "qb2", name: "Checking", count: 3, fir: true }],
      completedQuests: ["Debut"],
      progressKnown: true,
    });
    expect(afterDebut.neededByYou!.note).toMatch(/leave out quests completed in regular/);

    // The hand-over objective ticked: Checking no longer needs the mod.
    await progress((current) => ({ ...current, objectives: ["ob4"] }));
    const ticked = await knight.call<ItemResult>("get_item", { item: "Test Mod" });
    expect(ticked.neededByYou).toMatchObject({ total: 5, forQuests: 0, quests: [], completedQuests: ["Debut"] });
  });

  it("reads the game mode's own progress", async () => {
    await progress((current) => ({ ...current, completed: ["qa1", "qb2"] }), "pve");
    const knight = await agent("knight");
    expect((await knight.call<ItemResult>("get_item", { item: "Test Mod" })).neededByYou).toMatchObject({ forQuests: 5, progressKnown: false });
    expect((await knight.call<ItemResult>("get_item", { item: "Test Mod", gameMode: "pve" })).neededByYou).toMatchObject({ forQuests: 0, completedQuests: ["Debut", "Checking"], progressKnown: true });
  });

  it("is left out signed out, without touching any account", async () => {
    const getByName = vi.spyOn(durable.USER, "getByName");
    const anonymous = await agent();
    const mod = await anonymous.call<ItemResult>("get_item", { item: "Test Mod" });
    expect(mod.needed).toMatchObject({ total: 10 });
    expect(mod).not.toHaveProperty("neededByYou");
    const prices = await anonymous.call<PricesResult>("get_item_prices", { items: ["Test Mod", "Test Rifle"] });
    expect(prices.rows.every((row) => !("neededByYou" in row))).toBe(true);
    expect(getByName).not.toHaveBeenCalled();
  });
});

describe("get_item_prices neededByYou", () => {
  it("adds each row's personal needs from one read of the progress", async () => {
    await progress((current) => ({ ...current, completed: ["qa1"] }));
    const knight = await agent("knight");
    const settings = vi.spyOn(durable.USER.raw(USER), "settingsWithPrefix");
    const prices = await knight.call<PricesResult>("get_item_prices", { items: ["Test Mod", "Test Rifle"] });
    expect(settings).toHaveBeenCalledTimes(1);
    const byName = Object.fromEntries(prices.rows.map((row) => [row.name, row]));
    expect(byName["Test Mod"].needed).toMatchObject({ total: 10, foundInRaid: 7 });
    expect(byName["Test Mod"].neededByYou).toMatchObject({ total: 8, foundInRaid: 5, completedQuests: ["Debut"], progressKnown: true });
    // Checking (open) takes one rifle; the hideout one more.
    expect(byName["Test Rifle"].neededByYou).toMatchObject({ total: 2, foundInRaid: 0, forQuests: 1, forHideout: 1, quests: [{ id: "qb2", name: "Checking", count: 1, fir: false }], completedQuests: [] });

    await progress((current) => ({ ...current, completed: ["qa1", "qb2"] }));
    const done = await knight.call<PricesResult>("get_item_prices", { items: ["Test Rifle"] });
    expect(done.rows[0].neededByYou).toMatchObject({ total: 1, forQuests: 0, quests: [], completedQuests: ["Checking"] });
  });
});

/**
 * Three more quests that take Test Rifle (not found in raid): Profit Retention (BEAR only, 30),
 * Shadow Work (USEC only, 4) and Open Market (both factions, "Any", 2). Checking takes one more.
 */
function addFactionQuests() {
  type Data = { data: Record<string, unknown> };
  const tasks = (fixtures.tasks as Data).data.tasks as Record<string, unknown>;
  const quest = (id: string, factionName: string, count: number) => ({
    id,
    name: `${id}-name`,
    normalizedName: id,
    trader: "trader",
    minPlayerLevel: 1,
    factionName,
    objectives: [{ id: `${id}-give`, type: "giveItem", description: `${id}-give-text`, items: ["weapon"], count, foundInRaid: false }],
  });
  Object.assign(tasks, { qbear: quest("qbear", "BEAR", 30), qusec: quest("qusec", "USEC", 4), qany: quest("qany", "Any", 2) });
  Object.assign((fixtures.tasks_en as Data).data, {
    "qbear-name": "Profit Retention",
    "qusec-name": "Shadow Work",
    "qany-name": "Open Market",
    "qbear-give-text": "Hand over the rifles",
    "qusec-give-text": "Hand over the rifles",
    "qany-give-text": "Hand over the rifles",
  });
}

describe("neededByYou by faction", () => {
  const rifleQuests = async () => {
    const knight = await agent("knight");
    const rifle = (await knight.call<ItemResult>("get_item", { item: "Test Rifle" })).neededByYou!;
    return { ...rifle, names: rifle.quests.map((quest) => quest.name).sort() };
  };

  beforeEach(() => {
    addFactionQuests();
  });

  it("counts both factions' quests while no faction is set", async () => {
    await progress((current) => ({ ...current, completed: ["qa1"], faction: null }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market", "Profit Retention", "Shadow Work"]);
    expect(rifle.forQuests).toBe(1 + 30 + 4 + 2);
    expect(rifle.note).toMatch(/No faction is set, so USEC-only and BEAR-only quests both count/);
  });

  it.each([
    { faction: "USEC", quest: "Shadow Work", count: 4 },
    { faction: "BEAR", quest: "Profit Retention", count: 30 },
  ] as const)("counts shared and $faction quests plus hideout needs", async ({ faction, quest, count }) => {
    await progress((current) => ({ ...current, faction }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market", quest]);
    expect(rifle).toMatchObject({ forQuests: 3 + count, forHideout: 1, total: 4 + count });
  });

  it("never lists the other faction's quests as completed ones", async () => {
    await progress((current) => ({ ...current, faction: "USEC", completed: ["qusec"] }));
    const rifle = await rifleQuests();
    expect(rifle.names).toEqual(["Checking", "Open Market"]);
    expect(rifle.completedQuests).toEqual(["Shadow Work"]);
  });
});
