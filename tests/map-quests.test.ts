import { describe, expect, it } from "vitest";
import type { QuestList, QuestSummary } from "@/app/lib/quests/types";
import { briefingStartPath, buildMapQuests, mapQuestCounts, mapQuestsDescription, mapQuestsFaq } from "@/app/lib/seo/map-quests";

function quest(id: string, overrides: Partial<QuestSummary>): QuestSummary {
  return {
    id,
    name: id,
    slug: id,
    trader: "Prapor",
    minPlayerLevel: 1,
    faction: null,
    kappaRequired: false,
    lightkeeperRequired: false,
    maps: [],
    requires: [],
    traderLevels: [],
    failedBy: [],
    prestige: null,
    experience: 0,
    needs: [],
    keys: [],
    objectives: [],
    optionalObjectives: [],
    image: null,
    ...overrides,
  };
}

const list: QuestList = {
  traders: ["Prapor", "Therapist"],
  maps: {
    factory: { key: "factory", name: "Factory", page: "factory" },
    "night-factory": { key: "night-factory", name: "Night Factory", page: "factory" },
    customs: { key: "customs", name: "Customs", page: "customs" },
  },
  items: {
    office: { name: "Factory office key", shortName: null, slug: "factory-office-key", image: null },
    dorm: { name: "Dorm room 314 marked key", shortName: null, slug: "dorm-room-314-marked-key", image: null },
  },
  quests: [
    quest("late", { trader: "Therapist", minPlayerLevel: 20, maps: ["factory"], kappaRequired: true }),
    quest("night", { minPlayerLevel: 5, maps: ["night-factory"] }),
    quest("both", {
      minPlayerLevel: 10,
      maps: ["customs", "factory"],
      keys: [
        { map: "factory", keys: ["office"] },
        { map: "customs", keys: ["dorm"] },
      ],
    }),
    quest("elsewhere", { maps: ["customs"] }),
  ],
};

describe("a map's quests", () => {
  it("takes the map's variants, sorts by trader then level, and keeps only this map's keys", () => {
    const data = buildMapQuests(list, "factory", "Factory");
    expect(data.quests.map((entry) => entry.id)).toEqual(["night", "both", "late"]);
    expect(data.quests.find((entry) => entry.id === "both")?.keys).toEqual(["office"]);
    expect(Object.keys(data.keyItems)).toEqual(["office"]);
    expect(data.otherMaps).toEqual([{ key: "customs", name: "Customs", count: 2 }]);
  });

  it("counts only the maps that have quests", () => {
    expect(mapQuestCounts(list).map((map) => [map.key, map.count])).toEqual([
      ["customs", 2],
      ["factory", 3],
    ]);
  });

  it("writes a description and FAQ from the quests, and says when a map has none", () => {
    const data = buildMapQuests(list, "factory", "Factory");
    expect(mapQuestsDescription(data)).toMatch(/^All 3 Escape from Tarkov quests with objectives on Factory, by trader and level, with the 1 key they need\./);
    const faq = mapQuestsFaq(data);
    expect(faq[0]).toEqual({
      question: "What quests are on Factory?",
      answer: "3 quests have objectives on Factory: Prapor 2, Therapist 1. The first you can get is night, from level 5.",
    });
    expect(faq.find((entry) => entry.question.includes("keys"))?.answer).toBe("both (Factory office key).");
    expect(faq.find((entry) => entry.question.includes("Kappa"))?.answer).toBe("1 quest: late.");

    const empty = buildMapQuests(list, "woods", "Woods");
    expect(empty.quests).toEqual([]);
    expect(mapQuestsFaq(empty)).toEqual([]);
    expect(mapQuestsDescription(empty)).toMatch(/^No Escape from Tarkov quests have an objective on Woods yet\./);
  });

  it("links into a briefing on the map, with a quest picked", () => {
    expect(briefingStartPath("customs")).toBe("/briefing?map=customs");
    expect(briefingStartPath("customs", "abc")).toBe("/briefing?map=customs&quest=abc");
  });
});
