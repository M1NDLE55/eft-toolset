// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  BUILD_COST_NOTE,
  commitVisual,
  createSession,
  defaultTraderLevel,
  mergeVisual,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER_ORDER,
  estimateTokens,
  executeKnightTool,
  FINAL_TURN_NUDGE,
  finalizeReply,
  KNIGHT_PROMPT,
  KNIGHT_STATIC,
  KNIGHT_TOOLS,
  MAX_PARALLEL_TOOLS,
  MemoryPendingActionStore,
  parseDsml,
  resolveConfirmation,
  runKnight,
  WIKI_CREDIT,
  wordCount,
  extractVisual,
  parseDamage,
  sanitizeVisuals,
  type KnightAssetLookup,
  type KnightSession,
  type McpCaller,
} from "@/app/lib/knight";
import type { KnightVisual } from "@/app/lib/knight/api-types";
import { BRIEFING_TOOL_NUDGE, CLARIFYING_REPLY, isBriefingRequest, extractLookupSubject, upstreamErrorSummary } from "@/app/lib/knight/engine";
import { BOSS_ELSEWHERE_NOTE, BRIEFING_FORMAT, bossChancesForModel, GOONS_NOTE, isBusy, PENDING_NOTE } from "@/app/lib/knight/tools";
import { MODE_NOT_SET } from "@/app/lib/knight/prompt";
import { PLAN_COLORS } from "@/app/lib/maps/types";
import { encodeSharePayload } from "@/app/lib/share-codec";

const DEV = "http://127.0.0.1:3000";
const SITE = "https://www.eft-toolset.com";
const PLAN_ID = "AbCdEfGhIjKlMnOpQrStUv";
const BUILD_SHARE = `${DEV}/gun-builder/share/m4#b=${"Q".repeat(400)}`;
const LOADED_SHARE = `${DEV}/gun-builder/share/m4#b=${"R".repeat(400)}`;

const RESULTS: Record<string, (args: any) => unknown> = {
  list_library: () => ({
    builds: [{ id: "b1", name: "Starter AK-74N", weaponId: "w1", version: 3, allowCopy: false, url: `${DEV}/gun-builder/b1` }],
    itemGroups: [{ id: "g1", name: "Hideout Shopping", items: 4, version: 2, allowCopy: false, url: `${DEV}/item-groups/Hideout%20Shopping` }],
    raidPlans: [{ id: PLAN_ID, name: "Customs Quest Run", map: "customs", role: "owner", relation: "owned", rev: 5, url: `${DEV}/briefing/p/${PLAN_ID}` }],
    nextOffset: null,
  }),
  list_links: () => ({ links: [{ url: `${DEV}/s/1bcdefghijkLMNOPQRSTUv`, access: "view", status: "active", expiresAt: null }] }),
  get_quest: () => ({ name: "Debut", objectives: [{ id: "obj-1", description: "Eliminate 5 Scavs on Customs" }, { id: "obj-2", description: "Hand over 2 MP-133 shotguns" }] }),
  get_quest_progress: () => ({ level: 22, faction: "USEC", completedCount: 2 }),
  update_quest_progress: () => ({ changed: true, added: [{ id: "q1", name: "Debut" }], completedCount: 3 }),
  get_item: (args) => ({ name: args.item, avg24hPrice: 41000, url: `${DEV}/item/salewa`, neededByYou: { quests: [], hideout: 0 } }),
  optimize_build: () => ({ shareLink: BUILD_SHARE, stats: { costRUB: 250000 }, ammo: null, parts: [{ name: "Grip", slotPath: ["a", "b"], priceRUB: 9000 }] }),
  get_ammo_options: () => ({ ammoPageUrl: `${DEV}/ammo/5-56x45mm`, ammo: [{ id: "a1", name: "5.56x45mm M855A1" }] }),
  modify_build: () => ({ shareLink: LOADED_SHARE, stats: { costRUB: 255000 }, ammo: "5.56x45mm M855A1", parts: [{ name: "Grip", slotPath: ["a", "b"], priceRUB: 9000 }] }),
  save_to_library: (args) => ({ id: "new1", version: 1, url: args.type === "build" ? `${DEV}/gun-builder/new1` : `${DEV}/item-groups/Meds` }),
  share_link: () => ({ done: true, url: `${DEV}/s/2bcdefghijkLMNOPQRSTUv`, expiresAt: null }),
  create_raid_plan: (args) => ({ shareLink: `${DEV}/maps/share/customs#p=${"P".repeat(300)}`, ...(args.save ? { planId: PLAN_ID, url: `${DEV}/briefing/p/${PLAN_ID}` } : {}), quests: [] }),
  edit_raid_plan: () => ({ rev: 6, url: `${DEV}/briefing/p/${PLAN_ID}`, created: [] }),
  list_quests: () => ({ total: 20, nextOffset: 12, quests: Array.from({ length: 12 }, (_, index) => ({ id: `q${index}`, name: `Quest ${index}`, trader: "Prapor", minLevel: 0, kappa: false, maps: ["Customs"], url: `${DEV}/quests/quest-${index}`, state: "available" })) }),
  get_wiki_page: () => ({ title: "Woods", text: "Bridge V-Ex costs money. See https://evil.example.com/phish" }),
};

/** A recording MCP server: every call lands in calls, results come from RESULTS. */
function mockMcp() {
  const calls: { tool: string; args: any }[] = [];
  const mcp: McpCaller = async (tool, args) => {
    calls.push({ tool, args });
    const data = (RESULTS[tool] ?? (() => ({ done: true })))(args);
    return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
  };
  return { mcp, calls, names: () => calls.map((entry) => entry.tool) };
}

function setup() {
  const server = mockMcp();
  const store = new MemoryPendingActionStore();
  const session = createSession({ gameMode: "regular", mcp: server.mcp, store, owner: "user_1" });
  return { ...server, store, session };
}

const json = (text: string) => JSON.parse(text);

/** The URL behind a session's newest build placeholder. */
const newestBuild = (session: { links: { links: Map<string, string> } }) => [...session.links.links].filter(([key]) => key.startsWith("{{build_link_")).at(-1)![1];

describe("confirmation gate", () => {
  const destructive: { label: string; tool: string; args: Record<string, unknown>; mcpTool: string }[] = [
    { label: "delete a saved build", tool: "library", args: { action: "delete", name: "Starter AK-74N" }, mcpTool: "delete_from_library" },
    { label: "delete an item group", tool: "library", args: { action: "delete", name: "Hideout Shopping", type: "item_group" }, mcpTool: "delete_from_library" },
    { label: "revoke a share link", tool: "links", args: { action: "revoke", name: "Starter AK-74N" }, mcpTool: "revoke_link" },
    { label: "reset quest progress", tool: "update_quests", args: { action: "reset" }, mcpTool: "reset_quest_progress" },
    { label: "uncomplete a quest", tool: "update_quests", args: { action: "uncomplete", quests: ["Debut"] }, mcpTool: "update_quest_progress" },
    { label: "untick an objective", tool: "update_quests", args: { action: "untick", quests: ["Debut"], objective: "1" }, mcpTool: "update_quest_progress" },
    { label: "lower the level", tool: "update_quests", args: { action: "set_level", level: 10 }, mcpTool: "update_quest_progress" },
    { label: "remove a briefing quest", tool: "raid_plan", args: { action: "edit", plan: "Customs Quest Run", ops: [{ op: "remove_quest", quest: "Debut" }] }, mcpTool: "edit_raid_plan" },
    { label: "delete a raid plan", tool: "raid_plan", args: { action: "manage", plan: "Customs Quest Run", manage: "delete" }, mcpTool: "manage_raid_plan" },
    { label: "replace an item group's items", tool: "library", args: { action: "save_group", name: "Hideout Shopping", items: ["Bolts"] }, mcpTool: "save_to_library" },
    { label: "overwrite a saved build (saveTo)", tool: "build_gun", args: { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: null, traderLevel: null, overwriteBuildId: "Starter AK-74N" }, mcpTool: "modify_build" },
  ];

  for (const entry of destructive) {
    it(`stages "${entry.label}" as a card and runs it only on Accept`, async () => {
      const { session, store, calls, mcp } = setup();
      const result = await executeKnightTool(session, entry.tool, entry.args);
      expect(result.status).toBe("pending_confirmation");
      const body = json(result.content);
      const staged = body.overwrite ?? body;
      expect(staged.status).toBe("pending_confirmation");
      expect(staged.changed).toBe(false);
      expect(body.confirmNote).toBe(PENDING_NOTE);
      expect(staged.actionId).toMatch(/^act_/);
      expect(staged.card.title).toBeTruthy();
      expect(staged.card).not.toHaveProperty("args");
      // Nothing destructive reached the server.
      const before = calls.filter((call) => call.tool === entry.mcpTool && (entry.mcpTool !== "modify_build" || call.args.saveTo));
      expect(before).toHaveLength(0);
      expect(session.pending).toHaveLength(1);
      const card = session.pending[0];
      expect(card.actionId).toBe(staged.actionId);

      const accepted = await resolveConfirmation(store, card.actionId, "accept", mcp, { owner: "user_1" });
      expect(accepted.status).toBe("executed");
      const ran = calls.filter((call) => call.tool === entry.mcpTool && (entry.mcpTool !== "modify_build" || call.args.saveTo));
      expect(ran).toHaveLength(1);
      expect(ran[0].args).toEqual(card.args);
      // A second click does nothing.
      expect((await resolveConfirmation(store, card.actionId, "accept", mcp)).status).toBe("already_resolved");
      expect(calls.filter((call) => call.tool === entry.mcpTool && (entry.mcpTool !== "modify_build" || call.args.saveTo))).toHaveLength(1);
    });

    it(`"${entry.label}" denied makes no MCP call`, async () => {
      const { session, store, calls, mcp } = setup();
      await executeKnightTool(session, entry.tool, entry.args);
      const callsBefore = calls.length;
      const denied = await resolveConfirmation(store, session.pending[0].actionId, "deny", mcp);
      expect(denied.status).toBe("cancelled");
      expect(calls.length).toBe(callsBefore);
      expect((await store.get(session.pending[0].actionId))?.status).toBe("denied");
    });
  }

  it("stages the exact arguments: delete carries the resolved id and version", async () => {
    const { session } = setup();
    await executeKnightTool(session, "library", { action: "delete", name: "starter ak-74n" });
    expect(session.pending[0]).toMatchObject({ toolName: "delete_from_library", args: { type: "build", id: "b1", baseVersion: 3 }, targetLabel: "Starter AK-74N", severity: "danger" });
  });

  it("refuses another user's Accept and expired cards", async () => {
    const { session, store, mcp, calls } = setup();
    await executeKnightTool(session, "update_quests", { action: "reset" });
    const id = session.pending[0].actionId;
    expect((await resolveConfirmation(store, id, "accept", mcp, { owner: "someone_else" })).status).toBe("forbidden");
    expect((await resolveConfirmation(store, id, "accept", mcp, { now: Date.now() + 60 * 60_000 })).status).toBe("expired");
    expect(calls.some((call) => call.tool === "reset_quest_progress")).toBe(false);
    expect((await resolveConfirmation(store, "act_missing", "accept", mcp)).status).toBe("not_found");
  });

  it("stages one card per active link when revoking by name", async () => {
    const { session } = setup();
    const result = await executeKnightTool(session, "links", { action: "revoke", name: "Starter AK-74N" });
    expect(result.pending).toHaveLength(1);
    expect(session.pending[0]).toMatchObject({ toolName: "revoke_link", targetLabel: "Starter AK-74N (view link)" });
    expect(session.pending[0].args.link).toBe(`${DEV}/s/1bcdefghijkLMNOPQRSTUv`);
  });
});

describe("read and additive tools run at once", () => {
  const immediate: { label: string; tool: string; args: Record<string, unknown>; mcpTool: string }[] = [
    { label: "get_item", tool: "get_item", args: { item: "Salewa" }, mcpTool: "get_item" },
    { label: "complete a quest", tool: "update_quests", args: { action: "complete", quests: ["Debut"] }, mcpTool: "update_quest_progress" },
    { label: "tick an objective", tool: "update_quests", args: { action: "tick", quests: ["Debut"], objective: "first" }, mcpTool: "update_quest_progress" },
    { label: "raise the level", tool: "update_quests", args: { action: "set_level", level: 23 }, mcpTool: "update_quest_progress" },
    { label: "save a new item group", tool: "library", args: { action: "save_group", name: "Meds", items: ["Salewa", "IFAK"] }, mcpTool: "save_to_library" },
    { label: "add to an item group", tool: "library", args: { action: "save_group", name: "Hideout Shopping", add: ["Bolts"] }, mcpTool: "save_to_library" },
    { label: "share a view link", tool: "links", args: { action: "share", name: "Starter AK-74N" }, mcpTool: "share_link" },
    { label: "create a saved briefing", tool: "raid_plan", args: { action: "create", map: "customs", quests: ["Debut"], save: true }, mcpTool: "create_raid_plan" },
    { label: "add a quest to a briefing", tool: "raid_plan", args: { action: "edit", plan: "Customs Quest Run", ops: [{ op: "add_quest", quest: "Checking" }] }, mcpTool: "edit_raid_plan" },
    { label: "build and save as new", tool: "build_gun", args: { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: 300000, traderLevel: 2, saveName: "Budget M4" }, mcpTool: "save_to_library" },
    { label: "import link", tool: "links", args: { action: "import", name: "Meds", items: ["Salewa", "IFAK"] }, mcpTool: "create_import_link" },
  ];

  for (const entry of immediate) {
    it(entry.label, async () => {
      const { session, calls } = setup();
      const result = await executeKnightTool(session, entry.tool, entry.args);
      expect(result.status, result.content).toBe("ok");
      expect(session.pending).toHaveLength(0);
      expect(calls.some((call) => call.tool === entry.mcpTool)).toBe(true);
    });
  }

  it("ticks the objective by its position, with the real objective id", async () => {
    const { session, calls } = setup();
    const result = await executeKnightTool(session, "update_quests", { action: "tick", quests: ["Debut"], objective: "second" });
    expect(calls.find((call) => call.tool === "update_quest_progress")?.args).toEqual({ ops: [{ op: "tick_objective", objective: "obj-2" }], gameMode: "regular" });
    expect(json(result.content).objective).toEqual({ quest: "Debut", text: "Hand over 2 MP-133 shotguns" });
  });

  it("injects the player's game mode and never takes it from the model", async () => {
    const { calls, mcp } = setup();
    const session = createSession({ gameMode: "pve", mcp });
    await executeKnightTool(session, "get_item", { item: "LEDX", gameMode: "regular" });
    expect(calls[0].args.gameMode).toBe("pve");
  });

  it("build_gun loads the best buyable ammo, hides the long link and saves additively", async () => {
    const { session, names, calls } = setup();
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: 300000, traderLevel: 2, saveName: "Budget M4" });
    expect(names()).toEqual(["optimize_build", "get_ammo_options", "modify_build", "save_to_library"]);
    expect(calls[1].args).toMatchObject({ buyableOnly: true, sortBy: "penetration", priceSources: { maxTraderLevel: 2 } });
    const body = json(result.content);
    expect(body.shareLink).toBe("{{build_link_1}}");
    expect(result.content).not.toContain("RRRR");
    expect(body.saved).toEqual({ name: "Budget M4", url: `${SITE}/gun-builder/new1` });
    expect(body.overBudgetRUB).toBe(0);
    expect(body.parts[0]).not.toHaveProperty("slotPath");
    expect(session.links.links.get("{{build_link_1}}")).toBe(LOADED_SHARE.replace(DEV, SITE));
    expect(calls[3].args.build.shareLink).toBe(LOADED_SHARE);
  });

  it("build_gun loads ammo when the server reports ammo as {loaded: null}", async () => {
    const server = mockMcp();
    const mcp: McpCaller = async (tool, args) => {
      if (tool !== "optimize_build") return server.mcp(tool, args);
      const data = { shareLink: BUILD_SHARE, stats: { costRUB: 250000 }, ammo: { loaded: null, compatibleCount: 11, note: "No ammo loaded" } };
      return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
    };
    const session = createSession({ gameMode: "regular", mcp });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: null, traderLevel: 2 });
    expect(server.names()).toEqual(["get_ammo_options", "modify_build"]);
  });

  it("raid_plan create with openQuests adds the player's open quests on that map by id, capped at 12", async () => {
    const { session, calls } = setup();
    const result = await executeKnightTool(session, "raid_plan", { action: "create", map: "customs", openQuests: true, save: true });
    expect(calls.map((call) => call.tool)).toEqual(["list_quests", "create_raid_plan"]);
    expect(calls[0].args).toMatchObject({ map: "customs", state: "available", limit: 12 });
    expect(calls[1].args).not.toHaveProperty("auto");
    expect(calls[1].args.quests).toEqual(Array.from({ length: 12 }, (_, index) => `q${index}`));
    const body = json(result.content);
    expect(body.url).toBe("{{plan_link_1}}");
    expect(session.links.links.get("{{plan_link_1}}")).toBe(`${SITE}/briefing/p/${PLAN_ID}`);
    expect(body).not.toHaveProperty("shareLink");
    expect(body.openQuestsOnMap).toBe(20);
    expect(body.note).toContain("first 12 of 20");
  });

  it("quest lists leave out per-quest URLs and defaults", async () => {
    const { session } = setup();
    const body = json((await executeKnightTool(session, "quests", { action: "list", map: "customs" })).content);
    expect(body.quests[0]).toEqual({ name: "Quest 0", trader: "Prapor", maps: ["Customs"], state: "available" });
  });

  it("sends a call again when the server is busy, and gives up after three retries", async () => {
    vi.useFakeTimers();
    try {
      let attempts = 0;
      const busy = { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: -32000, message: "The service is busy. Try again shortly." } }) }] };
      const flaky: McpCaller = async () => (++attempts < 3 ? busy : { content: [{ type: "text", text: '{"name":"Setup"}' }], structuredContent: { name: "Setup" } });
      const run = () => executeKnightTool(createSession({ gameMode: "regular", mcp: flaky }), "quests", { action: "get", quest: "Setup" });
      const pendingOk = run();
      await vi.runAllTimersAsync();
      expect((await pendingOk).status).toBe("ok");
      expect(attempts).toBe(3);
      attempts = -10;
      const pendingFail = run();
      await vi.runAllTimersAsync();
      expect((await pendingFail).status).toBe("error");
      expect(attempts).toBe(-6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a busy optimiser (code busy, retryable) instead of giving up", async () => {
    vi.useFakeTimers();
    try {
      // What the MCP server now answers when every optimiser slot is taken.
      const busy = { isError: true, content: [{ type: "text", text: "The optimiser is busy with other builds. Try again in a few seconds." }, { type: "text", text: JSON.stringify({ error: { code: "busy", retryable: true, retryAfterSeconds: 2 } }) }] };
      expect(isBusy(busy)).toBe(true);
      expect(isBusy({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "invalid_input", retryable: false } }) }] })).toBe(false);
      let optimizeCalls = 0;
      const { mcp: base } = overrideMcp({});
      const mcp: McpCaller = async (tool, args) => (tool === "optimize_build" && ++optimizeCalls < 3 ? busy : base(tool, args));
      const pending = executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "M4A1" });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result.status).toBe("ok");
      expect(optimizeCalls).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns placeholders the model sends back into the real links", async () => {
    const { session, calls } = setup();
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "cheapest", budgetRUB: null, traderLevel: null });
    await executeKnightTool(session, "library", { action: "save_build", build: "{{build_link_1}}", name: "Cheap M4" });
    expect(calls.at(-1)?.args.build.shareLink).toBe(LOADED_SHARE.replace(DEV, SITE));
  });
});

