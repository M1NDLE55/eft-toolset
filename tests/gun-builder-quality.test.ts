// @vitest-environment node
// Real builds on the bundled tarkov.dev snapshot (data/tarkov): every build the MCP gun builder
// returns must be playable, honest about what it costs and whether it can be bought, and free of
// empty mounts, doubled sights and part conflicts. The synthetic cases at the end pin the
// optimiser's rules on small made-up guns.
import { resolve } from "node:path";
import { serveBundledSnapshot } from "./fixtures/tarkov-snapshot";
import { beforeEach, onTestFinished, describe, expect, it, vi } from "vitest";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { setTarkovSnapshotDirForTests } from "@/app/lib/api/tarkov-snapshot";
import { optimizeBuild, type OptimizeOptions } from "@/app/lib/builds/optimizer";
import { releaseOptimizerSlot, tryAcquireOptimizerSlot } from "@/app/lib/builds/optimizer-slots";
import { findConflicts } from "@/app/lib/builds/conflicts";
import type { BuildItemData, BuildNode, ModSlotDef, PriceSources } from "@/app/lib/types/gunBuilder";
import { mcpPost } from "./mcp-post";

const SNAPSHOT_DIR = resolve("data/tarkov");

function serveSnapshot() {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubEnv("CLIENT_IP_HEADER", "cf-connecting-ip");
  setTarkovSnapshotDirForTests(SNAPSHOT_DIR);
  clearTarkovResourceCache();
  serveBundledSnapshot();
  onTestFinished(() => {
    setTarkovSnapshotDirForTests(null);
    vi.unstubAllEnvs();
  });
}

let requestId = 0;

interface Part {
  slotPath: string[];
  slot: string;
  itemId: string;
  name: string;
  ergonomics: number;
  recoilModifierPercent: number | null;
  priceRUB: number | null;
  comesWithWeapon?: true;
}

interface BuildResult {
  withinBudget?: boolean;
  budgetLeftRUB?: number;
  notice?: string;
  remainingConflicts?: number;
  applied?: string[];
  weapon: { name: string; priceRUB: number | null };
  stats: { ergonomics: number; recoilVertical: number; costRUB: number | null; partsWithoutPrice: number };
  magazine: { name: string; capacity: number | null } | null;
  sights: { kind: string; name: string; slotPath: string[] }[];
  problems: string[];
  missingRequiredSlots: unknown[];
  conflicts: unknown[];
  parts: Part[];
}

async function callTool<T = BuildResult>(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string; data: T }> {
  resetRequestBudgets();
  requestId += 1;
  const response = await mcpPost(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "CF-Connecting-IP": "192.0.2.44" },
      body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method: "tools/call", params: { name, arguments: args } }),
    })
  );
  const body = (await response.json()) as { result?: { isError?: boolean; content: { text?: string }[]; structuredContent?: unknown } };
  const result = body.result!;
  const text = result.content.map((entry) => entry.text ?? "").join("\n");
  const isError = Boolean(result.isError);
  const data = (isError ? null : JSON.parse(result.content[0].text ?? "null")) as T;
  if (!isError) expect(result.structuredContent).toEqual(data);
  return { isError, text, data };
}

async function optimize(args: Record<string, unknown>) {
  const result = await callTool("optimize_build", args);
  expect(result.isError, result.text).toBe(false);
  return result.data;
}

const childrenOf = (build: BuildResult, part: Part) =>
  build.parts.filter(
    (other) => other.slotPath.length === part.slotPath.length + 1 && part.slotPath.every((slot, index) => other.slotPath[index] === slot)
  );

const descendantsOf = (build: BuildResult, part: Part) =>
  build.parts.filter(
    (other) => other.slotPath.length > part.slotPath.length && part.slotPath.every((slot, index) => other.slotPath[index] === slot)
  );

// Parts whose job is to hold other parts. Judged by name, independently of the optimiser's own rules.
const HOLDER = /\b(?:mount|rings?|rail|adapter|spacer|riser)\b/i;
// What makes a holder worth having: anything but more holders, ring caps and covers.
const FILLER = /\b(?:mount|rings?|rail|adapter|spacer|riser|cap|cover)\b/i;

/** Holders the build bought (not preset parts) that hold nothing that works. */
function emptyHolders(build: BuildResult) {
  return build.parts
    .filter((part) => !part.comesWithWeapon && HOLDER.test(part.name) && Math.abs(part.recoilModifierPercent ?? 0) < 2)
    .filter((part) => descendantsOf(build, part).every((child) => FILLER.test(child.name)))
    .map((part) => part.name);
}

function expectPlayable(build: BuildResult) {
  expect(build.conflicts).toEqual([]);
  expect(build.remainingConflicts ?? 0).toBe(0);
  expect(build.missingRequiredSlots).toEqual([]);
  expect(build.magazine).not.toBeNull();
  expect(build.problems.filter((problem) => /No usable sights|Conflicting parts|No magazine|Required slots\? empty/.test(problem))).toEqual([]);
  expect(emptyHolders(build)).toEqual([]);
  // One front sight and one rear sight at most: a second adds weight and nothing to aim with.
  expect(build.sights.filter((sight) => sight.kind === "front sight").length).toBeLessThanOrEqual(1);
  expect(build.sights.filter((sight) => sight.kind === "rear sight").length).toBeLessThanOrEqual(1);
}

