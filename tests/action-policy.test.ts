// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildConfirmationCard,
  canonicalToolName,
  classifyToolCall,
  POLICY_TOOL_NAMES,
  QUEST_PROGRESS_OPS,
  RAID_PLAN_OPS,
} from "@/app/lib/mcp/action-policy";
import { AGENT_OPS } from "@/app/lib/mcp/account-tools";
import { MCP_TOOL_NAMES } from "@/app/lib/mcp/catalog";
import { QUEST_OPS } from "@/app/lib/mcp/quest-schemas";

const BUILD = { weapon: "M4A1" };

describe("tool coverage", () => {
  it("knows exactly the catalogued MCP tools", () => {
    expect([...POLICY_TOOL_NAMES].sort()).toEqual([...MCP_TOOL_NAMES].sort());
  });

  it("classes exactly the ops edit_raid_plan and update_quest_progress take", () => {
    expect([...RAID_PLAN_OPS.additive, ...RAID_PLAN_OPS.confirm].sort()).toEqual([...AGENT_OPS].sort());
    expect([...QUEST_PROGRESS_OPS.additive, ...QUEST_PROGRESS_OPS.confirm, ...QUEST_PROGRESS_OPS.conditional].sort()).toEqual([...QUEST_OPS].sort());
  });
});

describe("read tools", () => {
  it.each(["evaluate_build", "modify_build", "optimize_build"])("%s reads without saveTo and confirms with it", (name) => {
    expect(classifyToolCall(name, { build: BUILD })).toBe("read");
    expect(classifyToolCall(name, { build: BUILD, saveTo: undefined })).toBe("read");
    expect(classifyToolCall(name, { build: BUILD, saveTo: { id: "b1", baseVersion: 2 } })).toBe("confirm");
  });

  it("create_raid_plan reads unless it saves", () => {
    expect(classifyToolCall("create_raid_plan", { map: "customs" })).toBe("read");
    expect(classifyToolCall("create_raid_plan", { map: "customs", save: false })).toBe("read");
    expect(classifyToolCall("create_raid_plan", { map: "customs", save: true })).toBe("additive");
  });

  it("covers the named read tools", () => {
    for (const name of ["search_items", "get_item", "get_item_prices", "list_weapons", "get_weapon", "get_slot_options", "get_ammo_options", "compare_builds", "list_maps", "get_map_details", "read_raid_plan", "lookup_term", "get_wiki_page", "list_library", "list_links", "open_link", "list_raid_plan_members", "create_import_link", "get_data_status", "list_quests", "get_quest", "get_quest_progress"]) {
      expect(classifyToolCall(name, {}), name).toBe("read");
    }
  });
});

describe("additive tools", () => {
  it.each(["copy_from_link", "join_raid_plan", "duplicate_raid_plan"])("%s runs on request", (name) => {
    expect(classifyToolCall(name, { link: "https://example.com/s/abc" })).toBe("additive");
  });

  it("save_to_library creates without asking", () => {
    expect(classifyToolCall("save_to_library", { type: "build", build: BUILD })).toBe("additive");
    expect(classifyToolCall("save_to_library", { type: "item_group", name: "Keys", items: ["Dorm 314"] })).toBe("additive");
  });

  it("an item group update that only adds runs without asking", () => {
    expect(classifyToolCall("save_to_library", { type: "item_group", id: "g1", baseVersion: 3, add: ["Salewa"] })).toBe("additive");
  });

  it("share_link for view, copy and viewer invites runs without asking", () => {
    expect(classifyToolCall("share_link", { type: "build", id: "b1", access: "view" })).toBe("additive");
    expect(classifyToolCall("share_link", { type: "item_group", id: "g1", access: "copy" })).toBe("additive");
    expect(classifyToolCall("share_link", { type: "raid_plan", id: "p1", access: "invite", role: "viewer" })).toBe("additive");
  });
});

describe("save_to_library updates", () => {
  const base = { id: "g1", baseVersion: 3 };
  it.each([
    ["a build update", { type: "build", id: "b1", baseVersion: 1, build: BUILD }],
    ["a build rename", { type: "build", id: "b1", baseVersion: 1, name: "New" }],
    ["a group remove", { type: "item_group", ...base, remove: ["Salewa"] }],
    ["a group add + remove", { type: "item_group", ...base, add: ["IFAK"], remove: ["Salewa"] }],
    ["a full items replace", { type: "item_group", ...base, items: ["IFAK"] }],
    ["an empty items replace", { type: "item_group", ...base, items: [] }],
    ["a group rename", { type: "item_group", ...base, name: "Meds" }],
    ["a group add + rename", { type: "item_group", ...base, add: ["IFAK"], name: "Meds" }],
    ["a group update with nothing in it", { type: "item_group", ...base }],
    ["a group update with an empty add", { type: "item_group", ...base, add: [] }],
  ])("%s needs confirming", (_, args) => {
    expect(classifyToolCall("save_to_library", args)).toBe("confirm");
  });
});