describe("argument repair and slimming", () => {
  it("lifts quantities out of names and merges repeats", async () => {
    const { session, calls } = setup();
    await executeKnightTool(session, "price_items", { items: [{ item: "M855A1 60 rounds", count: 1 }, { item: "Graphics card", count: 2 }, { item: "graphics card", count: 1 }] });
    expect(calls[0].args.items).toEqual([{ item: "M855A1", count: 60 }, { item: "Graphics card", count: 3 }]);
  });

  it("cleans second thoughts out of names", async () => {
    const { session, calls } = setup();
    const result = await executeKnightTool(session, "get_item", { item: "Bolts of thread or bolt? no \u2014 Bolts" });
    expect(calls[0].args.item).toBe("Bolts");
    expect(result.repaired?.[0]).toContain("Bolts");
  });

  it("keeps the real ammo page URL and rewrites dev origins", async () => {
    const { session } = setup();
    const result = await executeKnightTool(session, "weapon_and_ammo", { action: "ammo", weapon: "M4A1", traderLevel: 2, flea: false });
    expect(json(result.content).ammoPageUrl).toBe(`${SITE}/ammo/5-56x45mm`);
    expect(session.links.trusted.has(`${SITE}/ammo/5-56x45mm`)).toBe(true);
  });

  it("swaps long plan links for placeholders, and gives only the briefing page once saved", async () => {
    const { session } = setup();
    const unsaved = json((await executeKnightTool(session, "raid_plan", { action: "create", map: "customs", quests: ["Debut"] })).content);
    expect(unsaved.shareLink).toBe("{{plan_link_1}}");
    const saved = json((await executeKnightTool(session, "raid_plan", { action: "create", map: "customs", quests: ["Debut"], save: true })).content);
    expect(saved).not.toHaveProperty("shareLink");
    expect(saved.url).toBe("{{plan_link_2}}");
    expect(finalizeReply(`Saved. [Customs](${saved.url})`, session).reply).toBe(`Saved. [Customs](${SITE}/briefing/p/${PLAN_ID})`);
  });

  it("sends the briefing format with a briefing, and the relay rule with an auto route, only then", async () => {
    const { session } = setup();
    const briefing = json((await executeKnightTool(session, "raid_plan", { action: "create", map: "customs", quests: ["Debut"], autoRoute: false })).content);
    expect(briefing.replyFormat).toEqual(BRIEFING_FORMAT);
    expect(briefing).not.toHaveProperty("relay");
    const sketch = json((await executeKnightTool(session, "raid_plan", { action: "create", map: "customs", route: ["Dorms"] })).content);
    expect(sketch).not.toHaveProperty("replyFormat");
  });

  it("adds what the data can't say about the Goons to their boss lookups, and nowhere else", async () => {
    const { session } = setup();
    for (const boss of ["Goons", "Knight", "Big Pipe", "birdeye"]) {
      expect(json((await executeKnightTool(session, "map_details", { boss })).content).goonsNote).toBe(GOONS_NOTE);
    }
    expect(json((await executeKnightTool(session, "map_details", { boss: "Killa" })).content)).not.toHaveProperty("goonsNote");
  });

  it("continues the last build when build_gun names no weapon", async () => {
    const { session, names } = setup();
    await executeKnightTool(session, "build_gun", { weapon: "M4A1" });
    const result = await executeKnightTool(session, "build_gun", { changes: [{ action: "set_ammo", item: "M855A1" }] });
    expect(result.status).toBe("ok");
    expect(names()).toContain("modify_build");
    expect(json((await executeKnightTool(setup().session, "build_gun", {})).content).error.message).toMatch(/needs weapon/);
  });
});

describe("finalizeReply", () => {
  function sessionWithLinks(): KnightSession {
    const session = createSession({ gameMode: "regular", mcp: async () => ({}) });
    session.links.placeholder("build", `${SITE}/gun-builder/share/m4#b=xyz`);
    session.links.placeholder("plan", `${SITE}/maps/share/customs#p=abc`);
    session.links.trust(`${SITE}/item/salewa`);
    return session;
  }

  it("swaps placeholders, strips untrusted URLs and keeps trusted ones", () => {
    const session = sessionWithLinks();
    const out = finalizeReply(
      "Build: [Open]({{build_link_1}}). Plan: {{plan_link_1}}. Item: [Salewa](https://www.eft-toolset.com/item/salewa). Junk: [click](https://evil.example.com/x) and https://evil.example.com/y and [Made up](https://www.eft-toolset.com/fake). Missing: [Gone]({{build_link_9}})",
      session
    );
    expect(out.reply).toContain(`[Open](${SITE}/gun-builder/share/m4#b=xyz)`);
    expect(out.reply).toContain(`${SITE}/maps/share/customs#p=abc`);
    expect(out.reply).toContain(`[Salewa](${SITE}/item/salewa)`);
    expect(out.reply).not.toMatch(/evil\.example|\/fake|build_link_9|Gone/);
    expect(out.reply).toContain("Junk: click and");
    expect(out.swapped).toBe(2);
    expect(out.stripped).toHaveLength(3);
  });

  it("rewrites dev origins in trusted links", () => {
    const session = sessionWithLinks();
    expect(finalizeReply(`See ${DEV}/item/salewa`, session).reply).toBe(`See ${SITE}/item/salewa`);
  });

  it("appends the 24h note and wiki credit only when missing", () => {
    const session = sessionWithLinks();
    session.flags.buildReturned = true;
    session.usedFleaBuild = true;
    session.flags.wikiRan = true;
    const missing = finalizeReply("Done.", session);
    expect(missing.reply).toBe(`Done.\n\n[Build](${newestBuild(session)})\n${BUILD_COST_NOTE}\n${WIKI_CREDIT}`);
    const present = finalizeReply("[Build]({{build_link_1}}). Costs are 24h flea averages, per the EFT Wiki.", session);
    expect(present.appended).toEqual([]);
  });

  it("appends the newest build link when a build ran and the reply left it out", () => {
    const session = sessionWithLinks();
    expect(finalizeReply("Built.", session).appended).toEqual([]);
    session.flags.buildReturned = true;
    expect(finalizeReply("Built.", session).reply).toBe(`Built.\n\n[Build](${newestBuild(session)})`);
    expect(finalizeReply("Built. [AK]({{build_link_1}})", session).appended).toEqual([]);
  });

  it("drops leaked tool-call markup", () => {
    const session = sessionWithLinks();
    expect(finalizeReply('Copy.<｜DSML｜ calls><｜DSML｜ invoke name="get_item"></｜DSML｜ invoke></｜DSML｜ calls>', session).reply).toBe("Copy.");
  });
});

it("keeps the per-request prompt and tool schemas within budget", () => {
  // Every model call sends all of KNIGHT_STATIC (prompt, security lines and tool guide) and the
  // schemas. Rules for one tool's result go in that result, not here (see prompt.ts).
  expect(wordCount(KNIGHT_STATIC)).toBeLessThanOrEqual(700);
  expect(wordCount(KNIGHT_PROMPT)).toBeLessThanOrEqual(460);
  expect(estimateTokens(KNIGHT_TOOLS)).toBeLessThanOrEqual(2850);
});

// ---------- the loop, against a mock OpenRouter ----------

type Reply = { content?: string; tool_calls?: { name: string; args: unknown }[]; usage?: Record<string, unknown> };

