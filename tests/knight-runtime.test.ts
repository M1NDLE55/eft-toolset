// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  BUILD_COST_NOTE,
  createSession,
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
  type KnightSession,
  type McpCaller,
} from "@/app/lib/knight";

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

  it("sends a call again when the server is busy, and gives up after two retries", async () => {
    let attempts = 0;
    const busy = { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: -32000, message: "The service is busy. Try again shortly." } }) }] };
    const flaky: McpCaller = async () => (++attempts < 3 ? busy : { content: [{ type: "text", text: '{"name":"Setup"}' }], structuredContent: { name: "Setup" } });
    const ok = await executeKnightTool(createSession({ gameMode: "regular", mcp: flaky }), "quests", { action: "get", quest: "Setup" });
    expect(ok.status).toBe("ok");
    expect(attempts).toBe(3);
    attempts = -10;
    const failed = await executeKnightTool(createSession({ gameMode: "regular", mcp: flaky }), "quests", { action: "get", quest: "Setup" });
    expect(failed.status).toBe("error");
    expect(attempts).toBe(-7);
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
    const result = await executeKnightTool(session, "get_item", { item: "Bolts of thread or bolt? no — Bolts" });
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
    session.flags.wikiRan = true;
    const missing = finalizeReply("Done.", session);
    expect(missing.reply).toBe(`Done.\n\n${BUILD_COST_NOTE}\n${WIKI_CREDIT}`);
    const present = finalizeReply("Costs are 24h flea averages, per the EFT Wiki.", session);
    expect(present.appended).toEqual([]);
  });

  it("drops leaked tool-call markup", () => {
    const session = sessionWithLinks();
    expect(finalizeReply('Copy.<｜DSML｜ calls><｜DSML｜ invoke name="get_item"></｜DSML｜ invoke></｜DSML｜ calls>', session).reply).toBe("Copy.");
  });
});

describe("prompt and schema budget", () => {
  it("keeps the prompt within 460 words with the Phase 2 lines", () => {
    expect(wordCount(KNIGHT_PROMPT)).toBeLessThanOrEqual(460);
    expect(KNIGHT_PROMPT).toContain("Icebreaker: Knight alone with two Rogue guards.");
    expect(KNIGHT_PROMPT).toContain("Keep-or-sell: when neededByYou is present, use it");
    expect(KNIGHT_PROMPT).toContain("status 'pending_confirmation', never retry or claim it ran");
    expect(KNIGHT_PROMPT).not.toMatch(/you alone with two Rogue/);
  });

  it("keeps the 13 tool schemas within 2,600 tokens", () => {
    expect(KNIGHT_TOOLS).toHaveLength(13);
    expect(estimateTokens(KNIGHT_TOOLS)).toBeLessThanOrEqual(2600);
  });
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

const player = { mode: "PvP" as const, level: 22, faction: "USEC", signedIn: true };

describe("runKnight", () => {
  it("runs tools, finalizes the reply and reports metrics", async () => {
    const { mcp } = mockMcp();
    const { fetchImpl, requests } = mockOpenRouter([
      { tool_calls: [{ name: "build_gun", args: { weapon: "M4A1", goal: "lowest_recoil", budgetRUB: 300000, traderLevel: 2 } }] },
      { content: "Recoil king under budget. [Build]({{build_link_1}}) — also see https://evil.example.com." },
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

  it("tells the model to answer on the forced turn, and only then", async () => {
    const { mcp } = mockMcp();
    const { fetchImpl, requests } = mockOpenRouter([{ tool_calls: [{ name: "get_item", args: { item: "LEDX" } }] }, { content: "LEDX intel's in." }]);
    await runKnight({ conversation: [{ role: "user", content: "LEDX?" }], player, mcp, apiKey: "t", fetch: fetchImpl, maxIter: 2 });
    expect(requests[0].messages.at(-1)).toEqual({ role: "user", content: "LEDX?" });
    expect(requests[1].messages.at(-1)).toEqual({ role: "system", content: FINAL_TURN_NUDGE });
  });

  it("runs at most MAX_PARALLEL_TOOLS read-only calls at once", async () => {
    let active = 0;
    let peak = 0;
    const mcp: McpCaller = async (tool, args) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return mockMcp().mcp(tool, args);
    };
    const { fetchImpl } = mockOpenRouter([{ tool_calls: Array.from({ length: 10 }, (_, index) => ({ name: "quests", args: { action: "get", quest: `Quest ${index}` } })) }, { content: "Done." }]);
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
    const chunks = ["Here", " it is: {{build_", "link_1}} done", "."];
    const sse = [...chunks.map((content) => `data: ${JSON.stringify({ provider: "Cohere", choices: [{ delta: { content } }] })}\n\n`), `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 100, completion_tokens: 9, cost: 0.00001 } })}\n\n`, "data: [DONE]\n\n"].join("");
    const fetchImpl = (async () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;
    const deltas: string[] = [];
    const result = await runKnight({ conversation: [{ role: "user", content: "link?" }], player, mcp, apiKey: "t", fetch: fetchImpl, session, onDelta: (text) => deltas.push(text) });
    expect(deltas.join("")).toBe(`Here it is: ${SITE}/gun-builder/share/x#b=1 done.`);
    expect(deltas.some((delta) => delta.includes("{{"))).toBe(false);
    expect(result.reply).toBe(`Here it is: ${SITE}/gun-builder/share/x#b=1 done.`);
    expect(result.metrics.ttftMs).not.toBeNull();
    expect(result.metrics.completionTokens).toBe(9);
  });

  it("answers in character when the model call fails", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const result = await runKnight({ conversation: [{ role: "user", content: "hi" }], player, mcp: mockMcp().mcp, apiKey: "t", fetch: fetchImpl });
    expect(result.error).toContain("401");
    expect(result.reply).toContain("Birdeye's lost the radio");
  });
});