describe("confirm tools", () => {
  it.each(["delete_from_library", "revoke_link", "report_content", "reset_quest_progress"])("%s always needs confirming", (name) => {
    expect(classifyToolCall(name, {})).toBe("confirm");
  });

  it.each(["delete", "remove_member", "transfer", "leave", "set_role", "set_allow_copy", "rename"])("manage_raid_plan %s needs confirming", (action) => {
    expect(classifyToolCall("manage_raid_plan", { plan: "p1", action })).toBe("confirm");
  });

  it("share_link editor invites (or invites with no role) need confirming", () => {
    expect(classifyToolCall("share_link", { type: "raid_plan", id: "p1", access: "invite", role: "editor" })).toBe("confirm");
    expect(classifyToolCall("share_link", { type: "raid_plan", id: "p1", access: "invite" })).toBe("confirm");
  });

  it("set_allow_copy on a build or group needs confirming", () => {
    expect(classifyToolCall("set_allow_copy", { type: "build", id: "b1", allowCopy: true })).toBe("confirm");
    expect(classifyToolCall("set_allow_copy", { type: "item_group", id: "g1", allowCopy: false })).toBe("confirm");
  });

  it("unknown tools default to confirm", () => {
    expect(classifyToolCall("drop_database", {})).toBe("confirm");
    expect(classifyToolCall("", {})).toBe("confirm");
    expect(classifyToolCall("get_everything")).toBe("confirm");
  });
});

describe("edit_raid_plan", () => {
  const edit = (...ops: Record<string, unknown>[]) => classifyToolCall("edit_raid_plan", { plan: "p1", ops });

  it.each([
    { op: "add_waypoint", at: { place: "Dorms" } },
    { op: "add_drawing", kind: "arrow", points: [{ x: 0, z: 0 }, { x: 1, z: 1 }] },
    { op: "add_note", at: { x: 0, z: 0 }, title: "Loot" },
    { op: "show_layer", layer: "extracts:pmc" },
    { op: "add_quest", quest: "Delivery from the Past" },
    { op: "addWaypoint", at: { place: "Dorms" } },
  ])("$op on its own runs on request", (op) => {
    expect(edit(op)).toBe("additive");
  });

  it("a batch of additive ops runs on request", () => {
    expect(edit({ op: "add_waypoint", at: { x: 1, z: 1 } }, { op: "add_note", at: { x: 1, z: 1 }, title: "Here" }, { op: "show_layer", layer: "spawns:boss" })).toBe("additive");
  });

  it.each([
    { op: "move_waypoint", target: "w1", to: { x: 0, z: 0 } },
    { op: "move_note", target: "n1", to: { x: 0, z: 0 } },
    { op: "delete_waypoint", target: "w1" },
    { op: "delete_drawing", id: "d1" },
    { op: "delete_note", target: "n1" },
    { op: "set_note_text", target: "n1", body: "x" },
    { op: "set_note_color", target: "n1", color: "red" },
    { op: "hide_layer", layer: "extracts:pmc" },
    { op: "rename", name: "New name" },
    { op: "remove_quest", quest: "q1" },
    // update_quest_progress's ops, which edit_raid_plan doesn't take.
    { op: "complete", quest: "q1" },
    { op: "tick_objective", objective: "o1" },
    { op: "set_level", level: 20 },
    { op: "move_anything" },
    { op: "delete_everything" },
    { op: "teleport" },
    {},
  ])("$op needs confirming", (op) => {
    expect(edit(op)).toBe("confirm");
  });

  it("one destructive op in an otherwise additive batch needs confirming", () => {
    expect(edit({ op: "add_waypoint", at: { x: 1, z: 1 } }, { op: "delete_note", target: "n1" })).toBe("confirm");
    expect(edit({ op: "add_quest", quest: "q1" }, { op: "remove_quest", quest: "q2" })).toBe("confirm");
  });

  it("an empty or missing batch needs confirming", () => {
    expect(edit()).toBe("confirm");
    expect(classifyToolCall("edit_raid_plan", { plan: "p1" })).toBe("confirm");
  });

});