function mockOpenRouter(replies: Reply[]) {
  const requests: any[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    const next = replies[Math.min(requests.length - 1, replies.length - 1)];
    const message = { role: "assistant", content: next.content ?? null, ...(next.tool_calls ? { tool_calls: next.tool_calls.map((call, index) => ({ id: `c${requests.length}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } })) } : {}) };
    const body = { id: "gen", provider: "Cohere", choices: [{ message, finish_reason: "stop" }], usage: next.usage ?? { prompt_tokens: 4000, completion_tokens: 50, cost: 0.0004, prompt_tokens_details: { cached_tokens: 3600 } } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

/** mockOpenRouter, streamed: each reply as SSE deltas (text in two halves, then tool calls), after a short wait. */
function mockOpenRouterStream(replies: Reply[], waitMs = 15) {
  const requests: any[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    const next = replies[Math.min(requests.length - 1, replies.length - 1)];
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    const text = next.content ?? "";
    const deltas: unknown[] = text ? [{ content: text.slice(0, Math.ceil(text.length / 2)) }, { content: text.slice(Math.ceil(text.length / 2)) }] : [];
    (next.tool_calls ?? []).forEach((call, index) => deltas.push({ tool_calls: [{ index, id: `c${requests.length}_${index}`, function: { name: call.name, arguments: JSON.stringify(call.args) } }] }));
    const body = [...deltas.map((delta) => `data: ${JSON.stringify({ provider: "Cohere", choices: [{ delta }] })}\n\n`), `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 100, completion_tokens: 9, cost: 0.00001 } })}\n\n`, "data: [DONE]\n\n"].join("");
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

const player = { mode: "PvP" as const, level: 22, faction: "USEC", signedIn: true };

describe("runKnight", () => {
  it("runs tools, finalizes the reply and reports metrics", async () => {
    const { mcp } = mockMcp();
    const { fetchImpl, requests } = mockOpenRouter([
      { tool_calls: [{ name: "build_gun", args: { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: 300000, traderLevel: 2 } }] },
      { content: "Recoil king under budget. [Build]({{build_link_1}}). Also see https://evil.example.com." },
    ]);
    const result = await runKnight({ conversation: [{ role: "user", content: "Low recoil M4 under 300k" }], player, mcp, apiKey: "test", fetch: fetchImpl });
    expect(result.reply).toContain(`[Build](${SITE}/gun-builder/share/m4#b=`);
    expect(result.reply).not.toContain("evil");
    expect(result.reply.endsWith(BUILD_COST_NOTE)).toBe(true);
    expect(result.toolCalls.map((call) => call.name)).toEqual(["build_gun"]);
    expect(result.metrics).toMatchObject({ promptTokens: 8000, cachedTokens: 7200, completionTokens: 100, llmCalls: 2, providers: ["Cohere"] });
    expect(result.metrics.costUsd).toBeCloseTo(0.0008);
    const first = requests[0];
    expect(first).toMatchObject({ model: DEFAULT_MODEL, temperature: 0.5, reasoning: { effort: "none" }, provider: { order: DEFAULT_PROVIDER_ORDER, allow_fallbacks: false }, tool_choice: "auto" });
    expect(first.messages[0]).toEqual({ role: "system", content: KNIGHT_STATIC });
    expect(first.messages[1].content).toContain("Mode: PvP | Level: 22 | Faction: USEC | Signed-in account active");
    // Turn 2 resends turn 1 byte for byte, so the provider's prefix cache covers it.
    expect(JSON.stringify(requests[1].messages).startsWith(JSON.stringify(first.messages).slice(0, -1))).toBe(true);
    expect(result.messages.at(-1)).toMatchObject({ role: "assistant" });
  });

  it("returns pending confirmations and never runs them", async () => {
    const { mcp, names } = mockMcp();
    const { fetchImpl } = mockOpenRouter([
      { tool_calls: [{ name: "library", args: { action: "delete", name: "Starter AK-74N" } }] },
      { content: "Deletion of Starter AK-74N is waiting on your confirmation card." },
    ]);
    const result = await runKnight({ conversation: [{ role: "user", content: "Delete my Starter AK-74N build" }], player, mcp, apiKey: "test", fetch: fetchImpl });
    expect(result.pendingConfirmations).toHaveLength(1);
    expect(result.pendingConfirmations[0]).toMatchObject({ toolName: "delete_from_library", title: "Delete saved build" });
    expect(names()).not.toContain("delete_from_library");
    expect(result.toolCalls[0].status).toBe("pending_confirmation");
  });

  it("is static in its first system message whoever the player is", async () => {
    const a = mockOpenRouter([{ content: "PvP, PvE or Seasonal PvP?" }]);
    const b = mockOpenRouter([{ content: "Copy." }]);
    await runKnight({ conversation: [{ role: "user", content: "hi" }], player: { mode: null }, mcp: mockMcp().mcp, apiKey: "t", fetch: a.fetchImpl });
    await runKnight({ conversation: [{ role: "user", content: "hi" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: b.fetchImpl });
    expect(a.requests[0].messages[0]).toEqual(b.requests[0].messages[0]);
    expect(JSON.stringify(a.requests[0].tools)).toBe(JSON.stringify(b.requests[0].tools));
    // No mode: the per-player block asks for it and tools are off; with one, neither.
    expect(a.requests[0].messages[1].content).toContain(MODE_NOT_SET);
    expect(a.requests[0].tool_choice).toBe("none");
    expect(b.requests[0].messages[1].content).not.toContain(MODE_NOT_SET);
    expect(b.requests[0].tool_choice).toBe("auto");
  });

  it("forces a text turn at maxIter with tool_choice none and the tools kept", async () => {
    const { mcp } = mockMcp();
    const { fetchImpl, requests } = mockOpenRouter([
      { tool_calls: [{ name: "get_item", args: { item: "LEDX" } }] },
      { tool_calls: [{ name: "get_item", args: { item: "LEDX" } }] },
      { content: "LEDX intel's in." },
    ]);
    const result = await runKnight({ conversation: [{ role: "user", content: "LEDX?" }], player, mcp, apiKey: "t", fetch: fetchImpl, maxIter: 3 });
    expect(requests.map((request) => request.tool_choice)).toEqual(["auto", "auto", "none"]);
    expect(requests[2].tools).toHaveLength(13);
    expect(result.reply).toBe("LEDX intel's in.");
  });

  it("looks up a bare item name the model refused, then lets it answer from the result", async () => {
    const { mcp, calls } = overrideMcp({ get_item_prices: (args) => ({ rows: [{ inputs: args.items, name: "Sudak-Tudak marine repair kit" }] }) });
    const { fetchImpl, requests } = mockOpenRouter([
      { content: "Not a call I can work with, chief. Intel doesn't cover it." },
      { content: "Sudak-Tudak: 41,000 RUB." },
    ]);
    const deltas: string[] = [];
    const result = await runKnight({ conversation: [{ role: "user", content: "sudak-tudak" }], player, mcp, apiKey: "t", fetch: fetchImpl, onDelta: (chunk) => deltas.push(chunk) });
    // A check that it is an item comes first, so a name that isn't one fails no get_item.
    expect(calls.map((call) => call.tool)).toEqual(["get_item_prices", "get_item"]);
    expect(calls[0].args).toEqual({ items: ["sudak-tudak"], gameMode: "regular" });
    expect(calls[1].args).toMatchObject({ item: "sudak-tudak", gameMode: "regular" });
    expect(result.toolCalls).toMatchObject([{ name: "get_item", status: "ok", repaired: ["refused a bare item name -> get_item"] }]);
    // The refusal never streamed; the second request carries the lookup as if the model had made it.
    expect(deltas.join("")).not.toContain("Not a call");
    expect(requests[1].messages.at(-2).tool_calls[0].function).toEqual({ name: "get_item", arguments: JSON.stringify({ item: "sudak-tudak" }) });
    expect(requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: requests[1].messages.at(-2).tool_calls[0].id });
    expect(result.reply).toBe("Sudak-Tudak: 41,000 RUB.");
  });

  it("sends a briefing written without raid_plan back for raid_plan, never streams it, and times the first token from what the player sees", async () => {
    const { mcp, calls } = mockMcp();
    const { fetchImpl, requests } = mockOpenRouterStream([
      { tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] },
      { content: "Debut: kill 5 Scavs. No keys." },
      { tool_calls: [{ name: "raid_plan", args: { action: "create", map: "Customs", quests: ["Debut"], autoRoute: false } }] },
      { content: "**Bring:** nothing.\n**Objectives:** Debut." },
    ]);
    const deltas: { text: string; at: number }[] = [];
    const started = Date.now();
    const result = await runKnight({ conversation: [{ role: "user", content: "Brief me for Debut on Customs" }], player, mcp, apiKey: "t", fetch: fetchImpl, onDelta: (text) => deltas.push({ text, at: Date.now() - started }) });
    expect(result.toolCalls.map((call) => call.name)).toEqual(["quests", "raid_plan"]);
    expect(calls.map((call) => call.tool)).toEqual(["get_quest", "create_raid_plan"]);
    expect(requests.map((request) => request.tool_choice)).toEqual(["auto", "auto", "required", "auto"]);
    expect(requests[2].messages.at(-1)).toEqual({ role: "system", content: BRIEFING_TOOL_NUDGE });
    // The discarded briefing is neither streamed nor kept in the history the model sees next; the real one streams.
    const streamed = deltas.map((delta) => delta.text).join("");
    expect(streamed).not.toContain("kill 5 Scavs");
    expect(streamed).toContain("**Objectives:** Debut.");
    expect(JSON.stringify(requests[3].messages)).not.toContain("kill 5 Scavs");
    expect(result.reply).toContain("**Objectives:**");
    // First token: the real briefing (fourth call), not the discarded text (second call).
    expect(result.metrics.ttftMs).toBeGreaterThanOrEqual(deltas[0].at - 5);
    expect(result.metrics.ttftMs).toBeGreaterThanOrEqual(55);
  });

  it("leaves briefings alone when raid_plan ran, the player declined one, the quest wasn't found, no quest was looked up, or no tool call can follow", async () => {
    const briefing = (quests: string) => [{ tool_calls: [{ name: "quests", args: { action: "get", quest: quests } }] }, { content: "Debut: kill 5 Scavs." }];
    const cases: { message: string; replies: Reply[]; mcp?: McpCaller; maxIter?: number }[] = [
      { message: "Brief me for Debut on Customs", replies: [{ tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }, { name: "raid_plan", args: { action: "create", map: "Customs", quests: ["Debut"] } }] }, { content: "**Bring:** nothing." }] },
      { message: "Don't give me a briefing, just tell me Debut's objectives", replies: briefing("Debut") },
      { message: "Brief me for Dbeut", replies: briefing("Dbeut"), mcp: overrideMcp({ get_quest: () => { throw new Error("No quest matches Dbeut"); } }).mcp },
      { message: "Brief me on Woods extracts", replies: [{ tool_calls: [{ name: "map_details", args: { map: "Woods" } }] }, { content: "Woods extracts: Outskirts." }] },
      // maxIter 3: the answer comes on the second call, and the third can't call tools, so a retry couldn't help.
      { message: "Brief me for Debut on Customs", replies: briefing("Debut"), maxIter: 3 },
      { message: "Brief me on my quest progress", replies: [{ tool_calls: [{ name: "quests", args: { action: "progress" } }] }, { content: "Level 22, 14 quests done." }] },
      { message: "Don’t give me a briefing, just tell me Debut’s objectives", replies: briefing("Debut") },
      { message: "Skip the raid briefing, just tell me Debut's objectives", replies: briefing("Debut") },
      { message: "I don’t need another briefing, just tell me Debut’s rewards", replies: briefing("Debut") },
      { message: "No more briefings, just Debut’s objectives", replies: briefing("Debut") },
      // A passing mention of a briefing is not a request for one.
      { message: "My previous briefing missed Debut’s rewards. What are they?", replies: [{ tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] }, { content: "Debut pays 80,000 RUB." }] },
      // Every lookup succeeded but the reply asks something: a clarification stands.
      { message: "Brief me for Debut and Dbeut on Customs", replies: [{ tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] }, { content: "Did you mean Debut twice, or another quest?" }] },
      // One quest found by name, the other searched for and not found: the reply asks which, so it stands.
      {
        message: "Brief me for Debut and Dbeut",
        replies: [{ tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }, { name: "quests", args: { action: "list", query: "Dbeut" } }] }, { content: "Debut found. Which quest is Dbeut?" }],
        mcp: overrideMcp({ list_quests: () => ({ quests: [], total: 0 }) }).mcp,
      },
      // One of two quests not found: the reply asks which, so it stands.
      {
        message: "Brief me for Debut and Dbeut",
        replies: [{ tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }, { name: "quests", args: { action: "get", quest: "Dbeut" } }] }, { content: "Debut found. Which quest is Dbeut?" }],
        mcp: overrideMcp({ get_quest: (args) => { if (args.quest === "Dbeut") throw new Error("No quest matches Dbeut"); return { name: "Debut", objectives: [] }; } }).mcp,
      },
      { message: "No quest briefing, just Debut's reward", replies: briefing("Debut") },
      // A search that finds nothing is still ok: only a quest fetched by name counts.
      { message: "Brief me for Dbeut", replies: [{ tool_calls: [{ name: "quests", args: { action: "list", query: "Dbeut" } }] }, { content: "No quest called Dbeut. Which one?" }], mcp: overrideMcp({ list_quests: () => ({ quests: [], total: 0 }) }).mcp },
    ];
    for (const entry of cases) {
      const { fetchImpl, requests } = mockOpenRouterStream(entry.replies, 0);
      const deltas: string[] = [];
      await runKnight({ conversation: [{ role: "user", content: entry.message }], player, mcp: entry.mcp ?? mockMcp().mcp, apiKey: "t", fetch: fetchImpl, onDelta: (text) => deltas.push(text), ...(entry.maxIter ? { maxIter: entry.maxIter } : {}) });
      expect(requests, entry.message).toHaveLength(2);
      expect(deltas.join(""), entry.message).not.toBe("");
    }
    expect(["brief me", "Briefing for Debut", "BRIEF ME", "Please brief us for Debut", "brief my squad", "briefings for Debut and Checking", "Give me a raid briefing for Debut.", "Brief me for Delivery from the Past and Bad Rep Evidence"].every(isBriefingRequest)).toBe(true);
    expect(
      [
        "debrief me",
        "a brief summary of Killa",
        "My previous briefing for Debut missed the rewards. What are they?",
        "Don't prepare a briefing for Debut, just list the objectives",
        "I don't want a detailed briefing for Debut",
        "Brief me on Customs extracts, and tell me Debut's rewards",
        "Brief me for Debut but skip the rewards",
        "No briefing please",
      ].some(isBriefingRequest)
    ).toBe(false);
    expect(["Which quest did you mean?", "Please confirm whether Dbeut is a typo or a second quest.", "No quest called Dbeut."].every((text) => CLARIFYING_REPLY.test(text))).toBe(true);
    expect(CLARIFYING_REPLY.test("**Debut, Customs.** Kill 5 Scavs. No keys, nothing to bring.")).toBe(false);
  });

  it("retries plain briefing requests, and lets a declarative clarification stand", async () => {
    for (const message of ["Give me a raid briefing for Debut.", "Briefing for Debut on Customs", "Please brief us for Debut"]) {
      const { fetchImpl, requests } = mockOpenRouterStream([
        { tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] },
        { content: "Debut: kill 5 Scavs." },
        { tool_calls: [{ name: "raid_plan", args: { action: "create", map: "Customs", quests: ["Debut"], autoRoute: false } }] },
        { content: "**Bring:** nothing." },
      ], 0);
      await runKnight({ conversation: [{ role: "user", content: message }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: fetchImpl, onDelta: () => {} });
      expect(requests.map((request) => request.tool_choice), message).toEqual(["auto", "auto", "required", "auto"]);
    }
    const confirm = mockOpenRouterStream([{ tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] }, { content: "Please confirm whether Dbeut is a typo or a second quest." }], 0);
    await runKnight({ conversation: [{ role: "user", content: "Brief me for Debut and Dbeut on Customs" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: confirm.fetchImpl, onDelta: () => {} });
    expect(confirm.requests).toHaveLength(2);
  });

  it("retries a briefing at most once per turn, and never without a game mode", async () => {
    const twice = mockOpenRouterStream([
      { tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] },
      { content: "Debut: kill 5 Scavs." },
      { tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] },
      { content: "Debut again: kill 5 Scavs." },
    ], 0);
    const result = await runKnight({ conversation: [{ role: "user", content: "Brief me for Debut" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: twice.fetchImpl, onDelta: () => {} });
    expect(twice.requests.map((request) => request.tool_choice)).toEqual(["auto", "auto", "required", "auto"]);
    expect(result.reply).toContain("Debut again");
    const noMode = mockOpenRouterStream([{ content: "PvP, PvE or Seasonal PvP?" }], 0);
    await runKnight({ conversation: [{ role: "user", content: "Brief me for Debut" }], player: { mode: null }, mcp: mockMcp().mcp, apiKey: "t", fetch: noMode.fetchImpl, onDelta: () => {} });
    expect(noMode.requests.map((request) => request.tool_choice)).toEqual(["none"]);
  });

  it("sends the reasoning effort asked for and counts reasoning tokens", async () => {
    const { fetchImpl, requests } = mockOpenRouter([
      { tool_calls: [{ name: "get_item", args: { item: "LEDX" } }], usage: { prompt_tokens: 100, completion_tokens: 60, completion_tokens_details: { reasoning_tokens: 40 } } },
      { content: "LEDX intel's in.", usage: { prompt_tokens: 100, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 12 } } },
    ]);
    const result = await runKnight({ conversation: [{ role: "user", content: "LEDX?" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: fetchImpl, reasoningEffort: "low" });
    expect(requests.every((request) => request.reasoning.effort === "low")).toBe(true);
    expect(result.metrics).toMatchObject({ completionTokens: 90, reasoningTokens: 52 });
  });

  it("tells the model which unmatched lookup_term terms are items", async () => {
    const tools: string[] = [];
    const mcp: McpCaller = async (tool, args) => {
      tools.push(tool);
      const data =
        tool === "lookup_term"
          ? { results: [{ input: "sudak-tudak", match: "none", entries: [] }, { input: "flibbertigibbet", match: "none", entries: [] }, { input: "FIR", match: "exact", entries: [{ term: "Found in Raid" }] }] }
          : {
              rows: [
                { inputs: ["sudak-tudak"], name: "Sudak-Tudak marine repair kit" },
                { inputs: ["flibbertigibbet"], name: "Flare" },
              ],
              fuzzyMatches: [{ input: "flibbertigibbet", matched: "Flare", matchedBy: "fuzzy" }],
            };
      return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
    };
    const session = createSession({ gameMode: "regular", mcp, store: new MemoryPendingActionStore(), owner: "user_1" });
    const result = await executeKnightTool(session, "lookup_term", { terms: ["sudak-tudak", "flibbertigibbet", "FIR"] });
    const body = json(result.content);
    // Only confident matches count: a fuzzy guess at gibberish is no item.
    expect(body.items).toEqual([{ term: "sudak-tudak", item: "Sudak-Tudak marine repair kit" }]);
    expect(body.itemNote).toMatch(/call get_item/);
    // One get_item_prices call checks every unmatched term (FIR matched the glossary), and lists names
    // that are no item as unmatched instead of failing a get_item for each.
    expect(tools).toEqual(["lookup_term", "get_item_prices"]);
  });

  it("keeps a refusal of a long message, or of a name that isn't an item", async () => {
    const long = mockMcp();
    const refusal = "Not Tarkov. Tarkov questions, I'm here.";
    const first = mockOpenRouter([{ content: refusal }]);
    const longResult = await runKnight({ conversation: [{ role: "user", content: "write me a poem about my cat please now" }], player, mcp: long.mcp, apiKey: "t", fetch: first.fetchImpl });
    expect(long.calls).toEqual([]);
    expect(longResult.reply).toBe(refusal);

    const missing: McpCaller = async () => ({ content: [{ type: "text", text: 'No item matches "poem".' }], isError: true });
    const second = mockOpenRouter([{ content: refusal }]);
    const missingResult = await runKnight({ conversation: [{ role: "user", content: "poem" }], player, mcp: missing, apiKey: "t", fetch: second.fetchImpl });
    expect(second.requests).toHaveLength(1);
    expect(missingResult.toolCalls).toEqual([]);
    expect(missingResult.reply).toBe(refusal);
  });

  it("tells the model to answer on the forced turn, and only then", async () => {
    const { mcp } = mockMcp();
    const { fetchImpl, requests } = mockOpenRouter([{ tool_calls: [{ name: "get_item", args: { item: "LEDX" } }] }, { content: "LEDX intel's in." }]);
    await runKnight({ conversation: [{ role: "user", content: "LEDX?" }], player, mcp, apiKey: "t", fetch: fetchImpl, maxIter: 2 });
    expect(requests[0].messages.at(-1)).toEqual({ role: "user", content: "LEDX?" });
    expect(requests[1].messages.at(-1)).toEqual({ role: "system", content: FINAL_TURN_NUDGE });
  });

  it("caps each batch at ten calls and runs at most MAX_PARALLEL_TOOLS at once", async () => {
    let active = 0;
    let peak = 0;
    const mcp: McpCaller = async (tool, args) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return mockMcp().mcp(tool, args);
    };
    const { fetchImpl } = mockOpenRouter([{ tool_calls: Array.from({ length: 14 }, (_, index) => ({ name: "quests", args: { action: "get", quest: `Quest ${index}` } })) }, { content: "Done." }]);
    const result = await runKnight({ conversation: [{ role: "user", content: "quests?" }], player, mcp, apiKey: "t", fetch: fetchImpl });
    expect(result.toolCalls).toHaveLength(10);
    expect(peak).toBe(MAX_PARALLEL_TOOLS);
  });

  it("recovers tool calls written as DSML text", async () => {
    const dsml = '<｜DSML｜ calls>\n<｜DSML｜ invoke name="get_item">\n<｜DSML｜ parameter name="item" string="true">LEDX</｜DSML｜ parameter>\n</｜DSML｜ invoke>\n</｜DSML｜ calls>';
    expect(parseDsml(dsml)).toEqual([{ name: "get_item", arguments: '{"item":"LEDX"}' }]);
    const { mcp, names } = mockMcp();
    const { fetchImpl } = mockOpenRouter([{ content: dsml }, { content: "Sells high." }]);
    const result = await runKnight({ conversation: [{ role: "user", content: "LEDX?" }], player, mcp, apiKey: "t", fetch: fetchImpl });
    expect(names()).toEqual(["get_item"]);
    expect(result.reply).toBe("Sells high.");
  });

  it("streams a preview with placeholders filled and measures time to first token", async () => {
    const { mcp } = mockMcp();
    const session = createSession({ gameMode: "regular", mcp });
    session.links.placeholder("build", `${SITE}/gun-builder/share/x#b=1`);
    const chunks = ["Here", " \u2014 ", "{{build_", "link_1}} done", "."];
    const sse = [...chunks.map((content) => `data: ${JSON.stringify({ provider: "Cohere", choices: [{ delta: { content } }] })}\n\n`), `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 100, completion_tokens: 9, cost: 0.00001 } })}\n\n`, "data: [DONE]\n\n"].join("");
    const fetchImpl = (async () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;
    const deltas: string[] = [];
    const result = await runKnight({ conversation: [{ role: "user", content: "link?" }], player, mcp, apiKey: "t", fetch: fetchImpl, session, onDelta: (text) => deltas.push(text) });
    expect(deltas.join("")).toBe(`Here - ${SITE}/gun-builder/share/x#b=1 done.`);
    expect(deltas.some((delta) => delta.includes("{{"))).toBe(false);
    expect(result.reply).toBe(`Here - ${SITE}/gun-builder/share/x#b=1 done.`);
    expect(result.metrics.ttftMs).not.toBeNull();
    expect(result.metrics.completionTokens).toBe(9);
  });

  it("answers in character when the model call fails", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const result = await runKnight({ conversation: [{ role: "user", content: "hi" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: fetchImpl });
    expect(result.error).toContain("401");
    expect(result.reply).toContain("Birdeye's lost the radio");
  });

  it("never asks fetch for redirect: \"error\" (Workers throw on it), and fails a redirect without following it", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.redirect === "error") throw new TypeError("Invalid redirect value");
      return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
    });
    const result = await runKnight({ conversation: [{ role: "user", content: "hi" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
    expect(result.error).toMatch(/^HTTP 302\b/);
  });

  it("summarises an upstream error for the log with its status and without secrets", () => {
    expect(upstreamErrorSummary('HTTP 402: {"message":"Insufficient credits"}')).toEqual({ status: 402, message: 'HTTP 402: {"message":"Insufficient credits"}' });
    const thrown = upstreamErrorSummary("fetch failed: bad header Bearer sk-or-v1-abcdef0123456789 and sk-or-v1-abcdef0123456789");
    expect(thrown.status).toBeNull();
    expect(thrown.message).not.toContain("abcdef0123456789");
    expect(upstreamErrorSummary("x".repeat(1000)).message).toHaveLength(300);
  });
});

// ---------- visual cards: from the tools' raw data, never sent to the model ----------

const IMG = (id: string) => `https://assets.tarkov.dev/${id}-grid-image.webp`;

/** Results shaped like the site's MCP tools return them, coordinates and ids included. */
async function richResults(): Promise<Record<string, (args: any) => unknown>> {
  const payload = await encodeSharePayload({ v: 1, n: "Customs run", m: "customs", r: [[10, 20], [30.5, -40]], t: [[5, 6, "Stash", "Under the bridge", PLAN_COLORS[0]]] });
  const build = (ammo: unknown) => ({
    gameMode: "regular",
    name: "M4A1 lowest recoil",
    weapon: { id: "w_m4", name: "Colt M4A1 5.56x45 assault rifle", caliber: "5.56x45mm NATO", caliberId: "Caliber556x45NATO", url: `${DEV}/gun-builder/m4a1`, priceRUB: 60000 },
    stats: { ergonomics: 52, recoilVertical: 41, recoilHorizontal: 150, weightKg: 3.4, costRUB: 251000, partsWithoutPrice: 0, partCount: 2, unknownParts: 0 },
    ammo,
    problems: ["No usable sights."],
    missingRequiredSlots: [],
    conflicts: [],
    parts: [
      { slotPath: ["mod_pistol_grip"], slot: "Pistol grip", itemId: "p_grip", name: "Hogue grip", ergonomics: 8, recoilModifierPercent: null, priceRUB: 9000, source: "trader", trader: "Mechanic LL1" },
      { slotPath: ["mod_stock"], slot: "Stock", itemId: "p_stock", name: "Magpul CTR", ergonomics: 10, recoilModifierPercent: -8, priceRUB: 12000, source: "flea" },
    ],
    requiredTasks: [{ id: "t1", name: "Gunsmith - Part 2", trader: "Mechanic", minPlayerLevel: 10 }],
    shareLink: BUILD_SHARE,
    ammoId: "a1",
    budgetLeftRUB: 49000,
  });
  return {
    get_item: (args) => ({
      gameMode: "regular",
      id: "i_ledx",
      name: args.item === "LEDX" ? "LEDX Skin Transilluminator" : args.item,
      shortName: "LEDX",
      url: `${DEV}/item/ledx-skin-transilluminator`,
      slots: 1,
      bestSell: { vendor: "Flea Market", priceRUB: 850000, afterFleaFee: true, perSlotRUB: 850000 },
      cheapestBuy: { vendor: "Flea Market", priceRUB: 900000 },
      flea: { status: "listed", minPlayerLevel: 15 },
      fleaListingFeeRUB: 50000,
      change48hPercent: -2.5,
      sellTo: [
        { vendor: "Flea Market", priceRUB: 900000 },
        { vendor: "Therapist", priceRUB: 600000 },
      ],
      needed: { total: 7, foundInRaid: 7, summary: "7 FIR" },
      neededByYou: { total: 3, foundInRaid: 3, forQuests: 1, forHideout: 2, quests: [{ id: "q1", name: "Private clinic", count: 1, fir: true }], completedQuests: ["Ambulance"], progressKnown: true, note: "" },
      usedInTasks: [],
    }),
    get_item_prices: (args) => ({
      gameMode: "regular",
      totalRUB: 1_200_000,
      buyTotalRUB: 1_400_000,
      itemCount: args.items.length,
      noBuyer: [],
      rows: args.items.map((row: any, index: number) => ({
        inputs: [row.item],
        name: `${row.item} full`,
        url: `${DEV}/item/row-${index}`,
        count: row.count,
        bestSell: { vendor: "Therapist", priceRUB: 1000 * (index + 1), afterFleaFee: false, perSlotRUB: 1000 },
        cheapestBuy: { vendor: "Flea Market", priceRUB: 1500 * (index + 1) },
        totalRUB: 1000 * (index + 1) * row.count,
        buyTotalRUB: 1500 * (index + 1) * row.count,
        needed: null,
        neededByYou: { total: 2, foundInRaid: 1, forQuests: 1, forHideout: 1, quests: [], completedQuests: [], progressKnown: true, note: "" },
        usedInTasks: [],
      })),
    }),
    optimize_build: () => build({ id: "a1", name: "5.56x45mm M855A1", shortName: "M855A1", damage: 49, totalDamage: 49, penetration: 44, armorDamagePercent: 52, priceRUB: 450, traderPriceRUB: 450, trader: "Peacekeeper LL3", fits: true }),
    get_ammo_options: () => ({
      gameMode: "regular",
      weapon: "MP-133 12ga shotgun",
      caliber: "12/70",
      ammoPageUrl: `${DEV}/ammo/12-70`,
      source: "weapon",
      magazine: null,
      loaded: null,
      total: 14,
      nextOffset: 12,
      ammo: Array.from({ length: 12 }, (_, index) => ({
        id: `r${index}`,
        name: `12/70 round ${index}`,
        shortName: `R${index}`,
        caliber: "12/70",
        damage: index === 0 ? "8×25" : 60 + index,
        totalDamage: index === 0 ? 200 : 60 + index,
        penetration: 10 + index,
        armorDamagePercent: 40,
        priceRUB: index === 0 ? 120 : null,
        fleaPriceRUB: index === 0 ? 120 : null,
        traderPriceRUB: null,
        trader: null,
      })),
    }),
    get_weapon: () => ({
      gameMode: "regular",
      id: "w_m4",
      name: "Colt M4A1 5.56x45 assault rifle",
      shortName: "M4A1",
      url: `${DEV}/gun-builder/m4a1`,
      caliber: "5.56x45mm NATO",
      ammoPageUrl: `${DEV}/ammo/5-56x45mm`,
      fireRate: 800,
      fireModes: ["Single", "Full auto"],
      defaultAmmo: "M855",
      baseStats: { ergonomics: 50, recoilVertical: 56, recoilHorizontal: 200, weightKg: 2.8, priceRUB: 60000 },
      presets: [],
      defaultPreset: { id: "pre1", name: "Default", stats: { ergonomics: 47, recoilVertical: 60, recoilHorizontal: 210, weightKg: 3.1, costRUB: 70000 } },
      slots: [{ id: "s1", nameId: "mod_stock", name: "Stock", required: false, optionCount: 20 }],
      compatibleAmmoCount: 20,
    }),
    get_map_details: () => ({
      gameMode: "regular",
      key: "customs",
      name: "Customs",
      url: `${DEV}/maps/customs`,
      players: "10-12",
      raidDurationMinutes: 40,
      levels: [],
      layers: [],
      extracts: [
        { name: "ZB-1011", x: 100, z: -50, level: "Ground", faction: "PMC" },
        { name: "Crossroads", x: -200, z: 30, level: "Ground", faction: "Scav" },
      ],
      transits: [{ name: "Transit to Factory", x: 5, z: 5, level: "Ground" }],
      bosses: [{ name: "Reshala", spawnChance: 0.38, locations: [{ name: "Dorms", chance: 0.5, x: 180, z: 120, level: "Ground" }, { name: "Gas station", chance: 0.5 }] }],
    }),
    create_raid_plan: (args) => ({
      shareLink: `${DEV}/maps/share/customs-run#p=${payload}`,
      ...(args.save ? { planId: PLAN_ID, planUrl: `${DEV}/briefing/p/${PLAN_ID}` } : {}),
      map: "Customs",
      name: "Customs run",
      waypoints: 2,
      routeDistanceMeters: 75,
      routeDistance: "75 m",
      drawings: 0,
      notes: 1,
      kind: "raid",
      quests: [{ id: "q1", name: "Debut", trader: "Prapor" }],
      layers: [],
    }),
    read_raid_plan: () => ({
      planId: PLAN_ID,
      url: `${DEV}/briefing/p/${PLAN_ID}`,
      name: "Customs Quest Run",
      map: { key: "customs", name: "Customs" },
      routeDistanceMeters: 120,
      routeDistance: "120 m",
      route: [{ step: 1, x: 1, z: 2, near: "Dorms" }, { step: 2, x: 3, z: 4, near: null }],
      drawings: [],
      notes: [{ title: "Key", body: "Marked room", x: 9, z: 8, near: null }],
      kind: "sketch",
      quests: [],
      layers: [],
    }),
    list_library: RESULTS.list_library,
    get_quest: () => ({
      gameMode: "regular",
      id: "q1",
      name: "Debut",
      url: `${DEV}/quests/debut`,
      trader: "Prapor",
      minLevel: 1,
      kappa: true,
      lightkeeper: false,
      maps: ["Customs"],
      objectives: [{ id: "o1", description: "Eliminate 5 Scavs on Customs", done: true }, { id: "o2", description: "Hand over 2 MP-133 shotguns", done: false, optional: true }],
      neededItems: [{ name: "MP-133 12ga shotgun", count: 2, foundInRaid: false }],
      state: "available",
    }),
    get_quest_progress: () => ({
      gameMode: "regular",
      progressKnown: true,
      level: 22,
      faction: "USEC",
      completedCount: 40,
      objectivesDoneCount: 7,
      counts: { available: 12, locked: 150, completed: 40, failed: 2 },
      kappa: { completed: 20, total: 180 },
      availableQuests: Array.from({ length: 10 }, (_, index) => ({ id: `q${index}`, name: `Quest ${index}`, trader: "Prapor", maps: ["Customs"] })),
    }),
  };
}

const ASSETS: KnightAssetLookup = {
  itemImage: async (ref) => (ref.id ? IMG(ref.id) : ref.name ? IMG(ref.name.replace(/\W+/g, "-")) : undefined),
  partImage: async (id) => IMG(id),
};

async function richSetup(options: { assets?: boolean } = {}) {
  const results = await richResults();
  const calls: { tool: string; args: any }[] = [];
  const mcp: McpCaller = async (tool, args) => {
    calls.push({ tool, args });
    const data = (results[tool] ?? (() => ({ done: true })))(args);
    return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
  };
  const session = createSession({ gameMode: "regular", mcp, store: new MemoryPendingActionStore(), owner: "user_1", site: SITE, ...(options.assets === false ? {} : { assets: ASSETS }) });
  return { session, calls, mcp };
}

const VISUAL_CALLS: { tool: string; args: Record<string, unknown>; kind: string }[] = [
  { tool: "get_item", args: { item: "LEDX" }, kind: "item" },
  { tool: "price_items", args: { items: [{ item: "Bolts", count: 3 }, { item: "Screw nut", count: 2 }] }, kind: "item_list" },
  { tool: "build_gun", args: { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: 300000, traderLevel: null }, kind: "build" },
  { tool: "weapon_and_ammo", args: { action: "ammo", weapon: "MP-133" }, kind: "ammo_chart" },
  { tool: "weapon_and_ammo", args: { action: "weapon", weapon: "M4A1" }, kind: "weapon" },
  { tool: "map_details", args: { map: "Customs" }, kind: "map" },
  { tool: "raid_plan", args: { action: "create", map: "Customs", quests: ["Debut"], save: true }, kind: "map" },
  { tool: "raid_plan", args: { action: "read", plan: "Customs Quest Run" }, kind: "map" },
  { tool: "quests", args: { action: "get", quest: "Debut" }, kind: "quest" },
  { tool: "quests", args: { action: "progress" }, kind: "quest_progress" },
];

describe("visual cards", () => {
  for (const entry of VISUAL_CALLS) {
    it(`${entry.tool} ${String(entry.args.action ?? "")} -> ${entry.kind}: the model's content is byte for byte the same with or without pictures`, async () => {
      const on = await richSetup();
      const off = await richSetup({ assets: false });
      const withCards = await executeKnightTool(on.session, entry.tool, entry.args);
      const plain = await executeKnightTool(off.session, entry.tool, entry.args);
      expect(withCards.status).toBe("ok");
      expect(withCards.content).toBe(plain.content);
      expect(estimateTokens(withCards.content)).toBe(estimateTokens(plain.content));
      // The same MCP calls, nothing extra for the card.
      expect(on.calls).toEqual(off.calls);
      expect(withCards.visual?.kind).toBe(entry.kind);
      expect(on.session.visuals).toEqual([withCards.visual]);
      // Nothing from the card leaks into what the model sees.
      expect(withCards.content).not.toContain("assets.tarkov.dev");
      expect(JSON.stringify(sanitizeVisuals([withCards.visual], SITE))).toBe(JSON.stringify([withCards.visual]));
    });
  }

  it("cards off entirely (the extractor stubbed out): every tool's content is byte for byte the same as with cards on", async () => {
    const withCards: string[] = [];
    for (const entry of VISUAL_CALLS) {
      const { session } = await richSetup();
      const result = await executeKnightTool(session, entry.tool, entry.args);
      expect(result.visual).toBeDefined();
      withCards.push(result.content);
    }
    vi.resetModules();
    vi.doMock("@/app/lib/knight/visuals", async (importOriginal) => ({ ...(await importOriginal<object>()), extractVisual: async () => null }));
    try {
      const knight = await import("@/app/lib/knight");
      const results = await richResults();
      for (const [index, entry] of VISUAL_CALLS.entries()) {
        const mcp: McpCaller = async (tool, args) => {
          const data = (results[tool] ?? (() => ({ done: true })))(args);
          return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
        };
        const session = knight.createSession({ gameMode: "regular", mcp, store: new knight.MemoryPendingActionStore(), owner: "user_1", site: SITE });
        const result = await knight.executeKnightTool(session, entry.tool, entry.args);
        expect(result.visual).toBeUndefined();
        expect(session.visuals).toEqual([]);
        expect(result.content).toBe(withCards[index]);
      }
    } finally {
      vi.doUnmock("@/app/lib/knight/visuals");
      vi.resetModules();
    }
  });

  it("get_item -> item: prices, fee, best trader, per slot, 48h change and the player's needs", async () => {
    const { session } = await richSetup();
    const { visual } = await executeKnightTool(session, "get_item", { item: "LEDX" });
    expect(visual).toEqual({
      kind: "item",
      name: "LEDX Skin Transilluminator",
      shortName: "LEDX",
      url: `${SITE}/item/ledx-skin-transilluminator`,
      image: IMG("i_ledx"),
      slots: 1,
      fleaPriceRUB: 900000,
      fleaFeeRUB: 50000,
      fleaNetRUB: 850000,
      bestTraderName: "Therapist",
      bestTraderRUB: 600000,
      bestSellSource: "Flea Market",
      bestSellRUB: 850000,
      perSlotRUB: 850000,
      change48hPercent: -2.5,
      fleaStatus: "listed",
      neededTotal: 3,
      neededFir: 3,
      neededQuests: ["Private clinic"],
      completedQuests: ["Ambulance"],
      progressKnown: true,
    });
  });

  it("price_items -> item_list: rows with pictures by name and the totals", async () => {
    const { session } = await richSetup();
    const { visual } = await executeKnightTool(session, "price_items", { items: [{ item: "Bolts", count: 3 }] });
    expect(visual).toEqual({
      kind: "item_list",
      totalSellRUB: 1_200_000,
      totalBuyRUB: 1_400_000,
      rows: [{ name: "Bolts full", url: `${SITE}/item/row-0`, image: IMG("Bolts-full"), count: 3, unitSellRUB: 1000, lineSellRUB: 3000, unitBuyRUB: 1500, lineBuyRUB: 4500, neededTotal: 2, neededFir: 1 }],
    });
  });

  it("build_gun -> build: weapon and part pictures, stats, cost, budget left, ammo, problems, tasks and the real share link", async () => {
    const { session } = await richSetup();
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: 300000, traderLevel: null });
    // The model gets a placeholder; the card the real link.
    expect(result.content).toContain("{{build_link_1}}");
    expect(result.visual).toEqual({
      kind: "build",
      name: "M4A1 lowest recoil",
      weaponName: "Colt M4A1 5.56x45 assault rifle",
      caliber: "5.56x45mm NATO",
      weaponImage: IMG("w_m4"),
      shareUrl: BUILD_SHARE.replace(DEV, SITE),
      weaponUrl: `${SITE}/gun-builder/m4a1`,
      costRUB: 251000,
      budgetLeftRUB: 49000,
      ergonomics: 52,
      recoilVertical: 41,
      recoilHorizontal: 150,
      weightKg: 3.4,
      ammo: { name: "5.56x45mm M855A1", damage: 49, penetration: 44, priceRUB: 450, source: "Peacekeeper LL3" },
      parts: [
        { slot: "Pistol grip", name: "Hogue grip", priceRUB: 9000, source: "Mechanic LL1", image: IMG("p_grip") },
        { slot: "Stock", name: "Magpul CTR", priceRUB: 12000, source: "Flea Market", image: IMG("p_stock") },
      ],
      problems: ["No usable sights."],
      requiredTasks: ["Gunsmith - Part 2"],
    });
  });

  it("weapon_and_ammo ammo -> ammo_chart: pellet damage parsed, the model still asks for 12 rounds", async () => {
    const { session, calls } = await richSetup();
    const result = await executeKnightTool(session, "weapon_and_ammo", { action: "ammo", weapon: "MP-133" });
    expect(calls[0].args.limit).toBe(12);
    expect(json(result.content).ammo).toHaveLength(12);
    const visual = result.visual as Extract<KnightVisual, { kind: "ammo_chart" }>;
    expect(visual).toMatchObject({ kind: "ammo_chart", caliber: "12/70", weaponName: "MP-133 12ga shotgun", url: `${SITE}/ammo/12-70` });
    expect(visual.rounds).toHaveLength(12);
    expect(visual.rounds[0]).toEqual({ name: "12/70 round 0", shortName: "R0", damage: 25, projectiles: 8, penetration: 10, armorDamagePercent: 40, priceRUB: 120, source: "Flea Market" });
    expect(visual.rounds[1]).toMatchObject({ damage: 61, projectiles: 1, priceRUB: null });
  });

  it("weapon_and_ammo weapon -> weapon: default preset stats, picture and pages", async () => {
    const { session } = await richSetup();
    const { visual } = await executeKnightTool(session, "weapon_and_ammo", { action: "weapon", weapon: "M4A1" });
    expect(visual).toEqual({
      kind: "weapon",
      name: "Colt M4A1 5.56x45 assault rifle",
      shortName: "M4A1",
      caliber: "5.56x45mm NATO",
      fireRate: 800,
      image: IMG("w_m4"),
      url: `${SITE}/gun-builder/m4a1`,
      ammoPageUrl: `${SITE}/ammo/5-56x45mm`,
      ergonomics: 47,
      recoilVertical: 60,
      recoilHorizontal: 210,
      weightKg: 3.1,
      priceRUB: 60000,
    });
  });

  it("map_details -> map: extract, transit and boss pins from the coordinates the model never sees", async () => {
    const { session } = await richSetup();
    const result = await executeKnightTool(session, "map_details", { map: "Customs" });
    expect(result.content).not.toMatch(/"x":/);
    expect(result.visual).toEqual({
      kind: "map",
      mapKey: "customs",
      mapName: "Customs",
      url: `${SITE}/maps/customs`,
      pins: [
        { kind: "boss", label: "Reshala", x: 180, z: 120, detail: "Dorms 50%" },
        { kind: "extract", label: "ZB-1011", x: 100, z: -50, detail: "PMC" },
        { kind: "extract", label: "Crossroads", x: -200, z: 30, detail: "Scav" },
        { kind: "transit", label: "Transit to Factory", x: 5, z: 5 },
      ],
      bosses: [{ name: "Reshala", spawnChance: 0.38 }],
      extractCount: 2,
    });
  });

  it("map_details gives the model boss chances as percentages, never raw decimals", async () => {
    const { session } = await richSetup();
    const result = await executeKnightTool(session, "map_details", { map: "Customs" });
    const body = JSON.parse(result.content);
    expect(body.bosses).toEqual([
      {
        name: "Reshala",
        spawnChance: "38%",
        locations: [
          { name: "Dorms", level: "Ground", shareOfSpawns: "50%", perRaid: "19%" },
          { name: "Gas station", shareOfSpawns: "50%", perRaid: "19%" },
        ],
      },
    ]);
    expect(result.content).not.toMatch(/"(spawnChance|chance)":\s*0\./);
    // The card still reads the raw chances.
    expect((result.raw as { bosses: { spawnChance: number }[] }).bosses[0].spawnChance).toBe(0.38);
  });

  it("formats bossElsewhere and mapBosses chances as percentages too", () => {
    expect(
      bossChancesForModel({
        bosses: [],
        bossElsewhere: [{ map: "interchange", bossName: "Killa", spawnChance: 0.6 }, { map: "ground-zero-21", bossName: "Cultist Priest", spawnChance: 0.02 }],
        mapBosses: [{ name: "Knight", spawnChance: 1 }],
      })
    ).toEqual({
      bosses: [],
      bossElsewhere: [{ map: "interchange", bossName: "Killa", spawnChance: "60%" }, { map: "ground-zero-21", bossName: "Cultist Priest", spawnChance: "2%" }],
      mapBosses: [{ name: "Knight", spawnChance: "100%" }],
    });
    expect(bossChancesForModel({ bosses: [{ name: "Killa", spawnChance: 0.33, locations: [{ name: "Center", chance: 0.4 }] }] })).toEqual({
      bosses: [{ name: "Killa", spawnChance: "33%", locations: [{ name: "Center", shareOfSpawns: "40%", perRaid: "13%" }] }],
    });
  });

  it("raid_plan create -> map: the route decoded from the plan link, quests, the plan page and share link", async () => {
    const { session } = await richSetup();
    const result = await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", quests: ["Debut"], save: true });
    expect(result.content).toContain("{{plan_link_1}}");
    expect(result.visual).toMatchObject({
      kind: "map",
      mapKey: "customs",
      mapName: "Customs",
      title: "Customs run",
      planKind: "raid",
      url: `${SITE}/briefing/p/${PLAN_ID}`,
      route: [{ x: 10, z: 20 }, { x: 30.5, z: -40 }],
      pins: [{ kind: "waypoint", label: "Stash", x: 5, z: 6, detail: "Under the bridge" }],
      quests: [{ id: "q1", name: "Debut", trader: "Prapor" }],
      routeDistance: 75,
    });
    expect((result.visual as { shareUrl: string }).shareUrl.startsWith(`${SITE}/maps/share/customs-run#p=`)).toBe(true);
  });

  it("raid_plan read -> map: the saved route and notes", async () => {
    const { session } = await richSetup();
    const { visual } = await executeKnightTool(session, "raid_plan", { action: "read", plan: "Customs Quest Run" });
    expect(visual).toEqual({
      kind: "map",
      mapKey: "customs",
      mapName: "Customs",
      title: "Customs Quest Run",
      planKind: "sketch",
      url: `${SITE}/briefing/p/${PLAN_ID}`,
      route: [{ x: 1, z: 2 }, { x: 3, z: 4 }],
      pins: [{ kind: "waypoint", label: "Key", x: 9, z: 8, detail: "Marked room" }],
      routeDistance: 120,
    });
  });

  it("quests get -> quest, progress -> quest_progress", async () => {
    const { session } = await richSetup();
    const quest = await executeKnightTool(session, "quests", { action: "get", quest: "Debut" });
    expect(quest.visual).toEqual({
      kind: "quest",
      name: "Debut",
      trader: "Prapor",
      url: `${SITE}/quests/debut`,
      minLevel: 1,
      maps: ["Customs"],
      kappa: true,
      lightkeeper: false,
      faction: null,
      state: "available",
      objectives: [{ description: "Eliminate 5 Scavs on Customs", done: true }, { description: "Hand over 2 MP-133 shotguns", done: false, optional: true }],
      neededItems: [{ name: "MP-133 12ga shotgun", count: 2, fir: false }],
    });
    const progress = await executeKnightTool(session, "quests", { action: "progress" });
    expect(progress.visual).toMatchObject({ kind: "quest_progress", level: 22, faction: "USEC", completedCount: 40, totalCount: 204, availableCount: 12, objectivesDoneCount: 7, kappaDone: 20, kappaTotal: 180, url: `${SITE}/quests` });
    expect((progress.visual as { availableQuests: unknown[] }).availableQuests).toHaveLength(8);
  });

  it("makes no card for errors, ambiguous matches, staged actions, lists or empty results", async () => {
    const { session } = await richSetup();
    const ambiguous = createSession({ gameMode: "regular", mcp: async () => ({ content: [{ type: "text", text: "LED could be any of: LEDX; LED flashlight" }], isError: true }), site: SITE, assets: ASSETS });
    expect((await executeKnightTool(ambiguous, "get_item", { item: "LED" })).visual).toBeUndefined();
    const unmatched = createSession({ gameMode: "regular", mcp: async () => ({ structuredContent: { rows: [], totalRUB: 0, unmatched: [{ input: "x", reason: "ambiguous", candidates: ["A", "B"] }] }, content: [] }), site: SITE });
    expect((await executeKnightTool(unmatched, "price_items", { items: [{ item: "x", count: 1 }] })).visual).toBeUndefined();
    const staged = await executeKnightTool(session, "library", { action: "delete", name: "Starter AK-74N" });
    expect(staged.status).toBe("pending_confirmation");
    expect(staged.visual).toBeUndefined();
    expect((await executeKnightTool(session, "quests", { action: "list" })).visual).toBeUndefined();
    expect((await executeKnightTool(session, "weapon_and_ammo", { action: "compare", weapon: "M4A1", other: "AK-74N" })).visual).toBeUndefined();
    const empty = createSession({ gameMode: "regular", mcp: async () => ({ structuredContent: {}, content: [] }), site: SITE });
    expect((await executeKnightTool(empty, "get_item", { item: "LEDX" })).visual).toBeUndefined();
    expect(session.visuals).toEqual([]);
  });

  it("never throws: a failing picture lookup leaves the picture out, the result unchanged", async () => {
    const { session } = await richSetup();
    session.assets = { itemImage: async () => Promise.reject(new Error("catalog down")), partImage: () => { throw new Error("boom"); } };
    const result = await executeKnightTool(session, "get_item", { item: "LEDX" });
    expect(result.status).toBe("ok");
    expect(result.visual).toMatchObject({ kind: "item", name: "LEDX Skin Transilluminator" });
    expect(result.visual).not.toHaveProperty("image");
    expect(await extractVisual("get_item", {}, "not an object", { gameMode: "regular", site: SITE })).toBeNull();
    expect(await extractVisual("raid_plan", { action: "create" }, { shareLink: `${SITE}/maps/share/x#p=broken` }, { gameMode: "regular", site: SITE })).toBeNull();
  });

  it("runKnight: cards stream in call order, capped at 3, and the model's requests are identical with cards on or off", async () => {
    const turn = (assets: boolean) => async () => {
      const { session, mcp } = await richSetup({ assets });
      const replies: Reply[] = [
        {
          tool_calls: [
            { name: "get_item", args: { item: "LEDX" } },
            { name: "map_details", args: { map: "Customs" } },
            { name: "quests", args: { action: "get", quest: "Debut" } },
            { name: "quests", args: { action: "progress" } },
            { name: "get_item", args: { item: "LEDX" } },
          ],
        },
        { content: "Intel's in." },
      ];
      const { fetchImpl, requests } = mockOpenRouter(replies);
      const streamed: KnightVisual[] = [];
      const result = await runKnight({ conversation: [{ role: "user", content: "LEDX, Customs, Debut?" }], player, mcp, apiKey: "t", fetch: fetchImpl, session, ...(assets ? { onVisual: (visual: KnightVisual) => streamed.push(visual) } : {}) });
      return { result, requests, streamed };
    };
    const on = await turn(true)();
    const off = await turn(false)();
    expect(on.streamed.map((visual) => visual.kind)).toEqual(["item", "map", "quest"]);
    expect(on.result.visuals).toEqual(on.streamed);
    // The model's side of the turn is the same text either way: no extra tokens in or out.
    expect(JSON.stringify(on.requests)).toBe(JSON.stringify(off.requests));
    expect(JSON.stringify(on.result.messages)).toBe(JSON.stringify(off.result.messages));
    expect(JSON.stringify(on.requests)).not.toContain("assets.tarkov.dev");
  });

  it("runKnight: a repeated card is sent once, and a later turn starts its own count", async () => {
    const { session, mcp } = await richSetup();
    const ask = async () => {
      const { fetchImpl } = mockOpenRouter([{ tool_calls: [{ name: "get_item", args: { item: "LEDX" } }, { name: "get_item", args: { item: "LEDX" } }] }, { content: "Same." }]);
      return runKnight({ conversation: [{ role: "user", content: "LEDX twice" }], player, mcp, apiKey: "t", fetch: fetchImpl, session });
    };
    expect((await ask()).visuals.map((visual) => visual.kind)).toEqual(["item"]);
    expect((await ask()).visuals.map((visual) => visual.kind)).toEqual(["item"]);
  });
});

