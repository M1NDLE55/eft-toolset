import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_RAID_QUESTS,
  RAID_PLAN_LAYER,
  accountPlanPath,
  asSketch,
  documentKind,
  documentPath,
  isRaidPlan,
  mapLayers,
  raidQuestIds,
  withRaidQuests,
} from "@/app/lib/maps/plan-kind";
import { accountPlans } from "@/app/lib/maps/plan-list";
import { withSketchMarks } from "@/app/lib/briefing/sketch-source";
import { legacyRedirect } from "@/app/lib/server/legacy-redirects";
import { objectiveLocations } from "@/app/lib/api/tarkov-server";
import { clearDraft, hasMarks, readDraft, writeDraft } from "@/app/lib/maps/draft-store";
import { raidShoppingList } from "@/app/components/briefing/items-panel";
import type { RaidPlan } from "@/app/lib/maps/types";
import { applyOps, contentOf, diffPlan, docFromContent, inverseOps, normalizeOp } from "@/app/lib/sharing/plan-doc";
import { decodePlanSharePayload, encodePlanSharePayload } from "@/app/lib/maps/share";
import { isPlan, pickPlanFields } from "@/app/lib/maps/plan-validation";
import type { QuestDetail } from "@/app/lib/quests/types";

function plan(overrides: Partial<RaidPlan> = {}): RaidPlan {
  return {
    id: "p1",
    name: "Customs",
    mapKey: "customs",
    createdAt: 1,
    updatedAt: 1,
    enabledLayers: ["extracts:pmc", "labels"],
    route: [],
    drawings: [],
    notes: [],
    ...overrides,
  };
}

describe("sketches and briefings", () => {
  it("lists shared and cached plans once, newest first, while account data downloads", () => {
    const shared = {
      kind: "plan", id: "shared", version: 1, relation: "shared", role: "viewer", status: "active",
      name: "Shared", mapKey: "woods", updatedAt: null, rev: null, since: 3,
    } as const;
    const rows = accountPlans({
      cachedPlans: [{
        planId: "local", name: "Saved", mapKey: "customs", role: "owner", relation: "owned", kind: "synced",
        queued: 0, updatedAt: 2, counts: null, documentKind: "raid", quests: 1,
      }],
      plans: [shared, { ...shared, id: "local" }, { ...shared, id: "pending", status: "pending" }],
    });
    expect(rows.map((row) => [row.planId, row.documentKind])).toEqual([["shared", null], ["local", "raid"]]);
  });

  it("tells them apart by the raid layer, and keeps quests in order with the map's layers", () => {
    const sketch = plan();
    expect(documentKind(sketch)).toBe("sketch");
    const raid = withRaidQuests(sketch, ["q2", "q1", "q2"]);
    expect(isRaidPlan(raid)).toBe(true);
    expect(raidQuestIds(raid)).toEqual(["q2", "q1"]);
    expect(raid.enabledLayers).toEqual([RAID_PLAN_LAYER, "quest:q2", "quest:q1", "extracts:pmc", "labels"]);
    expect(mapLayers(raid.enabledLayers)).toEqual(["extracts:pmc", "labels"]);
  });

  it("stays a raid plan with no quests left, and caps how many it holds", () => {
    const raid = withRaidQuests(withRaidQuests(plan(), ["q1"]), []);
    expect(isRaidPlan(raid)).toBe(true);
    expect(raidQuestIds(raid)).toEqual([]);
    const many = withRaidQuests(plan(), Array.from({ length: 20 }, (_, index) => `q${index}`));
    expect(raidQuestIds(many)).toHaveLength(MAX_RAID_QUESTS);
  });

  it("turns back into a sketch without its quests", () => {
    expect(asSketch(withRaidQuests(plan(), ["q1"])).enabledLayers).toEqual(["extracts:pmc", "labels"]);
  });

  it("opens each kind on its own page", () => {
    expect(documentPath("sketch", "a b", false)).toBe("/maps/sketch/a%20b");
    expect(documentPath("sketch", "x", true)).toBe("/maps/p/x");
    expect(documentPath("raid", "x", false)).toBe("/briefing/x");
    expect(documentPath("raid", "x", true)).toBe("/briefing/p/x");
    // The server doesn't always have a plan's content: then it picks a page, which sends the other kind on.
    expect(accountPlanPath("x", { enabledLayers: ["raid:plan"] })).toBe("/briefing/p/x");
    expect(accountPlanPath("x", { enabledLayers: [] }, "raid")).toBe("/maps/p/x");
    expect(accountPlanPath("x", null, "raid")).toBe("/briefing/p/x");
    expect(accountPlanPath("x", null)).toBe("/maps/p/x");
  });

  it("copies a sketch's marks onto a plan with fresh ids", () => {
    const marks = { route: [{ id: "w", position: { x: 1, z: 2 } }], drawings: [], notes: [{ id: "n", position: { x: 0, z: 0 }, title: "", body: "", color: "#f0f0f0" }] };
    const merged = withSketchMarks(plan(), marks);
    expect(merged.route).toHaveLength(1);
    expect(merged.route[0].id).not.toBe("w");
    expect(merged.notes[0].id).not.toBe("n");
    expect(hasMarks(merged)).toBe(true);
    expect(hasMarks(plan())).toBe(false);
  });
});