describe("update_quest_progress", () => {
  // As quest-schemas.ts takes it: { ops: [{ op, quest?, objective?, level?, faction? }], gameMode? }.
  const update = (...ops: Record<string, unknown>[]) => classifyToolCall("update_quest_progress", { ops });

  it("adding progress runs on request", () => {
    expect(update({ op: "complete", quest: "q1" })).toBe("additive");
    expect(update({ op: "tick_objective", objective: "o1" })).toBe("additive");
    expect(update({ op: "complete", quest: "q1" }, { op: "tick_objective", objective: "o1" })).toBe("additive");
    expect(classifyToolCall("update_quest_progress", { gameMode: "pve", ops: [{ op: "complete", quest: "q1" }] })).toBe("additive");
  });

  it("level: setting or raising runs; clearing or lowering a known level confirms", () => {
    expect(update({ op: "set_level", level: 20 })).toBe("additive");
    expect(update({ op: "set_level", level: 20, previousLevel: 15 })).toBe("additive");
    expect(update({ op: "set_level", level: 20, currentLevel: 20 })).toBe("additive");
    expect(update({ op: "set_level", level: null })).toBe("confirm");
    expect(update({ op: "set_level" })).toBe("confirm");
    expect(update({ op: "set_level", level: 10, previousLevel: 20 })).toBe("confirm");
    expect(classifyToolCall("update_quest_progress", { previousLevel: 30, ops: [{ op: "set_level", level: 10 }] })).toBe("confirm");
    expect(update({ op: "set_level", level: "ten" })).toBe("confirm");
  });

  it("faction: setting it first runs; changing a known faction or clearing confirms", () => {
    expect(update({ op: "set_faction", faction: "USEC" })).toBe("additive");
    expect(update({ op: "set_faction", faction: "USEC", previousFaction: "usec" })).toBe("additive");
    expect(update({ op: "set_faction", faction: "BEAR", previousFaction: "USEC" })).toBe("confirm");
    expect(update({ op: "set_faction", faction: "BEAR", currentFaction: "USEC" })).toBe("confirm");
    expect(classifyToolCall("update_quest_progress", { previousFaction: "BEAR", ops: [{ op: "set_faction", faction: "USEC" }] })).toBe("confirm");
    expect(update({ op: "set_faction", faction: null })).toBe("confirm");
    expect(update({ op: "set_faction", faction: "" })).toBe("confirm");
  });

  it("undoing progress confirms", () => {
    expect(update({ op: "uncomplete", quest: "q1" })).toBe("confirm");
    expect(update({ op: "untick_objective", objective: "o1" })).toBe("confirm");
  });

  it("a mixed batch confirms", () => {
    expect(update({ op: "complete", quest: "q1" }, { op: "uncomplete", quest: "q2" })).toBe("confirm");
    expect(update({ op: "tick_objective", objective: "o1" }, { op: "untick_objective", objective: "o2" })).toBe("confirm");
    expect(update({ op: "complete", quest: "q1" }, { op: "set_level", level: 5, previousLevel: 10 })).toBe("confirm");
  });

  it("anything but the schema's ops array confirms", () => {
    expect(classifyToolCall("update_quest_progress", {})).toBe("confirm");
    expect(update()).toBe("confirm");
    expect(update({ op: "frobnicate" })).toBe("confirm");
    expect(update({ op: "reset" })).toBe("confirm");
    // edit_raid_plan's ops, and shapes the schema doesn't take.
    expect(update({ op: "add_quest", quest: "q1" })).toBe("confirm");
    expect(classifyToolCall("update_quest_progress", { complete: ["q1"] })).toBe("confirm");
    expect(classifyToolCall("update_quest_progress", { action: "complete", quests: ["q1"] })).toBe("confirm");
  });
});