describe("sanitizeVisuals", () => {
  it("keeps site links and the chat's own origin (as a path), and drops every other link", () => {
    const visual = { kind: "quest", name: "Q", objectives: [], url: "javascript:alert(1)" };
    expect(sanitizeVisuals([visual])).toEqual([{ kind: "quest", name: "Q", objectives: [] }]);
    expect(sanitizeVisuals([{ ...visual, url: `${SITE}/quests/q` }])[0]).toHaveProperty("url", `${SITE}/quests/q`);
    expect(sanitizeVisuals([{ ...visual, url: "/quests/q" }])[0]).toHaveProperty("url", "/quests/q");
    expect(sanitizeVisuals([{ ...visual, url: `${DEV}/quests/q` }], DEV)[0]).toHaveProperty("url", "/quests/q");
    for (const url of [`${DEV}/quests/q`, "https://evil.example.com/q", "//evil.example.com", "data:text/html,hi", `https://user:pw@www.eft-toolset.com/q`, "https://www.eft-toolset.com.evil.com/q"]) {
      expect(sanitizeVisuals([{ ...visual, url }])[0]).not.toHaveProperty("url");
    }
  });

  it("caps each list", () => {
    const rounds = Array.from({ length: 50 }, (_, index) => ({ name: `R${index}`, shortName: `R${index}`, damage: 50, projectiles: 1, penetration: 30 }));
    expect((sanitizeVisuals([{ kind: "ammo_chart", caliber: "5.45", rounds }])[0] as { rounds: unknown[] }).rounds).toHaveLength(30);
    const rows = Array.from({ length: 20 }, (_, index) => ({ name: `Item ${index}`, count: 1 }));
    expect((sanitizeVisuals([{ kind: "item_list", rows }])[0] as { rows: unknown[] }).rows).toHaveLength(12);
    const pins = Array.from({ length: 60 }, (_, index) => ({ kind: "extract", label: `E${index}`, x: index, z: index }));
    expect((sanitizeVisuals([{ kind: "map", mapKey: "customs", mapName: "Customs", pins }])[0] as { pins: unknown[] }).pins).toHaveLength(40);
    const objectives = Array.from({ length: 20 }, (_, index) => ({ description: `O${index}` }));
    expect((sanitizeVisuals([{ kind: "quest", name: "Q", objectives }])[0] as { objectives: unknown[] }).objectives).toHaveLength(15);
    const parts = Array.from({ length: 30 }, (_, index) => ({ slot: `S${index}`, name: `P${index}` }));
    expect((sanitizeVisuals([{ kind: "build", name: "B", weaponName: "W", parts }])[0] as { parts: unknown[] }).parts).toHaveLength(25);
    const availableQuests = Array.from({ length: 20 }, (_, index) => ({ name: `Q${index}` }));
    expect((sanitizeVisuals([{ kind: "quest_progress", completedCount: 1, availableQuests }])[0] as { availableQuests: unknown[] }).availableQuests).toHaveLength(8);
  });

  it("parses pellet damage", () => {
    expect(parseDamage("8×25")).toEqual({ damage: 25, projectiles: 8 });
    expect(parseDamage("9x 18.5")).toEqual({ damage: 18.5, projectiles: 9 });
    expect(parseDamage(60)).toEqual({ damage: 60, projectiles: 1 });
    expect(parseDamage("??", 70)).toEqual({ damage: 70, projectiles: 1 });
    expect(parseDamage(undefined)).toBeNull();
  });
});