function expectBuyable(build: BuildResult) {
  expect(build.weapon.priceRUB).not.toBeNull();
  expect(build.stats.partsWithoutPrice).toBe(0);
  expect(build.parts.filter((part) => part.priceRUB === null).map((part) => part.name)).toEqual([]);
}

const TIMEOUT = { timeout: 120_000 };

describe("gun builder quality on real tarkov.dev data", () => {
  beforeEach(() => serveSnapshot());

  it("flags an M4A1 that traders at LL2 don't sell, without a made-up budget", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "M4A1" },
      goal: "lowest_recoil",
      budgetRUB: 250_000,
      priceSources: { flea: false, maxTraderLevel: 2 },
    });
    expect(build.withinBudget).toBe(false);
    expect(build).not.toHaveProperty("budgetLeftRUB");
    expect(build.weapon.priceRUB).toBeNull();
    expect(build.problems[0]).toMatch(/^Weapon Colt M4A1 5\.56x45 assault rifle isn't buyable from traders at LL2 \(no flea\)\./);
    expect(build.notice).toMatch(/isn't buyable/);
    expect(build.conflicts).toEqual([]);
  });

  it("builds a playable M4A1 for lowest recoil on 250k at LL2 with the flea", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "M4A1" },
      goal: "lowest_recoil",
      budgetRUB: 250_000,
      priceSources: { flea: true, maxTraderLevel: 2 },
    });
    expect(build.withinBudget).toBe(true);
    expect(build.stats.costRUB).toBeLessThanOrEqual(250_000);
    expect(build.budgetLeftRUB).toBe(250_000 - build.stats.costRUB!);
    expect(build.stats.ergonomics).toBeGreaterThanOrEqual(45);
    expectPlayable(build);
    expectBuyable(build);
  });

  it.each([true, false])("builds an uncapped LL4 lowest-recoil M4A1 without conflicts or overpriced parts (flea %s)", TIMEOUT, async (flea) => {
    const build = await optimize({ build: { weapon: "M4A1" }, goal: "lowest_recoil", priceSources: { flea, maxTraderLevel: 4 } });
    expectPlayable(build);
    expectBuyable(build);
    expect(build.stats.ergonomics).toBeGreaterThanOrEqual(45);
    const names = build.parts.map((part) => part.name);
    // The Hera CQR grip/buttstock and a Magpul PRS stock can't be installed together.
    expect(names.some((name) => /Hera Arms CQR/.test(name)) && names.some((name) => /Magpul PRS/.test(name))).toBe(false);
    // Nothing that costs over 100k for a few points of ergonomics and little recoil.
    const overpriced = build.parts.filter((part) => (part.priceRUB ?? 0) > 100_000 && Math.abs(part.recoilModifierPercent ?? 0) < 5);
    expect(overpriced.map((part) => part.name)).toEqual([]);
    // Recoil still leads: well below the factory M4A1's.
    expect(build.stats.recoilVertical).toBeLessThan(60);
  });

  it.each(["cheapest", "balanced"])("builds a trader-only LL1 AKS-74U (%s)", TIMEOUT, async (goal) => {
    const build = await optimize({ build: { weapon: "AKS-74U" }, goal, priceSources: { flea: false, maxTraderLevel: 1 } });
    expect(build.withinBudget).toBe(true);
    expectPlayable(build);
    expectBuyable(build);
  });

  it("a cheap \"AK\" at LL1 traders-only builds the cheapest buyable AK and says the list was filtered (m1)", TIMEOUT, async () => {
    const result = await callTool<BuildResult & { warnings?: string[] }>("optimize_build", { build: { weapon: "AK" }, goal: "cost", priceSources: { flea: false, maxTraderLevel: 1 } });
    expect(result.isError).toBe(false);
    const build = result.data;
    const note = (build.warnings ?? []).find((warning) => warning.startsWith('"AK" matched'));
    expect(note).toMatch(/^"AK" matched \d+ buyable weapons at these levels \(.*AKS-74U.*\); picked the cheapest: /);
    expect(build.weapon.name).toMatch(/AKS-74U/);
    expectPlayable(build);
    expectBuyable(build);
  });

  it("narrows weapons named without their hyphens (\"Saiga12\") to the buyable ones too", TIMEOUT, async () => {
    const result = await callTool<BuildResult & { warnings?: string[] }>("optimize_build", { build: { weapon: "Saiga12" }, goal: "cost" });
    expect(result.isError, result.text).toBe(false);
    expect(result.data.weapon.name).toMatch(/^Saiga-12K/);
    expect((result.data.warnings ?? []).join(" ")).toMatch(/"Saiga12" matched/);
  });

  it("narrows \"MP 7\" to the MP7s, not every MP whose calibre starts with 7", TIMEOUT, async () => {
    const result = await callTool<BuildResult & { warnings?: string[] }>("optimize_build", { build: { weapon: "MP 7" }, goal: "cost" });
    expect(result.isError, result.text).toBe(false);
    expect(result.data.weapon.name).toMatch(/^HK MP7A[12] /);
  });

  it("logs why each kind of name was refused and how many names the error lists, never the name", TIMEOUT, async () => {
    const M4 = "Colt M4A1 5.56x45 assault rifle";
    const refusal = async (tool: string, args: Record<string, unknown>) => {
      vi.mocked(console.info).mockClear();
      const { isError, text } = await callTool(tool, args);
      expect(isError, text).toBe(true);
      const line = vi.mocked(console.info).mock.calls.map(([entry]) => String(entry)).findLast((entry) => entry.includes('"mcp_tool_call"'))!;
      expect(line).not.toContain("zzzz");
      return { text, rejection: (JSON.parse(line) as { rejection: { reason: string; offered: number } }).rejection };
    };
    // Narrowed to the buyable weapons, it is still an ambiguous name.
    const weapon = await refusal("optimize_build", { build: { weapon: "MP7" }, goal: "ergonomics" });
    expect(weapon.text).toMatch(/Only these 2 weapons matching "MP7"/);
    expect(weapon.rejection).toEqual({ reason: "ambiguous", offered: 2 });
    // The parts listed as examples count, not the matcher's own suggestions.
    const part = await refusal("modify_build", { build: { weapon: M4 }, changes: [{ action: "install", slotPath: ["mod_pistol_grip"], item: "zzzz" }] });
    expect(part.rejection).toEqual({ reason: "not_found", offered: /Examples: (.*?)(; …)?\.(\n|$)/.exec(part.text)![1].split("; ").length });
    // Matching weapons that can't be bought are neither unknown nor ambiguous.
    const unaffordable = await refusal("optimize_build", { build: { weapon: "MP7" }, goal: "cost", priceSources: { flea: false, maxTraderLevel: 1 } });
    expect(unaffordable.text).toMatch(/^None of the 2 weapons/);
    expect(unaffordable.rejection).toEqual({ reason: "not_buyable", offered: 0 });
    // The rest: as many as the error lists after its last label.
    const listed = (text: string, label: RegExp, separator: string) => label.exec(text.split("\n")[0])![1].split(separator).filter((name) => name !== "…").length;
    const slot = await refusal("get_slot_options", { build: { weapon: "M4A1", preset: "default" }, slotPath: ["zzzz"] });
    expect(slot.rejection).toEqual({ reason: "not_found", offered: listed(slot.text, /Slots in this build: (.*)\.$/, "; ") });
    // A slot reached through a part not installed: the slots listed still count, and the way there is one of them.
    const reached = await refusal("get_slot_options", { build: { weapon: "M4A1" }, slotPath: ["mod_scope"] });
    expect(reached.text).toMatch(/can be reached through an empty slot/);
    expect(reached.rejection).toEqual({ reason: "not_found", offered: listed(reached.text, /Slots in this build: (.*?)\. "mod_scope"/, "; ") });
    const preset = await refusal("evaluate_build", { build: { weapon: M4, preset: "zzzz" } });
    expect(preset.rejection).toEqual({ reason: "not_found", offered: listed(preset.text, /Its presets are: (.*?)(; and \d+ more)?\.$/, "; ") });
    const option = await refusal("get_slot_options", { build: { weapon: M4 }, category: "suppressor", query: "zzzz" });
    expect(option.rejection).toEqual({ reason: "not_found", offered: 0 });
    // A name that is known, but fits no slot of this weapon.
    const unfit = await refusal("modify_build", { build: { weapon: M4 }, changes: [{ action: "install", slot: "suppressor", item: "PB 9x18PM sound suppressor" }] });
    expect(unfit.rejection).toEqual({ reason: "not_found", offered: 0 });
    const trader = await refusal("list_quests", { trader: "zzzz" });
    expect(trader.rejection).toEqual({ reason: "not_found", offered: listed(trader.text, /Quest givers: (.*)\.$/, ", ") });
    const map = await refusal("list_quests", { map: "zzzz" });
    expect(map.rejection).toEqual({ reason: "not_found", offered: listed(map.text, /Maps with quests: (.*)\.$/, ", ") });
    const category = await refusal("search_items", { category: "zzzz" });
    expect(category.rejection).toEqual({ reason: "not_found", offered: listed(category.text, /Handbook categories: (.*?)(, and \d+ more)?\.$/, ", ") });
    // Several names in one call: the suggestions for each.
    const tasks = await refusal("evaluate_build", { build: { weapon: M4 }, priceSources: { completedTasks: ["Chemicall - Part 2", "zzzz"] } });
    expect(tasks.text).toMatch(/^completedTasks has unknown tasks: "Chemicall - Part 2" \(did you mean .*\?\), "zzzz"\. /);
    expect(tasks.rejection).toEqual({ reason: "not_found", offered: listed(tasks.text, /\(did you mean (.*?)\?\)/, " or ") });
  });

  it("asks which weapon a description or a split model number means, whatever its goal", TIMEOUT, async () => {
    const refused = async (weapon: string) => {
      const { isError, text } = await callTool("optimize_build", { build: { weapon }, goal: "ergonomics" });
      expect(isError, text).toBe(true);
      return text.split("\n")[0];
    };
    // Before: the Glock 17, the first of the tied pistols.
    expect(await refused("9x19 pistol")).toMatch(/buyable under these price sources: .*Beretta M9A3 9x19 pistol/);
    expect(await refused("9x19 pistol")).not.toContain("UZI PRO Pistol");
    // Before: the UZI PRO SMG, the one with SMG in its name.
    expect((await refused("9x19 SMG")).replaceAll("9x19 SMG", "9x19 submachine gun")).toBe(await refused("9x19 submachine gun"));
    expect((await refused("IWI 9x19 SMG")).replaceAll("9x19 SMG", "9x19 submachine gun")).toBe(await refused("IWI 9x19 submachine gun"));
    expect((await refused("the IWI 9 mm SMG")).replaceAll("the IWI 9 mm SMG", "IWI 9x19 submachine gun")).toBe(await refused("IWI 9x19 submachine gun"));
    // Before: the PP-9 Klin and the .45 Vector, the closest names to a bare calibre.
    expect(await refused("9 mm")).toMatch(/buyable under these price sources: .*; /);
    expect(await refused("45ACP")).toMatch(/buyable under these price sources: .*; /);
    // Before: the UZI PRO Pistol, an SMG.
    const pistol = await callTool("evaluate_build", { build: { weapon: "IWI 9x19 pistol" } });
    expect(pistol.isError, pistol.text).toBe(true);
    expect(pistol.text).toMatch(/^No weapon matches "IWI 9x19 pistol"\..*IWI UZI 9x19 submachine gun/);
    // Before: the cheapest Glock, a pistol.
    const rifle = await callTool("optimize_build", { build: { weapon: "Glock rifle" }, goal: "cost" });
    expect(rifle.isError, rifle.text).toBe(true);
    expect(rifle.text).toMatch(/^No weapon matches "Glock rifle"\..*Glock 17/);
    // Before, "M 16" offered the SCAR-Ls (Mk 16) as well.
    expect((await refused("M 16")).replaceAll("M 16", "M16")).toBe(await refused("M16"));
  });

  it("builds the M4A1 for \"M4\" in PvE, as Knight asks, instead of refusing it as the M4A1 or the M45A1 pistol", TIMEOUT, async () => {
    const result = await callTool<BuildResult & { warnings?: string[] }>("optimize_build", {
      build: { weapon: "M4", preset: "default" },
      goal: "balanced",
      gameMode: "pve",
      optic: "red_dot",
    });
    expect(result.isError, result.text).toBe(false);
    expect(result.data.weapon.name).toBe("Colt M4A1 5.56x45 assault rifle");
    expect(result.data.warnings).toContain('Read "M4" as the weapon Colt M4A1 5.56x45 assault rifle.');
    expectPlayable(result.data);
  });

  // The Hera Arms CQR grip/buttstock conflicts with most AR-15 stocks, and the other grip/buttstock
  // with the rest: repairing one part at a time once ran out of rounds, and the build came back
  // with its pistol grip slot empty and no problem reported.
  it.each(
    [
      ["Colt M4A1 5.56x45 assault rifle", "regular"],
      ["Colt M4A1 5.56x45 assault rifle", "pve"],
      ["ADAR 2-15 5.56x45 carbine", "regular"],
      ["ADAR 2-15 5.56x45 carbine", "pve"],
      ["Colt M16A1 5.56x45 assault rifle", "regular"],
      ["Colt M16A1 5.56x45 assault rifle", "pve"],
      ["Colt M16A2 5.56x45 assault rifle", "regular"],
      ["Colt M16A2 5.56x45 assault rifle", "pve"],
      ["Lone Star TX-15 DML 5.56x45 carbine", "regular"],
      ["Radian Weapons Model 1 FA 5.56x45 assault rifle", "regular"],
    ].flatMap(([weapon, gameMode]) => [undefined, "red_dot"].map((optic) => [weapon, gameMode, optic] as const))
  )("builds a balanced %s (%s, optic %s) with every required slot filled", TIMEOUT, async (weapon, gameMode, optic) => {
    const build = await optimize({ build: { weapon, preset: "default" }, goal: "balanced", gameMode, ...(optic ? { optic } : {}) });
    expect(build.weapon.name).toBe(weapon);
    expectPlayable(build);
    expect(build.parts.some((part) => part.slot === "Pistol Grip")).toBe(true);
  });

  it("lists only the buyable \"AK\"s for other goals, and says the list is filtered (m1)", TIMEOUT, async () => {
    const result = await callTool("optimize_build", { build: { weapon: "AK" }, goal: "balanced", priceSources: { flea: false, maxTraderLevel: 1 } });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/^Only these \d+ weapons matching "AK" are buyable under these price sources: .*AKS-74U/);
  });

  it("builds a trader-only balanced AK-74N on 150k at LL2 without empty mounts or bare adapters", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "AK-74N" },
      goal: "balanced",
      budgetRUB: 150_000,
      priceSources: { flea: false, maxTraderLevel: 2 },
    });
    expect(build.withinBudget).toBe(true);
    expect(build.stats.costRUB).toBeLessThanOrEqual(150_000);
    expectPlayable(build);
    expectBuyable(build);
    const bareAdapters = build.parts.filter((part) => /adapter/i.test(part.name) && childrenOf(build, part).length === 0);
    expect(bareAdapters).toEqual([]);
  });

  it("puts a suppressor on a balanced RFB when asked, within 200k", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "RFB" },
      goal: "balanced",
      budgetRUB: 200_000,
      suppressed: true,
      priceSources: { flea: true, maxTraderLevel: 2 },
    });
    expect(build.withinBudget).toBe(true);
    expect(build.parts.some((part) => /sound suppressor/i.test(part.name))).toBe(true);
    expect(build.problems.filter((problem) => /suppressor/i.test(problem))).toEqual([]);
    expectPlayable(build);
    expectBuyable(build);
  });

  it("warns when no suppressor fits the price sources", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "AKS-74U" },
      goal: "balanced",
      suppressed: true,
      budgetRUB: 40_000,
      priceSources: { flea: false, maxTraderLevel: 1 },
    });
    expect(build.problems).toContainEqual(expect.stringMatching(/^No suppressor from the price sources fits/));
    expectPlayable(build);
  });

  it("gives a balanced SVDS a real optic on 350k at LL3", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "SVDS" },
      goal: "balanced",
      budgetRUB: 350_000,
      priceSources: { flea: true, maxTraderLevel: 3 },
    });
    expect(build.withinBudget).toBe(true);
    expect(build.sights.some((sight) => sight.kind === "optic")).toBe(true);
    // The optic hangs off a mount chain that is installed, so it isn't floating in the parts list.
    const optic = build.sights.find((sight) => sight.kind === "optic")!;
    for (let depth = 1; depth < optic.slotPath.length; depth += 1) {
      expect(build.parts.some((part) => part.slotPath.join("/") === optic.slotPath.slice(0, depth).join("/"))).toBe(true);
    }
    expectPlayable(build);
    expectBuyable(build);
  });

  it("leaves a marksman rifle on iron sights only when asked to", TIMEOUT, async () => {
    const build = await optimize({ build: { weapon: "SVDS" }, goal: "balanced", optic: "none", priceSources: { flea: true, maxTraderLevel: 3 } });
    expect(build.sights.some((sight) => sight.kind === "optic")).toBe(false);
    expectPlayable(build);
  });

  it("installs the optic kind asked for, with its mount", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "AK-74N" },
      goal: "balanced",
      optic: "red_dot",
      budgetRUB: 150_000,
      priceSources: { flea: true, maxTraderLevel: 3 },
    });
    const optics = build.sights.filter((sight) => sight.kind === "optic");
    expect(optics).toHaveLength(1);
    expect(optics[0].name).toMatch(/reflex|red dot|collimator/i);
    expect(optics[0].name).not.toMatch(/\d(?:\.\d)?x\d|riflescope|scope\b/i);
    expectPlayable(build);
  });

  it("builds a highest-ergonomics MPX on 150k at LL2 without empty light mounts", TIMEOUT, async () => {
    const build = await optimize({
      build: { weapon: "MPX" },
      goal: "highest_ergonomics",
      budgetRUB: 150_000,
      priceSources: { flea: true, maxTraderLevel: 2 },
    });
    expect(build.withinBudget).toBe(true);
    expect(build.parts.filter((part) => /light mount/i.test(part.name) && childrenOf(build, part).length === 0)).toEqual([]);
    expectPlayable(build);
    expectBuyable(build);
  });

  it("resolves a conflict in the starting build and reports one in evaluate_build", TIMEOUT, async () => {
    const conflicted = {
      weapon: "M4A1",
      preset: "default",
      parts: [
        { slotPath: ["mod_pistol_grip"], item: "AR-15 Hera Arms CQR pistol grip/buttstock" },
        { slotPath: ["mod_stock", "mod_stock_000"], item: "AR-15 Magpul PRS GEN3 stock (Black)" },
      ],
    };
    const evaluated = await callTool("evaluate_build", { build: conflicted });
    expect(evaluated.data.conflicts).toHaveLength(1);
    expect(evaluated.data.problems[0]).toMatch(/^Conflicting parts: AR-15 Hera Arms CQR .* conflicts with AR-15 Magpul PRS GEN3 stock/);
    const optimised = await optimize({ build: conflicted, goal: "lowest_recoil", priceSources: { flea: true, maxTraderLevel: 4 } });
    expectPlayable(optimised);
  });

  it.each([
    ["AK-74N", undefined],
    ["M4A1", undefined],
    ["M4A1", "SilencerCo Saker ASR 556"],
  ])("modify_build installs a %s suppressor with its mount chain (item %s)", TIMEOUT, async (weapon, item) => {
    const result = await callTool("modify_build", {
      build: { weapon, preset: "default" },
      changes: [{ action: "install", slot: "suppressor", ...(item ? { item } : {}) }],
      priceSources: { flea: true, maxTraderLevel: 4 },
    });
    expect(result.isError, result.text).toBe(false);
    const build = result.data;
    const suppressor = build.parts.find((part) => /sound suppressor/i.test(part.name));
    expect(suppressor).toBeDefined();
    if (item) expect(suppressor!.name).toContain(item);
    // Every slot on the way to the suppressor holds a part.
    for (let depth = 1; depth < suppressor!.slotPath.length; depth += 1) {
      expect(build.parts.some((part) => part.slotPath.join("/") === suppressor!.slotPath.slice(0, depth).join("/"))).toBe(true);
    }
    expect(build.applied![0]).toMatch(new RegExp(`^Installed ${suppressor!.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} in `));
    expect(build.conflicts).toEqual([]);
    expectBuyable(build);
  });

  it("modify_build installs a red dot on an AK-74N with no part named", TIMEOUT, async () => {
    const result = await callTool("modify_build", {
      build: { weapon: "AK-74N", preset: "default" },
      changes: [{ action: "install", slot: "red_dot" }],
    });
    expect(result.isError, result.text).toBe(false);
    const optics = result.data.sights.filter((sight) => sight.kind === "optic");
    expect(optics).toHaveLength(1);
    expect(optics[0].name).toMatch(/reflex|red dot|collimator/i);
    expect(result.data.conflicts).toEqual([]);
  });

  it("modify_build puts a part in the slot of that name that takes it, and refuses one that is unclear or has no free slot", TIMEOUT, async () => {
    const MPX = { weapon: "SIG MPX 9x19 submachine gun", preset: "default" };
    const install = async (slotPath: string[], item: string, build: Record<string, unknown> = MPX) => {
      const result = await callTool("modify_build", { build, changes: [{ action: "install", slotPath, item }], gameMode: "pve" });
      return result.isError ? result.text.split("\n")[0] : result.data.applied![0];
    };
    expect(await install(["mod_tactical"], "Steiner LAS/TAC 2 tactical flashlight")).toMatch(/^Installed Steiner LAS\/TAC 2 tactical flashlight in Receiver \/ Handguard \/ Mount \/ Tactical for /);
    // Several flashlights fit the name: it lists them rather than picking one.
    expect(await install(["mod_tactical"], "SureFire")).toMatch(/^"SureFire" matches several parts(?: for Tactical| that fit this build)?: .*; /);
    // No such part, and a part for another kind of slot: no choice of slot would help.
    expect(await install(["mod_tactical"], "zzzz")).toMatch(/^Tactical does not accept "zzzz"/);
    expect(await install(["mod_tactical"], "Yankee Hill Annihilator multi-caliber flash hider")).toMatch(/^Tactical does not accept/);
    // It needs a buffer tube in place of the stock that is on: whoever asks decides that.
    expect(await install(["mod_stock"], "AR-15 Magpul PRS GEN3 stock (Black)")).toMatch(/^Stock does not accept|^"mod_stock" matches several slots: /);
    // A slot id, or a path, is that slot and no other.
    const tactical = "58a56f0186f774651703584d";
    expect(await install([tactical], "Steiner LAS/TAC 2 tactical flashlight")).toMatch(/^Tactical does not accept/);
    expect(await install(["mod_reciever", "mod_tactical"], "Steiner LAS/TAC 2 tactical flashlight")).toMatch(/^Tactical does not accept/);
  });

  it("modify_build still needs an item or a kind of part to install", TIMEOUT, async () => {
    const result = await callTool("modify_build", {
      build: { weapon: "AK-74N", preset: "default" },
      changes: [{ action: "install", slotPath: ["mod_muzzle"] }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("changes[0].item");
  });

  it("lists red dots for an AK-74N through every mount, not sniper scopes", TIMEOUT, async () => {
    type Options = {
      slot: { slotPath: string[] };
      total: number;
      options: { name: string; slotPath: string[]; via?: { name: string }[]; totalPriceRUB: number | null; priceRUB: number | null }[];
    };
    const listed = await callTool<Options>("get_slot_options", {
      build: { weapon: "AK-74N", preset: "default" },
      slotPath: ["mod_scope"],
      query: "red dot",
      limit: 50,
    });
    expect(listed.isError, listed.text).toBe(false);
    expect(listed.data.total).toBeGreaterThan(5);
    for (const option of listed.data.options) {
      expect(option.name).toMatch(/reflex|red dot|collimator|ring sight/i);
      // Not magnified: no 1P59 or riflescopes, no 3x or 4x24 (a 1x30 reflex sight is fine).
      expect(option.name).not.toMatch(/1P59|riflescope|(?:^|\s)(?:[2-9]|\d{2,})(?:\.\d+)?x/i);
      expect(option.slotPath.length).toBeGreaterThan(0);
      if (option.totalPriceRUB !== null && option.priceRUB !== null) expect(option.totalPriceRUB).toBeGreaterThanOrEqual(option.priceRUB);
    }
    // Some need a mount first, listed in via.
    expect(listed.data.options.some((option) => option.via?.length)).toBe(true);
    const suppressors = await callTool<Options>("get_slot_options", {
      build: { weapon: "M4A1", preset: "default" },
      category: "suppressor",
      buyableOnly: true,
    });
    expect(suppressors.data.options.length).toBeGreaterThan(0);
    for (const option of suppressors.data.options) expect(option.name).toMatch(/suppressor/i);
  });
});

// ---------------------------------------------------------------------------------------------
// Synthetic guns: the optimiser's rules, one at a time.

const BOTH: PriceSources = { traders: true, flea: true };
const noPause = { pause: async () => undefined };

function slot(id: string, allowed: string[], extra: Partial<ModSlotDef> = {}): ModSlotDef {
  return { id, name: id, nameId: id, required: false, allowedItemIds: allowed, ...extra };
}

function item(id: string, extra: Partial<BuildItemData> = {}): BuildItemData {
  return {
    id,
    name: id,
    shortName: id,
    gridImageLink: null,
    weight: 0.1,
    traderPriceRUB: 1000,
    fleaPriceRUB: null,
    ergonomics: 0,
    recoilModifier: 0,
    recoilVertical: null,
    recoilHorizontal: null,
    isWeapon: false,
    conflictingItemIds: [],
    conflictingSlotIds: [],
    slots: [],
    ...extra,
  };
}

function lookup(...items: BuildItemData[]) {
  return new Map(items.map((entry) => [entry.id, entry]));
}

function run(root: BuildNode, data: Map<string, BuildItemData>, options: Partial<OptimizeOptions>) {
  return optimizeBuild(root, data, { goal: "recoil", priceSources: BOTH, ...options }, noPause);
}

/** A carbine whose gas block can carry the front sight, with a top rail for a rear sight or an optic mount. */
function carbine() {
  return lookup(
    item("gun", {
      isWeapon: true,
      ergonomics: 50,
      recoilVertical: 100,
      recoilHorizontal: 200,
      slots: [
        slot("gas", ["gbSight", "gbLow"], { nameId: "mod_gas_block", required: true }),
        slot("rear", ["rearIron"], { nameId: "mod_sight_rear" }),
        slot("top", ["mount", "rails"], { nameId: "mod_scope" }),
        slot("hg", ["frontIron"], { nameId: "mod_sight_front" }),
        slot("tac", ["lightMount"], { nameId: "mod_tactical" }),
      ],
    }),
    item("gbSight", { name: "front sight gas block", sight: "front", ergonomics: -1 }),
    item("gbLow", { name: "low profile gas block", ergonomics: 2, recoilModifier: -0.02 }),
    item("rearIron", { name: "flip-up rear sight", sight: "iron" }),
    item("frontIron", { name: "flip-up front sight", sight: "iron" }),
    item("mount", { name: "30mm rings", ergonomics: 0.5, slots: [slot("ring", ["dot", "scope"], { nameId: "mod_scope" })] }),
    item("rails", { name: "riser rail", ergonomics: 1, slots: [slot("riser", ["dot"], { nameId: "mod_scope" })] }),
    item("dot", { name: "Test reflex sight", sight: "optic", ergonomics: -1, traderPriceRUB: 5000 }),
    item("scope", { name: "Test 3-10x riflescope", sight: "optic", ergonomics: -3, traderPriceRUB: 9000 }),
    item("lightMount", { name: "offset light mount", ergonomics: 0.5, slots: [slot("light", ["torch"], { nameId: "mod_tactical" })] }),
    item("torch", { name: "Test flashlight", ergonomics: -1 })
  );
}

const ironsBuild: BuildNode = {
  itemId: "gun",
  slots: { gas: { itemId: "gbSight", slots: {} }, rear: { itemId: "rearIron", slots: {} } },
};

describe("a busy optimiser", () => {
  beforeEach(() => serveSnapshot());

  it("answers retryable busy (not invalid_input) when every slot is taken, and builds once one frees up", TIMEOUT, async () => {
    const taken = [tryAcquireOptimizerSlot(), tryAcquireOptimizerSlot()];
    try {
      expect(taken).toEqual([true, true]);
      const busy = await callTool("optimize_build", { build: { weapon: "M4A1" }, goal: "balanced" });
      expect(busy.isError).toBe(true);
      expect(busy.text).toContain("The optimiser is busy with other builds.");
      expect(JSON.parse(busy.text.split("\n").at(-1)!)).toEqual({ error: { code: "busy", retryable: true, retryAfterSeconds: 2 } });
    } finally {
      for (const held of taken) if (held) releaseOptimizerSlot();
    }
    await optimize({ build: { weapon: "M4A1" }, goal: "balanced" });
  });
});

describe("optimiser rules", () => {
  it("keeps the iron sights a gun needs, never doubling the front sight", async () => {
    const data = carbine();
    const result = await run(ironsBuild, data, { goal: "ergonomics" });
    const front = [result.root.slots.gas?.itemId === "gbSight", result.root.slots.hg?.itemId === "frontIron"].filter(Boolean);
    // The low-profile gas block wins once a flip-up front sight takes over; never both front sights.
    expect(front).toHaveLength(1);
    expect(result.root.slots.rear?.itemId).toBe("rearIron");
    expect(result.unmet).toEqual([]);
  });

  it("swaps a front-sight gas block for a low-profile one under an optic", async () => {
    const data = carbine();
    const result = await run(ironsBuild, data, { goal: "recoil", optic: "red_dot" });
    expect(result.root.slots.gas?.itemId).toBe("gbLow");
    expect(Object.values(result.root.slots.top?.slots ?? {}).map((child) => child.itemId)).toEqual(["dot"]);
    expect(result.unmet).toEqual([]);
  });

  it("never buys an empty mount for its own ergonomics", async () => {
    const data = carbine();
    const result = await run(ironsBuild, data, { goal: "ergonomics" });
    expect(result.root.slots.top).toBeUndefined();
    expect(result.root.slots.tac).toBeUndefined();
  });

  it("gives a marksman rifle a magnified optic unless told not to", async () => {
    const data = carbine();
    data.set("gun", { ...data.get("gun")!, name: "Test 7.62x51 marksman rifle" });
    const auto = await run(ironsBuild, data, { goal: "ergonomics" });
    expect(auto.root.slots.top).toEqual({ itemId: "mount", slots: { ring: { itemId: "scope", slots: {} } } });
    const none = await run(ironsBuild, data, { goal: "ergonomics", optic: "none" });
    expect(none.root.slots.top).toBeUndefined();
  });

  it("reports an optic it couldn't afford", async () => {
    const data = carbine();
    const result = await run(ironsBuild, data, { goal: "recoil", optic: "scope", budget: 3_000, priceSources: { traders: true, flea: false } });
    expect(result.unmet).toEqual(["optic"]);
  });

  it("installs a suppressor with the adapter it needs", async () => {
    const data = lookup(
      item("gun", {
        isWeapon: true,
        ergonomics: 50,
        slots: [slot("muzzle", ["brake", "adapter"], { nameId: "mod_muzzle" })],
      }),
      item("brake", { name: "Test muzzle brake", recoilModifier: -0.1, ergonomics: -1 }),
      item("adapter", { name: "Test thread adapter", slots: [slot("can", ["can"], { nameId: "mod_muzzle" })] }),
      item("can", { name: "Test 5.56x45 sound suppressor", recoilModifier: -0.03, ergonomics: -12 })
    );
    const root: BuildNode = { itemId: "gun", slots: { muzzle: { itemId: "brake", slots: {} } } };
    const plain = await run(root, data, { goal: "recoil" });
    expect(plain.root.slots.muzzle.itemId).toBe("brake");
    const suppressed = await run(root, data, { goal: "recoil", suppressed: true });
    expect(suppressed.root.slots.muzzle).toEqual({ itemId: "adapter", slots: { can: { itemId: "can", slots: {} } } });
    expect(suppressed.unmet).toEqual([]);
  });

  it("never returns a build with a part conflict", async () => {
    const data = lookup(
      item("gun", {
        isWeapon: true,
        ergonomics: 50,
        slots: [slot("grip", ["cqr", "grip"], { nameId: "mod_pistol_grip" }), slot("stock", ["prs1", "prs2", "prs3"], { nameId: "mod_stock" })],
      }),
      item("cqr", { recoilModifier: -0.25, ergonomics: 15, conflictingItemIds: ["prs1", "prs2", "prs3"] }),
      item("grip", { recoilModifier: -0.01, ergonomics: 3 }),
      item("prs1", { recoilModifier: -0.24 }),
      item("prs2", { recoilModifier: -0.23 }),
      item("prs3", { recoilModifier: -0.22 })
    );
    const result = await run({ itemId: "gun", slots: {} }, data, { goal: "recoil" });
    expect(findConflicts(result.root, data)).toEqual([]);
    expect(result.conflicts).toBe(0);
  });

  it("prices parts in without a budget, so a costly part must earn its price", async () => {
    const data = lookup(
      item("gun", { isWeapon: true, ergonomics: 50, slots: [slot("charge", ["cheap", "gold"], { nameId: "mod_charge" })] }),
      item("cheap", { ergonomics: 3, traderPriceRUB: 9_000 }),
      item("gold", { ergonomics: 3.5, traderPriceRUB: 186_000 })
    );
    const result = await run({ itemId: "gun", slots: {} }, data, { goal: "recoil" });
    expect(result.root.slots.charge.itemId).toBe("cheap");
  });
});