describe("drafts", () => {
  beforeEach(() => localStorage.clear());

  it("keeps unsaved work per slot until it's cleared", () => {
    writeDraft("map:customs", plan({ route: [{ id: "w", position: { x: 1, z: 2 } }] }));
    expect(readDraft("map:customs")?.route).toHaveLength(1);
    expect(readDraft("map:woods")).toBeUndefined();
    clearDraft("map:customs");
    expect(readDraft("map:customs")).toBeUndefined();
  });
});

describe("moved pages", () => {
  const moved = (path: string) => legacyRedirect(new URL(`https://example.com${path}`));

  it("sends every old /raid-planner page to Maps, which was what it was", () => {
    expect(moved("/raid-planner")).toBe("https://example.com/maps");
    expect(moved("/raid-planner/")).toBe("https://example.com/maps");
    expect(moved("/raid-planner/map/customs")).toBe("https://example.com/maps/customs");
    expect(moved("/raid-planner/share/my-route?x=1")).toBe("https://example.com/maps/share/my-route?x=1");
    expect(moved("/raid-planner/p/abc")).toBe("https://example.com/maps/p/abc");
    expect(moved("/raid-planner/abc")).toBe("https://example.com/maps/sketch/abc");
  });

  it("opens the Settings window over the home page for the old /settings page, keeping the query", () => {
    expect(moved("/settings")).toBe("https://example.com/?settings=account");
    expect(moved("/settings/")).toBe("https://example.com/?settings=account");
    expect(moved("/settings?account=signed-in")).toBe("https://example.com/?account=signed-in&settings=account");
  });

  it("leaves the current pages alone", () => {
    for (const path of ["/", "/settings/account", "/maps", "/maps/customs", "/briefing", "/briefing/abc", "/briefing/p/abc", "/briefing/go", "/raid-planner/a/b"]) {
      expect(legacyRedirect(new URL(`https://example.com${path}`))).toBeNull();
    }
  });
});

describe("quest objective locations", () => {
  const maps = (id: string) => ({ m1: "customs", m2: "night-factory" })[id];

  it("reads zones with their outline and quest item spots, on known maps only", () => {
    const locations = objectiveLocations(
      {
        zones: [
          { map: "m1", position: { x: 1, y: 2, z: 3 }, outline: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }] },
          { map: "unknown", position: { x: 1, z: 1 } },
          { map: "m1", position: { x: "bad", z: 1 } },
        ],
        possibleLocations: [{ map: "m2", positions: [{ x: 5, z: 6 }, null] }],
      },
      maps
    );
    expect(locations).toEqual([
      { map: "customs", x: 1, y: 2, z: 3, outline: [[0, 0], [1, 0], [1, 1]] },
      { map: "night-factory", x: 5, y: null, z: 6, outline: [] },
    ]);
  });

  it("ignores malformed data", () => {
    expect(objectiveLocations({ zones: "nope", possibleLocations: [{ map: "m1" }] }, maps)).toEqual([]);
    expect(objectiveLocations({}, maps)).toEqual([]);
  });
});