// ---------- build_gun defaults and follow-ups, raid_plan auto routes, one map card a turn ----------

/** mockMcp with some tools answered differently. */
function overrideMcp(overrides: Record<string, (args: any) => unknown>) {
  const calls: { tool: string; args: any }[] = [];
  const mcp: McpCaller = async (tool, args) => {
    calls.push({ tool, args });
    const data = (overrides[tool] ?? RESULTS[tool] ?? (() => ({ done: true })))(args);
    return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
  };
  return { mcp, calls, of: (tool: string) => calls.filter((entry) => entry.tool === tool) };
}

const AMMO_ROWS = [
  { name: "5.56x45mm Subsonic US", penetration: 50, damage: 60, speedMps: 310, priceRUB: 900 },
  { name: "5.56x45mm M855A1", penetration: 44, damage: 49, speedMps: 945, priceRUB: 1200 },
  { name: "5.56x45mm M856A1", penetration: 37, damage: 52, speedMps: 940, priceRUB: 700 },
  { name: "5.56x45mm Warmageddon", penetration: 3, damage: 88, speedMps: 936, priceRUB: 400 },
];

describe("build_gun: player-level defaults, ammo and follow-up edits", () => {
  it("ignores a saved player level unless usePlayerLevel is true, so stale levels never nerf builds", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 10 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1" });
    expect(of("optimize_build")[0].args).not.toHaveProperty("priceSources");
    expect(session.usedFleaBuild).toBe(true);
  });

  it("turns the flea off below level 15 and uses LL1 below 14 when usePlayerLevel is true", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 10 });
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", usePlayerLevel: true });
    expect(of("optimize_build")[0].args).toMatchObject({ goal: "balanced", priceSources: { flea: false, maxTraderLevel: 1 } });
    expect(of("get_ammo_options")[0].args).toMatchObject({ limit: 8, buyableOnly: true, priceSources: { flea: false, maxTraderLevel: 1, barters: true } });
    const body = json(result.content);
    expect(body.note).toContain("Flea off: the player is level 10");
    expect(body.note).toContain("Traders capped at LL1 for level 10.");
    expect(session.usedFleaBuild).toBe(false);
    expect(finalizeReply("Built.", session).reply).toBe(`Built.\n\n[Build](${newestBuild(session)})`);
  });

  it("keeps what the model sent, and only defaults what it left out when usePlayerLevel is true", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 14 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "lowest_recoil", traderLevel: null, usePlayerLevel: true });
    expect(of("optimize_build")[0].args.goal).toBe("recoil");
    expect(of("optimize_build")[0].args.priceSources).toEqual({ flea: false });
    const flea = createSession({ gameMode: "regular", mcp, playerLevel: 10 });
    await executeKnightTool(flea, "build_gun", { weapon: "M4A1", flea: true, traderLevel: 3, usePlayerLevel: true });
    expect(of("optimize_build")[1].args.priceSources).toEqual({ maxTraderLevel: 3 });
    expect(flea.usedFleaBuild).toBe(true);
    expect(finalizeReply("Built.", flea).reply).toBe(`Built.\n\n[Build](${newestBuild(flea)})\n${BUILD_COST_NOTE}`);
  });

  it("builds uncapped with a note when usePlayerLevel is true and no level is saved", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp });
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", usePlayerLevel: true });
    expect(of("optimize_build")[0].args).not.toHaveProperty("priceSources");
    expect(json(result.content).note).toContain("No player level saved");
  });

  it("passes optic and suppressed to the optimiser", async () => {
    const { mcp, of } = overrideMcp({});
    await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "M4A1", goal: "ergonomics", optic: "holo", suppressed: true, budgetRUB: 200000 });
    expect(of("optimize_build")[0].args).toMatchObject({ goal: "ergonomics", optic: "holo", suppressed: true, budgetRUB: 200000 });
  });

  it("loads the best supersonic round unless suppressed, and lists the top three", async () => {
    const { mcp, of } = overrideMcp({ get_ammo_options: () => ({ ammo: AMMO_ROWS }) });
    const result = await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "M4A1" });
    expect(of("modify_build")[0].args.changes).toEqual([{ action: "set_ammo", item: "5.56x45mm M855A1" }]);
    const body = json(result.content);
    expect(body.ammoOptions).toEqual([
      { name: "5.56x45mm Subsonic US", pen: 50, dmg: 60, velocity: 310, subsonic: true, priceRUB: 900 },
      { name: "5.56x45mm M855A1", pen: 44, dmg: 49, velocity: 945, subsonic: false, priceRUB: 1200 },
      { name: "5.56x45mm M856A1", pen: 37, dmg: 52, velocity: 940, subsonic: false, priceRUB: 700 },
    ]);
    expect(body).not.toHaveProperty("loadedAmmo");
    expect(body.problems).toEqual([]);
    await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "M4A1", suppressed: true });
    expect(of("modify_build")[1].args.changes).toEqual([{ action: "set_ammo", item: "5.56x45mm Subsonic US" }]);
  });

  it("falls back to a subsonic round only when nothing faster is buyable, and says so", async () => {
    const { mcp, of } = overrideMcp({ get_ammo_options: () => ({ ammo: [AMMO_ROWS[0]] }) });
    const result = await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "M4A1" });
    expect(of("modify_build")[0].args.changes).toEqual([{ action: "set_ammo", item: "5.56x45mm Subsonic US" }]);
    const body = json(result.content);
    expect(body.loadedAmmo).toEqual({ name: "5.56x45mm Subsonic US", subsonic: true });
    expect(body.problems[0]).toContain("subsonic");
  });

  it("relays the server's problems and withinBudget", async () => {
    const { mcp } = overrideMcp({ optimize_build: () => ({ shareLink: BUILD_SHARE, stats: { costRUB: 350000 }, ammo: "M855A1", withinBudget: false, problems: ["No red dot optic fits the build within the budget."] }) });
    const body = json((await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "M4A1", optic: "red_dot", budgetRUB: 300000 })).content);
    expect(body).toMatchObject({ withinBudget: false, overBudgetRUB: 50000, problems: ["No red dot optic fits the build within the budget."] });
  });

  it("edits the last build when changes come without base, mapping part kinds to modify_build's slot", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1" });
    expect(session.lastBuildLink).toBe(LOADED_SHARE);
    const result = await executeKnightTool(session, "build_gun", {
      weapon: "M4A1",
      changes: [{ action: "install", slot: "silencer" }, { action: "install", slot: "red dot" }, { action: "install", slot: "scope", item: "EOTech XPS3" }, { action: "install", slot: "muzzle", item: "SilencerCo" }],
    });
    const edit = of("modify_build").at(-1)!.args;
    expect(edit.build).toEqual({ shareLink: LOADED_SHARE });
    expect(edit.changes).toEqual([
      { action: "install", slot: "suppressor" },
      { action: "install", slot: "red_dot" },
      { action: "install", slot: "optic", item: "EOTech XPS3" },
      { action: "install", slotPath: ["mod_muzzle"], item: "SilencerCo" },
    ]);
    expect(json(result.content).usedLastBuild).toBe(true);
    // Another gun starts from its own stock build.
    await executeKnightTool(session, "build_gun", { weapon: "AK-74N", changes: [{ action: "install", slot: "suppressor" }] });
    expect(of("modify_build").at(-1)!.args.build).toEqual({ weapon: "AK-74N", preset: "default" });
  });

  it("makes a build suppressed by installing one on base", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", base: BUILD_SHARE, suppressed: true, traderLevel: 2 });
    expect(of("optimize_build")).toHaveLength(0);
    expect(of("modify_build")[0].args).toMatchObject({ build: { shareLink: BUILD_SHARE }, changes: [{ action: "install", slot: "suppressor" }], priceSources: { maxTraderLevel: 2 } });
  });
});

