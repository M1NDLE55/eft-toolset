import { beforeEach, describe, expect, it } from "vitest";
import { USER_LIMITS, PLAN_LIMITS } from "@/app/lib/durable/limits";
import { MAX_BUILDS, MAX_STORED_BUILDS } from "@/app/lib/builds/limits";
import { MAX_GROUPS, MAX_STORED_GROUPS } from "@/app/lib/item-groups/limits";
import { MAX_PLANS, MAX_STORED_PLANS, PLAN_EDIT_LIMITS } from "@/app/lib/raid-planner/limits";
import { BUILD_STORE, createBuild, useBuilds } from "@/app/lib/builds/store";
import { GROUP_STORE, createGroup } from "@/app/lib/item-groups/store";
import { PLAN_STORE, createPlan, importPlans } from "@/app/lib/raid-planner/store";
import { readStore } from "@/app/lib/storage/versioned-store";
import { capMessage } from "@/app/lib/storage/caps";
import { planCapProblem } from "@/app/lib/account-sync/migration";
import type { RaidPlan } from "@/app/lib/raid-planner/types";
import { renderHook } from "./render-hook";

const WEAPON = "5447a9cd4bdc2dbd208b4567";

function builds(count: number) {
  return Array.from({ length: count }, (_, index) => ({ id: `b${index}`, name: `Build ${index}`, weaponId: WEAPON, root: { itemId: WEAPON, slots: {} }, createdAt: 1, updatedAt: 1 }));
}

function plan(index: number): RaidPlan {
  return { id: `p${index}`, name: `Plan ${index}`, mapKey: "customs", createdAt: 1, updatedAt: 1, enabledLayers: [], route: [], drawings: [], notes: [] };
}

function stored(key: string, data: unknown) {
  localStorage.setItem(key, JSON.stringify({ version: key === BUILD_STORE.key ? 2 : 1, data }));
}

beforeEach(() => localStorage.clear());

describe("browser caps match account caps", () => {
  it("lets a browser hold no more than an account", () => {
    expect(MAX_BUILDS).toBe(USER_LIMITS.builds);
    expect(MAX_GROUPS).toBe(USER_LIMITS.itemGroups);
    expect(MAX_PLANS).toBe(USER_LIMITS.ownedPlans);
    expect(PLAN_EDIT_LIMITS).toEqual({
      routePoints: PLAN_LIMITS.maxRoutePoints,
      drawings: PLAN_LIMITS.maxDrawings,
      pointsPerDrawing: PLAN_LIMITS.maxPointsPerDrawing,
      drawingPoints: PLAN_LIMITS.maxDrawingPoints,
      notes: PLAN_LIMITS.maxNotes,
      noteBodyLength: PLAN_LIMITS.maxNoteBodyLength,
    });
    // Storage still reads back what the old caps allowed.
    expect(MAX_STORED_BUILDS).toBeGreaterThan(MAX_BUILDS);
    expect(MAX_STORED_GROUPS).toBeGreaterThan(MAX_GROUPS);
    expect(MAX_STORED_PLANS).toBeGreaterThan(MAX_PLANS);
  });

  it("keeps everything a browser saved past the new cap, and only refuses adding more", () => {
    stored(BUILD_STORE.key, builds(MAX_BUILDS + 50));
    expect(readStore(BUILD_STORE)).toHaveLength(MAX_BUILDS + 50);
    let seen = 0;
    renderHook(() => {
      seen = useBuilds().length;
    }).unmount();
    expect(seen).toBe(MAX_BUILDS + 50);
    expect(() => createBuild("One more", WEAPON)).toThrow(`You have ${MAX_BUILDS + 50} builds. They're all kept, and there's room for ${MAX_BUILDS}: delete 51 to add another.`);
    expect(readStore(BUILD_STORE)).toHaveLength(MAX_BUILDS + 50);

    stored(GROUP_STORE.key, Array.from({ length: MAX_GROUPS + 3 }, (_, index) => ({ name: `G${index}`, items: [] })));
    expect(readStore(GROUP_STORE)).toHaveLength(MAX_GROUPS + 3);
    expect(() => createGroup("New")).toThrow(/They're all kept/);

    stored(PLAN_STORE.key, Array.from({ length: MAX_PLANS + 1 }, (_, index) => plan(index)));
    expect(readStore(PLAN_STORE)).toHaveLength(MAX_PLANS + 1);
    expect(() => createPlan("New", "customs")).toThrow(/They're all kept/);
    expect(() => importPlans([plan(999)])).toThrow(/They're all kept/);
  });

  it("saves up to the cap, then says so calmly", () => {
    stored(BUILD_STORE.key, builds(MAX_BUILDS - 1));
    expect(() => createBuild("Last one", WEAPON)).not.toThrow();
    expect(() => createBuild("One more", WEAPON)).toThrow(`You have ${MAX_BUILDS} builds, the most there's room for. Delete one to add another.`);
  });

  it("words cap messages without alarm", () => {
    expect(capMessage("builds", 10, 200)).toBeNull();
    for (const message of [capMessage("builds", 200, 200), capMessage("builds", 260, 200)]) {
      expect(message).not.toMatch(/lose|lost|clear|warning|danger/i);
    }
    expect(capMessage("raid plans", 101, 100)).toContain("delete 2 to add another");
  });

  it("makes every plan the editor can build movable to an account", () => {
    const full: RaidPlan = {
      ...plan(1),
      route: Array.from({ length: PLAN_EDIT_LIMITS.routePoints }, (_, index) => ({ id: `w${index}`, position: { x: index, z: 0 } })),
      notes: Array.from({ length: PLAN_EDIT_LIMITS.notes }, (_, index) => ({ id: `n${index}`, position: { x: 0, z: 0 }, title: "", body: "x".repeat(PLAN_EDIT_LIMITS.noteBodyLength), color: "#c8b384" })),
    };
    expect(planCapProblem(full)).toBeNull();
  });
});