describe("a raid's shopping list", () => {
  const item = (id: string, price: number | null) => ({ id, name: id, shortName: id, slug: id, image: null, buy: price === null ? null : { price, vendor: "Flea Market" }, sell: null });
  const detail = (id: string, needs: QuestDetail["quest"]["needs"], items: QuestDetail["items"]) =>
    ({ quest: { id, name: `Quest ${id}`, needs, keys: [] }, items, objectives: [] }) as unknown as QuestDetail;

  it("adds up each item across quests and prices the lot", () => {
    const list = raidShoppingList([
      detail("a", [{ items: ["gpu"], count: 1, foundInRaid: true, objectives: ["o1"] }], { gpu: item("gpu", 100) }),
      detail("b", [{ items: ["gpu"], count: 2, foundInRaid: false, objectives: ["o2"] }, { items: ["x", "y"], count: 1, foundInRaid: false, objectives: ["o3"], alternatives: 2 }], {
        gpu: item("gpu", 100),
      }),
    ]);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: "gpu", count: 3, foundInRaid: true, quests: ["Quest a", "Quest b"] });
    expect(list.total).toBe(300);
    expect(list.choices).toHaveLength(1);
  });
});

describe("text on the map", () => {
  const text = { id: "t1", position: { x: 4, z: 5 }, title: "Rush here", body: "", color: "#d46b6b", style: "text" as const };

  it("keeps a note's text style through ops, the editor diff and undo", () => {
    expect(normalizeOp({ t: "note.add", id: "a", at: { x: 0, z: 0 }, title: "", body: "", color: "#c8b384", style: "text" })).toMatchObject({ style: "text" });
    expect(normalizeOp({ t: "note.add", id: "a", at: { x: 0, z: 0 }, title: "", body: "", color: "#c8b384", style: "banner" })).not.toHaveProperty("style");

    const empty = docFromContent({ ...plan(), notes: [] }, null);
    const ops = diffPlan(empty, plan({ notes: [text] }));
    expect(ops).toEqual([expect.objectContaining({ t: "note.add", id: "t1", style: "text" })]);
    const { doc } = applyOps(empty, ops, { rev: 1, by: null });
    expect(contentOf(doc).notes).toEqual([text]);
    expect(inverseOps(doc, [{ t: "note.del", id: "t1" }], () => "t2")).toEqual([expect.objectContaining({ t: "note.add", id: "t2", style: "text" })]);
  });

  it("survives a share link and a file import, and pins stay pins", async () => {
    const pin = { id: "n1", position: { x: 1, z: 1 }, title: "Dorms", body: "Key", color: "#c8b384" };
    const decoded = await decodePlanSharePayload(await encodePlanSharePayload(plan({ notes: [pin, text] })));
    expect(decoded.notes.map(({ id: _id, ...note }) => note)).toEqual([
      { position: { x: 1, z: 1 }, title: "Dorms", body: "Key", color: "#c8b384" },
      { position: { x: 4, z: 5 }, title: "Rush here", body: "", color: "#d46b6b", style: "text" },
    ]);
    expect(isPlan(plan({ notes: [text] }))).toBe(true);
    expect(isPlan(plan({ notes: [{ ...text, style: "banner" as never }] }))).toBe(false);
    expect(pickPlanFields(plan({ notes: [pin, text] })).notes).toEqual([pin, text]);
  });
});