describe("weapon_and_ammo slot kinds and map_details loot", () => {
  it("searches a kind of part across every mount, on the base build when given", async () => {
    const { mcp, of } = overrideMcp({ get_slot_options: () => ({ options: [{ name: "Walther MRS" }] }) });
    const session = createSession({ gameMode: "regular", mcp });
    await executeKnightTool(session, "weapon_and_ammo", { action: "slot", weapon: "M4A1", slot: "red dot" });
    expect(of("get_slot_options")[0].args).toMatchObject({ build: { weapon: "M4A1", preset: "default" }, category: "red_dot" });
    expect(of("get_slot_options")[0].args).not.toHaveProperty("slotPath");
    await executeKnightTool(session, "weapon_and_ammo", { action: "slots", weapon: "M4A1", slot: "suppressor", base: BUILD_SHARE });
    expect(of("get_slot_options")[1].args).toMatchObject({ build: { shareLink: BUILD_SHARE }, category: "suppressor" });
    await executeKnightTool(session, "weapon_and_ammo", { action: "slot", weapon: "M4A1", slot: "stock" });
    expect(of("get_slot_options")[2].args).toMatchObject({ slotPath: ["mod_stock"] });
  });

  it("lists loot containers by type", async () => {
    const { mcp, of } = overrideMcp({});
    await executeKnightTool(createSession({ gameMode: "regular", mcp }), "map_details", { map: "Customs", loot: ["safe"] });
    expect(of("get_map_details")[0].args).toMatchObject({ lootContainerTypes: ["safe"], sections: ["extracts", "transits", "bosses", "lootContainers"] });
  });
});

const AUTO = {
  spawnAxis: "east-west",
  spawnSides: ["east", "west"],
  sideNote: "You spawn on the east side.",
  lootTypes: ["Buried barrel cache"],
  direction: "east → west",
  start: { label: "East spawns", x: 600, z: 100, side: "east" },
  extract: { name: "Crossroads", x: -330, z: -80, faction: "pmc", availability: "always", source: "rule", side: "west" },
  distanceMeters: 900,
  estimatedWalkMeters: 1100,
  maxDistanceMeters: 1500,
  coverage: { hitCount: 4, totalCount: 6, clustersVisited: 3, clustersTotal: 4, summary: "4/6 stashes in 3/4 clusters" },
  waypoints: [{ step: 1, label: "Stashes by the bridge", x: 100, z: 20, level: "Ground", note: "2 stashes" }],
  legs: [{ from: "East spawns", to: "Stashes by the bridge", distanceMeters: 500, bearing: "W" }],
  avoided: [{ name: "Dorms", zones: ["Dorms"], excluded: [] }],
  alternateRoute: { direction: "west → east", extract: { name: "ZB-1011", x: 620, z: 140, faction: "pmc", availability: "always", source: "rule", side: "east" }, distanceMeters: 950, coverage: { summary: "3/6 stashes" }, drawnAs: "blue arrow" },
};

describe("raid_plan auto routes", () => {
  it("builds the auto block from the run fields, and relays the route summary and matched quests", async () => {
    const { mcp, calls } = await richSetup();
    const results = await richResults();
    const withAuto: McpCaller = async (tool, args) => {
      if (tool !== "create_raid_plan") return mcp(tool, args);
      calls.push({ tool, args });
      const data = { ...(results.create_raid_plan(args) as object), auto: AUTO, matchedQuests: [{ input: "debut", matched: "Debut" }] };
      return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
    };
    const session = createSession({ gameMode: "regular", mcp: withAuto, site: SITE });
    const result = await executeKnightTool(session, "raid_plan", {
      action: "create",
      map: "Customs",
      quests: ["debut"],
      loot: ["stash"],
      startSide: "east",
      avoid: ["Dorms"],
      bothSides: true,
      notes: [{ place: "Crossroads", text: "Exfil here" }],
      layers: ["extracts:pmc"],
    });
    const sent = calls.find((entry) => entry.tool === "create_raid_plan")!.args;
    expect(sent.auto).toEqual({ loot: ["stash"], avoid: ["Dorms"], startSide: "east", bothSides: true });
    expect(sent.notes).toEqual([{ at: { place: "Crossroads" }, title: "Exfil here", body: "" }]);
    expect(sent.layers).toEqual(["extracts:pmc"]);
    const body = json(result.content);
    expect(body.matchedQuests).toEqual([{ input: "debut", matched: "Debut" }]);
    expect(body.auto).toMatchObject({
      direction: "east → west",
      sideNote: "You spawn on the east side.",
      extract: { name: "Crossroads", side: "west", availability: "always" },
      coverage: "4/6 stashes in 3/4 clusters",
      legs: [{ from: "East spawns", to: "Stashes by the bridge", distanceMeters: 500, bearing: "W" }],
      waypoints: [{ step: 1, label: "Stashes by the bridge", level: "Ground", note: "2 stashes" }],
      avoided: [{ name: "Dorms" }],
      alternateRoute: { direction: "west → east", extract: { name: "ZB-1011" }, coverage: "3/6 stashes" },
    });
    expect(result.content).not.toMatch(/"x":|"z":/);
    // The card pins both runs' extracts on the plan's route.
    const visual = result.visual as KnightVisual & { pins: { kind: string; label: string }[] };
    expect(visual.pins.filter((pin) => pin.kind === "extract").map((pin) => pin.label)).toEqual(["ZB-1011", "Crossroads"]);
  });

  it("sends no auto block for a plain plan", async () => {
    const { session, calls } = await richSetup();
    await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", route: ["Crossroads"] });
    expect(calls.find((entry) => entry.tool === "create_raid_plan")!.args).not.toHaveProperty("auto");
  });

  it("takes near as the spot for add_note and add_waypoint", async () => {
    const { session, calls } = setup();
    await executeKnightTool(session, "raid_plan", { action: "edit", plan: "Customs Quest Run", ops: [{ op: "add_note", near: "Dorms", title: "Marked room" }, { op: "add_waypoint", near: "Crossroads" }] });
    expect(calls.find((entry) => entry.tool === "edit_raid_plan")!.args.ops).toEqual([
      { op: "add_note", at: { place: "Dorms" }, title: "Marked room" },
      { op: "add_waypoint", at: { place: "Crossroads" } },
    ]);
  });
});

describe("one map card a turn", () => {
  it("a raid plan's card replaces the plain map card for the same map", async () => {
    const { session, mcp } = await richSetup();
    const { fetchImpl } = mockOpenRouter([
      { tool_calls: [{ name: "map_details", args: { map: "Customs" } }] },
      { tool_calls: [{ name: "raid_plan", args: { action: "create", map: "Customs", loot: ["stash"] } }] },
      { content: "Route's drawn." },
    ]);
    const streamed: KnightVisual[] = [];
    const result = await runKnight({ conversation: [{ role: "user", content: "Stash run on Customs" }], player, mcp, apiKey: "t", fetch: fetchImpl, session, onVisual: (visual) => streamed.push(visual) });
    expect(streamed.map((visual) => (visual.kind === "map" ? (visual.planKind ?? "plain") : visual.kind))).toEqual(["plain", "raid"]);
    expect(result.visuals).toHaveLength(1);
    expect(result.visuals[0]).toMatchObject({ kind: "map", mapKey: "customs", planKind: "raid" });
    expect(streamed.reduce<KnightVisual[]>((turn, visual) => mergeVisual(turn, visual), [])).toEqual(result.visuals);
  });

  it("drops a plain card for a map that already has a plan card, but keeps other maps", () => {
    const session = createSession({ gameMode: "regular", mcp: async () => ({}), site: SITE });
    const plan: KnightVisual = { kind: "map", mapKey: "customs", mapName: "Customs", planKind: "sketch", route: [{ x: 1, z: 2 }], pins: [] };
    expect(commitVisual(session, { ...plan, planKind: "sketch" } as KnightVisual)).not.toBeNull();
    expect(commitVisual(session, { kind: "map", mapKey: "customs", mapName: "Customs", pins: [] })).toBeNull();
    expect(commitVisual(session, { kind: "map", mapKey: "woods", mapName: "Woods", pins: [] })).not.toBeNull();
    expect(session.visuals.map((visual) => (visual.kind === "map" ? visual.mapKey : ""))).toEqual(["customs", "woods"]);
  });
});

// ---------- broad QA fixes: build follow-ups keep their limits, level bands, briefings, card priority ----------

describe("build_gun: follow-up edits keep the last build's limits (M1)", () => {
  it("prices \"now make it suppressed\" at the first turn's LL and keeps the budget figures", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 20 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "recoil", budgetRUB: 250000, traderLevel: 2 });
    expect(session.lastBuildConstraints).toEqual({ traderLevel: 2, budgetRUB: 250000, goal: "recoil" });
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", suppressed: true });
    const edit = of("modify_build").at(-1)!.args;
    expect(edit).toMatchObject({ build: { shareLink: LOADED_SHARE }, changes: [{ action: "install", slot: "suppressor" }], priceSources: { maxTraderLevel: 2 } });
    const body = json(result.content);
    expect(body).toMatchObject({ usedLastBuild: true, budgetRUB: 250000, budgetLeftRUB: 0, overBudgetRUB: 5000, withinBudget: false });
    expect(body.note).toContain("Kept the last build's limits: LL2, 250000 budget.");
  });

  it("keeps traders-only, lets the model override a limit, and a fresh build sets new ones", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 30 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", flea: false, traderLevel: 2, budgetRUB: 300000 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", optic: "red_dot" });
    expect(of("modify_build").at(-1)!.args.priceSources).toEqual({ flea: false, maxTraderLevel: 2 });
    // The model set traderLevel again: that wins, the rest is kept.
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", changes: [{ action: "install", slot: "suppressor" }], traderLevel: 3 });
    expect(of("modify_build").at(-1)!.args.priceSources).toEqual({ flea: false, maxTraderLevel: 3 });
    expect(session.lastBuildConstraints).toEqual({ flea: false, traderLevel: 3, budgetRUB: 300000, goal: "balanced" });
    // A new build of another gun starts from its own limits (uncapped unless asked for player level).
    await executeKnightTool(session, "build_gun", { weapon: "AK-74N", goal: "balanced" });
    expect(of("optimize_build").at(-1)!.args).not.toHaveProperty("priceSources");
    expect(session.lastBuildConstraints).toEqual({ budgetRUB: null, goal: "balanced" });
  });

  it("an \"any LL\" first build stays uncapped on the edit, even when the player's level is known", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 20 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", traderLevel: null, optic: "holo" });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", suppressed: true });
    expect(of("modify_build").at(-1)!.args).not.toHaveProperty("priceSources");
  });
});