describe("tool name aliases", () => {
  it("normalises namespaces, case and prefixes", () => {
    expect(canonicalToolName("mcp__eft-toolset__delete_from_library")).toBe("delete_from_library");
    expect(canonicalToolName("functions.getItem")).toBe("get_item");
    expect(canonicalToolName("eft/search-items")).toBe("search_items");
    expect(canonicalToolName("eft_get_weapon")).toBe("get_weapon");
    expect(canonicalToolName("EditRaidPlan")).toBe("edit_raid_plan");
    expect(canonicalToolName("search_item")).toBe("search_items");
    expect(canonicalToolName("mystery_tool")).toBe("mystery_tool");
  });

  it("classifies aliased names like the tool they call", () => {
    expect(classifyToolCall("mcp__eft__getItem", {})).toBe("read");
    expect(classifyToolCall("deleteFromLibrary", { type: "build", id: "b1" })).toBe("confirm");
    expect(classifyToolCall("mcp__eft__evaluateBuild", { saveTo: { id: "b1" } })).toBe("confirm");
  });

  it("takes caller aliases", () => {
    const aliases = { trash_build: "delete_from_library", lookup: "lookup_term" };
    expect(classifyToolCall("lookup", {}, { aliases })).toBe("read");
    expect(classifyToolCall("trashBuild", {}, { aliases })).toBe("confirm");
    expect(buildConfirmationCard("trash_build", { type: "build", id: "b1" }, undefined, { aliases }).title).toBe("Delete saved build");
  });
});

describe("buildConfirmationCard", () => {
  const card = (tool: string, args: Record<string, unknown>) => buildConfirmationCard(tool, args);

  it("fills every field and keeps the call", () => {
    const args = { type: "build", id: "b1", baseVersion: 2 };
    const result = buildConfirmationCard("delete_from_library", args, "action-1");
    expect(result).toEqual({
      actionId: "action-1",
      toolName: "delete_from_library",
      args,
      title: "Delete saved build",
      summary: expect.any(String),
      impact: expect.any(String),
      severity: "danger",
      targetLabel: "b1",
    });
  });

  it("gives the same call the same id, and a different call a different one", () => {
    const a = card("revoke_link", { link: "https://x/s/abc" });
    const b = card("revoke_link", { link: "https://x/s/abc" });
    const c = card("revoke_link", { link: "https://x/s/def" });
    expect(a.actionId).toBe(b.actionId);
    expect(a.actionId).not.toBe(c.actionId);
    expect(card("x", { a: 1, b: 2 }).actionId).toBe(card("x", { b: 2, a: 1 }).actionId);
  });

  it.each([
    ["regular", "PvP"],
    ["pve", "PvE"],
    ["pvp-season", "seasonal PvP"],
  ])("identifies which mode will lose progress on a %s reset", (gameMode, label) => {
    expect(card("reset_quest_progress", { gameMode })).toMatchObject({
      title: expect.stringContaining(label),
      severity: "danger",
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["manage_raid_plan", { plan: "p1", action: "transfer", member: "Bob" }, "danger"],
    ["edit_raid_plan", { plan: "p1", ops: [{ op: "remove_quest", quest: "q1" }] }, "danger"],
    ["share_link", { type: "raid_plan", id: "p1", access: "invite", role: "editor" }, "warning"],
    ["unknown_tool", {}, "warning"],
  ])("requires confirmation and communicates risk for %s", (tool, args, severity) => {
    expect(classifyToolCall(tool, args)).toBe("confirm");
    expect(card(tool, args)).toMatchObject({ toolName: tool, args, severity });
  });

  it("summarises a mixed raid plan batch", () => {
    const result = card("edit_raid_plan", {
      plan: "p1",
      ops: [{ op: "add_waypoint" }, { op: "delete_note", target: "n1" }, { op: "delete_note", target: "n2" }],
    });
    expect(result.summary).toBe("Add 1 waypoint, delete 2 notes");
    expect(result.targetLabel).toBe("p1");
    expect(result.severity).toBe("danger");
  });

  it("names the saved build a saveTo would overwrite", () => {
    const result = card("modify_build", { build: BUILD, saveTo: { id: "abc123" } });
    expect(result.summary).toBe("Save the result of modify build over saved build abc123.");
    expect(result.targetLabel).toBe("abc123");
  });

  it("counts quests being reopened, one per op", () => {
    expect(card("update_quest_progress", { ops: [{ op: "uncomplete", quest: "q1" }, { op: "uncomplete", quest: "q2" }] }).summary).toBe("Reopen 2 quests (PvP).");
    expect(card("update_quest_progress", { gameMode: "pvp-season", ops: [{ op: "untick_objective", objective: "o1" }, { op: "set_level", level: null }] }).summary).toBe(
      "Untick 1 objective, clear the level (seasonal PvP)."
    );
  });

  it("leaves targetLabel out when there is nothing to name", () => {
    expect(card("reset_quest_progress", {})).not.toHaveProperty("targetLabel");
  });

  it("canonicalises the tool name on the card", () => {
    expect(card("mcp__eft__revokeLink", { link: "https://x/s/abc" }).toolName).toBe("revoke_link");
  });
});
