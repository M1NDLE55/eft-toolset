import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemQuestLinks } from "@/app/components/item/item-quests";
import { questsUsingItem } from "@/app/lib/quests/item-quests";
import type { QuestList, QuestSummary } from "@/app/lib/quests/types";

const quest = (id: string, fields: Partial<QuestSummary> = {}): QuestSummary => ({
  id,
  name: id,
  slug: id.toLowerCase().replace(/ /g, "-"),
  trader: "Therapist",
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
  ...fields,
});

const list = (quests: QuestSummary[]): QuestList => ({
  quests,
  items: {},
  maps: { factory: { key: "factory", name: "Factory", page: "factory" } },
  traders: ["Therapist"],
});

function render(quests: QuestSummary[], itemId: string) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<ItemQuestLinks quests={questsUsingItem(list(quests), itemId)} />);
  return host;
}

const rowOf = (host: HTMLElement, href: string) => host.querySelector(`a[href="${href}"]`)!.closest("li")!;

describe("ItemQuestLinks", () => {
  it("leaves out quests that only need the item handed over, which the Used in tasks card lists", () => {
    const host = render(
      [
        quest("Sanitary Standards", { needs: [{ objectives: ["a"], items: ["gas"], count: 2, foundInRaid: true }] }),
        quest("Key Quest", { keys: [{ map: "factory", keys: ["gas"] }] }),
      ],
      "gas"
    );
    expect(host.querySelector("h2")?.textContent).toBe("Used in quests");
    expect(Array.from(host.querySelectorAll("a"), (a) => a.getAttribute("href"))).toEqual(["/quests/key-quest"]);
    expect(render([quest("Sanitary Standards", { needs: [{ objectives: ["a"], items: ["gas"], count: 2, foundInRaid: true }] })], "gas").innerHTML).toBe("");
  });

  it("links the quests that use a key, with the map, and folds long lists into Show more", () => {
    const quests = Array.from({ length: 14 }, (_, index) => quest(`Key Quest ${index + 1}`, { minPlayerLevel: index + 1, keys: [{ map: "factory", keys: ["key"] }] }));
    const host = render(quests, "key");
    expect(host.querySelector("h2")?.textContent).toBe("Used in quests");
    expect(host.querySelectorAll("a")).toHaveLength(14);
    expect(rowOf(host, "/quests/key-quest-1").textContent).toContain("Factory");
    expect(host.querySelector("details summary")?.textContent).toBe("Show 2 more");
    expect(host.querySelector('details a[href="/quests/key-quest-14"]')).not.toBeNull();
  });

  it("renders nothing when no quest uses the item", () => {
    expect(render([quest("A")], "x").innerHTML).toBe("");
  });
});