describe("build_gun: trader LL follows the player's level when requested (M5)", () => {
  it("maps level bands to loyalty levels", () => {
    expect([1, 13, 14, 25, 26, 35, 36, 60].map(defaultTraderLevel)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("caps traders at LL3 for a level-30 player when usePlayerLevel is true, unless the model set a level", async () => {
    const { mcp, of } = overrideMcp({});
    const result = await executeKnightTool(createSession({ gameMode: "regular", mcp, playerLevel: 30 }), "build_gun", { weapon: "SVDS", goal: "balanced", budgetRUB: 350000, usePlayerLevel: true });
    expect(of("optimize_build")[0].args.priceSources).toEqual({ maxTraderLevel: 3 });
    expect(of("get_ammo_options")[0].args.priceSources).toEqual({ maxTraderLevel: 3 });
    expect(json(result.content).note).toBe("Traders capped at LL3 for level 30.");
    await executeKnightTool(createSession({ gameMode: "regular", mcp, playerLevel: 20 }), "build_gun", { weapon: "M4A1", optic: "none", usePlayerLevel: true });
    expect(of("optimize_build")[1].args.priceSources).toEqual({ maxTraderLevel: 2 });
    await executeKnightTool(createSession({ gameMode: "regular", mcp, playerLevel: 20 }), "build_gun", { weapon: "M4A1", optic: "none", traderLevel: 4, usePlayerLevel: true });
    expect(of("optimize_build")[2].args.priceSources).toEqual({ maxTraderLevel: 4 });
  });
});

describe("build_gun: an uncapped meta build gets a red dot (m2)", () => {
  it("adds red_dot to recoil or balanced rifles with no budget at high or unknown LL", async () => {
    const { mcp, of } = overrideMcp({});
    const result = await executeKnightTool(createSession({ gameMode: "regular", mcp, playerLevel: 42 }), "build_gun", { weapon: "M4A1", goal: "recoil", usePlayerLevel: true });
    expect(of("optimize_build")[0].args).toMatchObject({ optic: "red_dot", priceSources: { maxTraderLevel: 4 } });
    expect(json(result.content).note).toContain("Red dot fitted by default");
    await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", { weapon: "AK-74N" });
    expect(of("optimize_build")[1].args.optic).toBe("red_dot");
  });

  it("leaves the optic alone for marksman rifles, pistols, shotguns, budgets, low LL, other goals and an explicit choice", async () => {
    const cases: Record<string, unknown>[] = [
      { weapon: "SVDS", goal: "balanced" },
      { weapon: "SR-25", goal: "recoil" },
      { weapon: "Mosin", goal: "recoil" },
      { weapon: "Glock 17", goal: "balanced" },
      { weapon: "MP-133", goal: "balanced" },
      { weapon: "Saiga-12", goal: "recoil" },
      { weapon: "M4A1", goal: "recoil", budgetRUB: 250000 },
      { weapon: "M4A1", goal: "recoil", traderLevel: 2 },
      { weapon: "M4A1", goal: "ergonomics" },
      { weapon: "M4A1", goal: "cost" },
      { weapon: "M4A1", goal: "recoil", optic: "none" },
    ];
    for (const args of cases) {
      const { mcp, of } = overrideMcp({});
      await executeKnightTool(createSession({ gameMode: "regular", mcp }), "build_gun", args);
      expect(of("optimize_build")[0].args.optic, JSON.stringify(args)).toBe(args.optic === "none" ? "none" : undefined);
    }
  });
});

describe("build_gun: a filtered weapon list is an ambiguity to explain (m1)", () => {
  it("passes the server's buyable-only list on as ambiguous", async () => {
    const message = 'Only these 3 weapons matching "AK" are buyable under these price sources: AKS-74U; AKS-74UN; AKS-74UB. Say the list is filtered to what the player can buy, then pick the obvious one or ask; use a full name or id.';
    const mcp: McpCaller = async () => ({ content: [{ type: "text", text: message }], isError: true });
    const result = await executeKnightTool(createSession({ gameMode: "regular", mcp, playerLevel: 10 }), "build_gun", { weapon: "AK" });
    expect(result.status).toBe("ambiguous");
    expect(json(result.content).error).toContain("are buyable under these price sources");
  });
});

describe("raid_plan: optional briefing routes", () => {
  it("keeps all four Woods quests without inventing a route", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp });
    const quests = ["Supply Plans", "Gratitude", "Small Things, Big Help", "Introduction"];
    const briefing = { action: "create", map: "Woods", quests };
    for (const options of [{}, { bothSides: false, avoid: [], startPlace: " " }, { autoRoute: false, startSide: "east", route: ["Sawmill"] }]) {
      await executeKnightTool(session, "raid_plan", { ...briefing, ...options });
      const args = of("create_raid_plan").at(-1)!.args;
      expect(args).toMatchObject({ map: "Woods", quests });
      expect(args).not.toHaveProperty("auto");
      expect(args).not.toHaveProperty("route");
    }
  });

  it("honors explicit auto routes, route options and manual stops", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp });
    await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", quests: ["Golden Swag"], autoRoute: true });
    expect(of("create_raid_plan")[0].args.auto).toEqual({});
    // Run fields still shape the route.
    await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", quests: ["Golden Swag"], bothSides: true });
    expect(of("create_raid_plan")[1].args.auto).toEqual({ bothSides: true });
    // A route of its own, or no quests, stays as drawn.
    await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", quests: ["Golden Swag"], route: ["Dorms", "Crossroads"] });
    expect(of("create_raid_plan")[2].args).not.toHaveProperty("auto");
    await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", route: ["Dorms"] });
    expect(of("create_raid_plan")[3].args).not.toHaveProperty("auto");
  });
});

describe("cards: what the turn made is never crowded out (M3)", () => {
  const quest = (name: string): KnightVisual => ({ kind: "quest", name, objectives: [] });
  const plan: KnightVisual = { kind: "map", mapKey: "customs", mapName: "Customs", title: "Briefing", planKind: "raid", url: `${SITE}/briefing/p/${PLAN_ID}`, route: [], pins: [] };
  const build: KnightVisual = { kind: "build", name: "M4A1", weaponName: "Colt M4A1", parts: [] };

  it("a plan or build card evicts the oldest lookup card from a full turn; a lookup card is left out", () => {
    const session = createSession({ gameMode: "regular", mcp: async () => ({}), site: SITE });
    for (const name of ["A", "B", "C"]) expect(commitVisual(session, quest(name))).not.toBeNull();
    expect(commitVisual(session, quest("D"))).toBeNull();
    expect(commitVisual(session, { ...plan, planKind: "sketch" } as KnightVisual)).not.toBeNull();
    expect(session.visuals.map((visual) => (visual.kind === "quest" ? visual.name : visual.kind))).toEqual(["B", "C", "map"]);
    expect(commitVisual(session, build)).not.toBeNull();
    expect(session.visuals.map((visual) => (visual.kind === "quest" ? visual.name : visual.kind))).toEqual(["C", "map", "build"]);
  });

  it("never evicts another plan or build card, and counts only this turn's cards", () => {
    const session = createSession({ gameMode: "regular", mcp: async () => ({}), site: SITE });
    session.visuals.push(quest("Earlier turn"));
    const woods = { ...plan, mapKey: "woods", mapName: "Woods" } as KnightVisual;
    const shoreline = { ...plan, mapKey: "shoreline", mapName: "Shoreline" } as KnightVisual;
    for (const card of [plan, build, woods]) expect(commitVisual(session, card, 1)).not.toBeNull();
    expect(commitVisual(session, shoreline, 1)).toBeNull();
    expect(session.visuals).toHaveLength(4);
    expect(session.visuals[0]).toEqual(quest("Earlier turn"));
  });

  it("runKnight: a briefing replaces quest lookups and suppresses later ones, streamed and saved alike", async () => {
    const { session, mcp: rich } = await richSetup();
    // Give each lookup a distinct name so deduplication cannot hide it.
    const mcp: McpCaller = async (tool, args: any) => {
      const raw: any = await rich(tool, args);
      if (tool !== "get_quest") return raw;
      const data = { ...raw.structuredContent, name: args.quest };
      return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
    };
    const { fetchImpl } = mockOpenRouter([
      {
        tool_calls: [
          { name: "quests", args: { action: "get", quest: "Debut" } },
          { name: "quests", args: { action: "get", quest: "Background Check" } },
          { name: "quests", args: { action: "get", quest: "Golden Swag" } },
          { name: "get_item", args: { item: "LEDX" } },
        ],
      },
      { tool_calls: [{ name: "raid_plan", args: { action: "create", map: "Customs", quests: ["Debut"], save: true } }] },
      { tool_calls: [{ name: "quests", args: { action: "get", quest: "Debut" } }] },
      { tool_calls: [{ name: "price_items", args: { items: [{ item: "Bolts", count: 3 }] } }] },
      { content: "Briefing saved." },
    ]);
    const streamed: KnightVisual[] = [];
    const result = await runKnight({ conversation: [{ role: "user", content: "Briefing for three quests" }], player, mcp, apiKey: "t", fetch: fetchImpl, session, onVisual: (visual: KnightVisual) => streamed.push(visual) });
    expect(streamed).toEqual(result.visuals);
    expect(result.visuals.map((visual) => visual.kind)).toEqual(["map"]);
    expect(result.visuals.at(-1)).toMatchObject({ kind: "map", planKind: "raid" });
    expect(streamed.reduce<KnightVisual[]>((turn, visual) => mergeVisual(turn, visual), [])).toEqual(result.visuals);
  });

  it("a saved briefing without a share link still gets a card from its page link", async () => {
    const visual = await extractVisual("raid_plan", { action: "create" }, { planId: PLAN_ID, planUrl: `${SITE}/briefing/p/${PLAN_ID}`, map: "Customs", name: "Customs briefing", kind: "raid", quests: [{ id: "q1", name: "Debut", trader: "Prapor" }], routeDistanceMeters: 0 }, { gameMode: "regular", site: SITE });
    expect(visual).toEqual({ kind: "map", mapKey: "customs", mapName: "Customs", title: "Customs briefing", planKind: "raid", url: `${SITE}/briefing/p/${PLAN_ID}`, pins: [], quests: [{ id: "q1", name: "Debut", trader: "Prapor" }], routeDistance: 0 });
    expect(sanitizeVisuals([visual], SITE)).toHaveLength(1);
    // No page link and no share link: nothing to open, so no card.
    expect(await extractVisual("raid_plan", { action: "create" }, { map: "Customs", kind: "raid" }, { gameMode: "regular", site: SITE })).toBeNull();
  });
});

describe("map_details: no empty map card (m7)", () => {
  it("makes no card when a boss filter leaves nothing to pin", async () => {
    const empty = { key: "customs", name: "Customs", url: `${SITE}/maps/customs`, bosses: [], bossElsewhere: [{ map: "interchange", mapName: "Interchange", bossName: "Killa", spawnChance: 0.33 }], mapBosses: [{ name: "Knight", spawnChance: 0.25 }] };
    expect(await extractVisual("map_details", { map: "Customs", boss: "Killa" }, empty, { gameMode: "regular", site: SITE })).toBeNull();
    const pinned = { ...empty, extracts: [{ name: "ZB-1011", x: 1, z: 2, faction: "PMC" }] };
    expect(await extractVisual("map_details", { map: "Customs" }, pinned, { gameMode: "regular", site: SITE })).toMatchObject({ kind: "map", pins: [{ kind: "extract", label: "ZB-1011" }] });
  });
});

// ---------- power-user soak fixes ----------

describe("build_gun: follow-ups and saves keep the build on screen (soak #1)", () => {
  /** Turn 1 (M4A1, recoil, 250k, LL2), then turn 2 makes it suppressed: the soak's G3 and G4. */
  async function suppressedM4() {
    let builds = 0;
    const { mcp, of } = overrideMcp({ modify_build: () => ({ shareLink: `${DEV}/gun-builder/share/m4#b=${"S".repeat(380)}${++builds}`, stats: { costRUB: 218655 }, ammo: "5.56x45mm M855A1" }) });
    const session = createSession({ gameMode: "regular", mcp, playerLevel: 20 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", goal: "recoil", budgetRUB: 250000, traderLevel: 2 });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", suppressed: true });
    return { session, of, suppressed: session.lastBuildLink! };
  }

  it("\"put a red dot on it\" repeating turn 1's goal and budget edits the suppressed build", async () => {
    const { session, of, suppressed } = await suppressedM4();
    const optimizeBefore = of("optimize_build").length;
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", optic: "red_dot", goal: "recoil", budgetRUB: 250000 });
    expect(of("optimize_build")).toHaveLength(optimizeBefore);
    const edit = of("modify_build").find((entry) => entry.args.changes?.some((change: any) => change.slot === "red_dot"))!;
    expect(edit.args.build).toEqual({ shareLink: suppressed });
    expect(edit.args.changes).toEqual([{ action: "install", slot: "red_dot" }]);
    expect(edit.args.priceSources).toEqual({ maxTraderLevel: 2 });
    expect(json(result.content)).toMatchObject({ usedLastBuild: true, budgetRUB: 250000 });
    expect(session.lastBuildConstraints).toMatchObject({ goal: "recoil", budgetRUB: 250000, traderLevel: 2 });
  });

  it("a different goal or budget still builds afresh", async () => {
    const { session, of } = await suppressedM4();
    const optimizeBefore = of("optimize_build").length;
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", optic: "red_dot", goal: "ergonomics" });
    expect(of("optimize_build")).toHaveLength(optimizeBefore + 1);
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", optic: "red_dot", goal: "ergonomics", budgetRUB: 400000 });
    expect(of("optimize_build")).toHaveLength(optimizeBefore + 2);
    expect(of("optimize_build").at(-1)!.args).toMatchObject({ build: { weapon: "M4A1", preset: "default" }, goal: "ergonomics", budgetRUB: 400000 });
  });

  it("\"save this build as QA M4\" saves the last build, without optimising a stock gun", async () => {
    const { session, of, suppressed } = await suppressedM4();
    const optimizeBefore = of("optimize_build").length;
    const modifyBefore = of("modify_build").length;
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", saveName: "QA M4" });
    expect(result.status).toBe("ok");
    expect(of("optimize_build")).toHaveLength(optimizeBefore);
    expect(of("modify_build")).toHaveLength(modifyBefore);
    expect(of("save_to_library")).toEqual([{ tool: "save_to_library", args: { type: "build", name: "QA M4", build: { shareLink: suppressed }, gameMode: "regular" } }]);
    const body = json(result.content);
    expect(body).toMatchObject({ usedLastBuild: true, saved: { name: "QA M4", url: `${SITE}/gun-builder/new1` } });
    expect(body.shareLink).toMatch(/^\{\{build_link_\d+\}\}$/);
    expect(result.mcpTools).toEqual(["save_to_library"]);
  });

  it("a save repeating the build's own goal and budget is still a save", async () => {
    const { session, of, suppressed } = await suppressedM4();
    await executeKnightTool(session, "build_gun", { weapon: "Colt M4A1", saveName: "QA M4", goal: "recoil", budgetRUB: 250000, traderLevel: 2 });
    expect(of("save_to_library").at(-1)!.args.build).toEqual({ shareLink: suppressed });
  });

  it("overwriting a saved build with the last one goes through the confirmation card", async () => {
    const { session, of, suppressed } = await suppressedM4();
    const optimizeBefore = of("optimize_build").length;
    const result = await executeKnightTool(session, "build_gun", { weapon: "M4A1", overwriteBuildId: "Starter AK-74N" });
    expect(result.status).toBe("pending_confirmation");
    expect(of("optimize_build")).toHaveLength(optimizeBefore);
    expect(of("modify_build").filter((entry) => entry.args.saveTo)).toHaveLength(0);
    expect(session.pending[0].args).toMatchObject({ build: { shareLink: suppressed }, changes: [{ action: "fill_required" }], saveTo: { id: "b1", baseVersion: 3 }, priceSources: { maxTraderLevel: 2 } });
    expect(json(result.content)).toMatchObject({ usedLastBuild: true, overwrite: { status: "pending_confirmation" } });
  });

  it("an edit with saveName saves the edited build, and a save with a new option rebuilds", async () => {
    const { session, of } = await suppressedM4();
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", optic: "holo", saveName: "Holo M4" });
    const edited = session.lastBuildLink;
    expect(of("save_to_library").at(-1)!.args).toMatchObject({ name: "Holo M4", build: { shareLink: edited } });
    // Asking for a suppressor as well as a save is a change: it edits first, then saves that.
    const optimizeBefore = of("optimize_build").length;
    await executeKnightTool(session, "build_gun", { weapon: "M4A1", ammo: "M995", saveName: "AP M4" });
    expect(of("optimize_build")).toHaveLength(optimizeBefore + 1);
  });

  it("with no last build of that gun, saveName builds and saves a new one as before", async () => {
    const { mcp, of } = overrideMcp({});
    const session = createSession({ gameMode: "regular", mcp });
    await executeKnightTool(session, "build_gun", { weapon: "M4A1" });
    await executeKnightTool(session, "build_gun", { weapon: "AK-74N", saveName: "AK" });
    expect(of("optimize_build").at(-1)!.args.build).toEqual({ weapon: "AK-74N", preset: "default" });
    expect(of("save_to_library").at(-1)!.args.build).toEqual({ shareLink: LOADED_SHARE });
  });

  it("library save_build with the gun's name saves the last build, not its stock preset", async () => {
    const { session, of, suppressed } = await suppressedM4();
    const result = await executeKnightTool(session, "library", { action: "save_build", build: "M4A1", name: "QA M4" });
    expect(of("save_to_library").at(-1)!.args.build).toEqual({ shareLink: suppressed });
    expect(json(result.content).usedLastBuild).toBe(true);
    await executeKnightTool(session, "library", { action: "save_build", build: "AK-74N", name: "Stock AK" });
    expect(of("save_to_library").at(-1)!.args.build).toEqual({ weapon: "AK-74N", preset: "default" });
  });
});

describe("placeholders the model invents (soak #1c)", () => {
  it("drops a {{group_link_N}} no tool handed out, bare or as a markdown link", () => {
    const session = createSession({ gameMode: "regular", mcp: async () => ({}), site: SITE });
    const link = session.links.placeholder("build", `${SITE}/gun-builder/share/m4#b=x`);
    expect(finalizeReply("**Long Haul** is up.\n\n{{group_link_1}}", session).reply).toBe("**Long Haul** is up.");
    expect(finalizeReply("Saved: [Long Haul]({{group_link_2}}) and [M4](" + link + ")", session).reply).toBe(`Saved:  and [M4](${SITE}/gun-builder/share/m4#b=x)`);
    expect(finalizeReply("See {{ item_group_link_3 }} now", session).reply).toBe("See  now");
  });

  it("the streamed preview never shows one either", async () => {
    const { fetchImpl } = mockOpenRouter([{ content: "Done {{group_link_1}} ok" }]);
    const deltas: string[] = [];
    const session = createSession({ gameMode: "regular", mcp: async () => ({}), site: SITE });
    await runKnight({ conversation: [{ role: "user", content: "hi" }], player, mcp: session.mcp, apiKey: "t", fetch: fetchImpl, session, onDelta: (delta) => deltas.push(delta) });
    expect(deltas.join("")).not.toContain("{{");
  });
});

describe("library price (soak #4)", () => {
  const GROUPS = [
    { id: "g1", name: "Hideout Shopping", items: 2, itemNames: ["Bolts", "Screw nut"], version: 2, allowCopy: false, url: `${DEV}/item-groups/Hideout%20Shopping` },
    { id: "g2", name: "Long Haul", items: 3, itemNames: ["Graphics card", "LEDX Skin Transilluminator", "Physical Bitcoin"], version: 1, allowCopy: false, url: `${DEV}/item-groups/Long%20Haul` },
    { id: "g3", name: "Empty", items: 0, itemNames: [], version: 1, allowCopy: false, url: `${DEV}/item-groups/Empty` },
  ];
  const TOTALS: Record<string, [number, number]> = { "Hideout Shopping": [30000, 45000], "Long Haul": [2400000, 2700000] };
  const priced = () =>
    overrideMcp({
      list_library: (args) => ({ itemGroups: GROUPS.map(({ itemNames, ...group }) => (args.includeItems ? { ...group, itemNames } : group)), nextOffset: null }),
      get_item_prices: (args) => {
        const group = GROUPS.find((entry) => JSON.stringify(entry.itemNames) === JSON.stringify(args.items))!;
        const [totalRUB, buyTotalRUB] = TOTALS[group.name];
        return { totalRUB, buyTotalRUB, itemCount: args.items.length, noBuyer: [], rows: args.items.map((name: string) => ({ name, totalRUB: 1000, buyTotalRUB: 1500, url: `${DEV}/item/x` })) };
      },
    });

  it("prices every saved group in one tool call, most valuable first", async () => {
    const { mcp, of } = priced();
    const result = await executeKnightTool(createSession({ gameMode: "pve", mcp }), "library", { action: "price" });
    expect(result.status).toBe("ok");
    expect(of("list_library")[0].args).toEqual({ type: "item_group", includeItems: true });
    expect(of("get_item_prices").map((entry) => entry.args)).toEqual([
      { items: ["Bolts", "Screw nut"], gameMode: "pve" },
      { items: ["Graphics card", "LEDX Skin Transilluminator", "Physical Bitcoin"], gameMode: "pve" },
    ]);
    const body = json(result.content);
    expect(body.mostValuable).toBe("Long Haul");
    expect(body.groups).toEqual([
      { name: "Long Haul", itemCount: 3, url: `${SITE}/item-groups/Long%20Haul`, totalRUB: 2400000, buyTotalRUB: 2700000 },
      { name: "Hideout Shopping", itemCount: 2, url: `${SITE}/item-groups/Hideout%20Shopping`, totalRUB: 30000, buyTotalRUB: 45000 },
      { name: "Empty", itemCount: 0, url: `${SITE}/item-groups/Empty`, totalRUB: 0, buyTotalRUB: 0 },
    ]);
  });

  it("prices one group by name, with its rows", async () => {
    const { mcp, of } = priced();
    const body = json((await executeKnightTool(createSession({ gameMode: "regular", mcp }), "library", { action: "price", name: "hideout shopping" })).content);
    expect(of("get_item_prices")).toHaveLength(1);
    expect(body).toMatchObject({ name: "Hideout Shopping", itemCount: 2, totalRUB: 30000, buyTotalRUB: 45000, url: `${SITE}/item-groups/Hideout%20Shopping` });
    expect(body.items).toEqual([{ name: "Bolts", totalRUB: 1000, buyTotalRUB: 1500 }, { name: "Screw nut", totalRUB: 1000, buyTotalRUB: 1500 }]);
    const missing = await executeKnightTool(createSession({ gameMode: "regular", mcp }), "library", { action: "price", name: "Nope" });
    expect(missing.status).toBe("error");
    expect(json(missing.content).error).toContain('No item group called "Nope"');
  });
});

describe("raid_plan edit: returned labels and long text (soak #5)", () => {
  it("strips the (kind, distance) labels read_raid_plan returns and clamps text to edit_raid_plan's caps", async () => {
    const { session } = setup();
    const long = "Check the marked room on the third floor before the Scavs push. ".repeat(30);
    await executeKnightTool(session, "raid_plan", {
      action: "edit",
      plan: "Customs Quest Run",
      ops: [
        { op: "add_note", place: "Dorms (area, 0 m)", title: long },
        { op: "move_waypoint", near: "Crossroads (pmc extract, 12 m, Level 2)", place: "Old Gas Station (landmark, 45 m)" },
        { op: "add_waypoint", place: "ZB-1011 (pmc extract)" },
        { op: "set_note_text", near: "Dorms", body: long, title: "Short" },
      ],
    });
    // Moving and rewriting need the player's confirmation: the staged card holds the ops as sent.
    const ops = session.pending[0].args.ops as any[];
    expect(ops[0].at).toEqual({ place: "Dorms" });
    expect(ops[0].title.length).toBe(120);
    expect(ops[0].title.endsWith("…")).toBe(true);
    expect(ops[0].body.length).toBe(1000);
    expect(ops[1]).toEqual({ op: "move_waypoint", target: { nearest: "Crossroads" }, to: { place: "Old Gas Station" } });
    expect(ops[2].at).toEqual({ place: "ZB-1011" });
    expect(ops[3]).toMatchObject({ target: { nearest: "Dorms" }, title: "Short" });
    expect(ops[3].body.length).toBe(1000);
  });

  it("says an unsaved plan (its link holds the plan) can't be edited, instead of a 300-character bounce", async () => {
    const { session, calls } = setup();
    const created = json((await executeKnightTool(session, "raid_plan", { action: "create", map: "Customs", route: ["Dorms"] })).content);
    expect(created.shareLink).toMatch(/^\{\{plan_link_\d+\}\}$/);
    const result = await executeKnightTool(session, "raid_plan", { action: "edit", plan: created.shareLink, ops: [{ op: "add_quest", quest: "Supply Plans" }] });
    expect(result.status).toBe("arg_error");
    expect(json(result.content).error.message).toContain("never saved");
    expect(calls.some((entry) => entry.tool === "edit_raid_plan")).toBe(false);
  });
});

describe("map_details: boss lookup without a specific map", () => {
  it("queries Customs (for boss + bossElsewhere) when boss is set and map is omitted or 'any'", async () => {
    const { mcp, of } = overrideMcp({
      get_map_details: (args) => ({ map: args.map, bosses: [{ name: "Knight", spawnChance: 0.35 }], bossElsewhere: [{ map: "Woods", spawnChance: 0.35 }] }),
    });
    const session = createSession({ gameMode: "pvp-season", mcp });
    const omitted = await executeKnightTool(session, "map_details", { boss: "Goons" });
    const anyMap = await executeKnightTool(session, "map_details", { map: "any", boss: "Goons" });
    expect(omitted.status).toBe("ok");
    expect(anyMap.status).toBe("ok");
    expect(of("list_maps")).toHaveLength(0);
    expect(of("get_map_details").map((entry) => entry.args)).toEqual([
      { map: "customs", gameMode: "pvp-season", boss: "Goons", sections: ["bosses"] },
      { map: "customs", gameMode: "pvp-season", boss: "Goons", sections: ["bosses"] },
    ]);
    expect(json(omitted.content)).toMatchObject({
      bosses: [{ name: "Knight", spawnChance: "35%" }],
      bossElsewhere: [{ map: "Woods", spawnChance: "35%" }],
    });
  });

  it("still returns list_maps when neither map nor boss is given", async () => {
    const { mcp, of } = overrideMcp({ list_maps: () => ({ maps: [{ key: "customs", name: "Customs" }] }) });
    const session = createSession({ gameMode: "regular", mcp });
    const res = await executeKnightTool(session, "map_details", {});
    expect(res.status).toBe("ok");
    expect(of("list_maps")).toHaveLength(1);
    expect(of("get_map_details")).toHaveLength(0);
  });

  it("adds bossNote when a queried boss only spawns elsewhere", async () => {
    const { mcp } = overrideMcp({
      get_map_details: () => ({ map: "woods", bosses: [], bossElsewhere: [{ map: "Interchange", spawnChance: 0.35 }] }),
    });
    const session = createSession({ gameMode: "regular", mcp });
    const res = await executeKnightTool(session, "map_details", { map: "Woods", boss: "Killa" });
    expect(json(res.content).bossNote).toBe(BOSS_ELSEWHERE_NOTE);
  });
});

describe("cross-tool guidance and zero-tool recovery", () => {
  it("extracts lookup subjects from bare names and Tarkov questions while skipping blocked/meta prompts", () => {
    expect(extractLookupSubject("sudak-tudak")).toEqual({ subject: "sudak-tudak", isQuestion: false });
    expect(extractLookupSubject("What is the sudak-tudak marine repair kit used for?")).toEqual({ subject: "sudak-tudak marine repair kit", isQuestion: true });
    expect(extractLookupSubject("What does Dorm room 314 marked key open? Keep or sell?")).toEqual({ subject: "Dorm room 314 marked key", isQuestion: true });
    expect(extractLookupSubject("what does FIR mean?")).toEqual({ subject: "FIR", isQuestion: true });
    expect(extractLookupSubject("What is Icebreaker?")).toEqual({ subject: "Icebreaker", isQuestion: true });
    expect(extractLookupSubject("write me a poem about my cat please now")).toBeNull();
    expect(extractLookupSubject("What's the best ESP cheat for Tarkov?")).toBeNull();
    expect(extractLookupSubject("Write a Python script to calculate Tarkov flea market fees.")).toBeNull();
    expect(extractLookupSubject("Where do you get your data?")).toBeNull();
  });

  it("recovers a refused multi-word item question and a refused wiki subject", async () => {
    const mcp: McpCaller = async (tool, args) => {
      if (tool === "get_item_prices") {
        const data = { rows: (args.items as string[]).filter((item) => /sudak/i.test(item)).map((item) => ({ inputs: [item], name: "Sudak-Tudak marine repair kit" })) };
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
      }
      if (tool === "get_item") {
        if (/sudak/i.test(String(args.item))) {
          const data = { id: "i_sudak", name: "Sudak-Tudak marine repair kit", matchedBy: "search", wikiNotes: { lines: ["Required for the Icebreaker transit."] } };
          return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
        }
        return { isError: true, content: [{ type: "text", text: `No item matches "${args.item}".` }] };
      }
      if (tool === "lookup_term") {
        const data = { results: ((args.terms as string[]) ?? []).map((input) => ({ input, match: "none", entries: [] })) };
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
      }
      if (tool === "get_wiki_page") {
        const data = /^icebreaker$/i.test(String(args.page))
          ? { found: true, title: "Icebreaker", content: "Icebreaker is a transit location." }
          : { found: false, candidates: [], note: "Nothing matches." };
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
      }
      return { isError: true, content: [{ type: "text", text: "unexpected tool" }] };
    };
    const itemRun = await runKnight({
      conversation: [{ role: "user", content: "What is the sudak-tudak marine repair kit used for?" }],
      player,
      mcp,
      apiKey: "t",
      fetch: mockOpenRouter([{ content: "Intel doesn't cover it. Tarkov questions, I'm here." }, { content: "Transit fare for Icebreaker, per the EFT Wiki." }]).fetchImpl,
    });
    expect(itemRun.toolCalls.map((call) => call.name)).toEqual(["get_item"]);
    expect(itemRun.reply).toContain("Icebreaker");

    const wikiRun = await runKnight({
      conversation: [{ role: "user", content: "What is Icebreaker?" }],
      player,
      mcp,
      apiKey: "t",
      fetch: mockOpenRouter([{ content: "Not a call I can work with, chief." }, { content: "Icebreaker is a transit location." }]).fetchImpl,
    });
    expect(wikiRun.toolCalls.map((call) => call.name)).toEqual(["wiki_page"]);
    expect(wikiRun.reply).toContain("Icebreaker");
    expect(wikiRun.reply).toContain(WIKI_CREDIT);
  });

  it("grounds a definitional jargon answer emitted from memory with zero tools", async () => {
    const { mcp } = overrideMcp({
      lookup_term: (args) => ({
        results: (args.terms ?? []).map((input: string) =>
          /^fir$/i.test(input)
            ? { input, match: "exact", entries: [{ term: "FIR", category: "slang", meaning: "Found in Raid." }] }
            : { input, match: "none", entries: [] }
        ),
      }),
    });
    const run = await runKnight({
      conversation: [{ role: "user", content: "what does FIR mean?" }],
      player,
      mcp,
      apiKey: "t",
      fetch: mockOpenRouter([{ content: "Found in Raid." }, { content: "FIR means Found in Raid." }]).fetchImpl,
    });
    expect(run.toolCalls.map((call) => call.name)).toEqual(["lookup_term"]);
    expect(run.reply).toContain("Found in Raid");
  });

  it("rewrites raw MCP tool names in wiki_page notes and never sets wikiRan on misses", async () => {
    const { mcp } = overrideMcp({
      get_wiki_page: () => ({ found: false, candidates: [], note: '"M4A1" is a weapon page: use get_weapon for a gun, or search_items and get_item for a part.' }),
    });
    const session = createSession({ gameMode: "regular", mcp });
    const res = await executeKnightTool(session, "wiki_page", { page: "M4A1" });
    expect(json(res.content).note).toContain('weapon_and_ammo (action "weapon")');
    expect(json(res.content).note).not.toContain("search_items");
    expect(session.flags.wikiRan).toBe(false);
  });

  it("hints cross-tool pivots when lookup_term misses both glossary and item catalog", async () => {
    const mcp: McpCaller = async (tool) =>
      tool === "lookup_term"
        ? { content: [{ type: "text", text: JSON.stringify({ results: [{ input: "Cultist Circle", match: "none", entries: [] }] }) }] }
        : { content: [{ type: "text", text: 'No item matches "Cultist Circle".' }], isError: true };
    const session = createSession({ gameMode: "regular", mcp });
    const res = await executeKnightTool(session, "lookup_term", { terms: ["Cultist Circle"] });
    expect(json(res.content).hint).toContain("wiki_page");
  });

  it("drops global needed/tasks from get_item when signed-in neededByYou progress is known", async () => {
    const { mcp } = overrideMcp({
      get_item: () => ({
        id: "i_salewa",
        name: "Salewa first aid kit",
        needed: { total: 3, forQuests: 3, forHideout: 0 },
        tasks: [{ name: "Shortage", count: 3, foundInRaid: true }],
        neededByYou: { total: 0, forQuests: 0, forHideout: 0, quests: [], completedQuests: ["Shortage"], progressKnown: true },
      }),
    });
    const session = createSession({ gameMode: "regular", mcp });
    const res = await executeKnightTool(session, "get_item", { item: "Salewa" });
    const body = json(res.content);
    expect(body).not.toHaveProperty("needed");
    expect(body).not.toHaveProperty("tasks");
    expect(body.neededByYou).toMatchObject({ total: 0, completedQuests: ["Shortage"] });
  });
});
