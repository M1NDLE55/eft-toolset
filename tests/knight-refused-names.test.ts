// @vitest-environment node
// What Knight gets back when a name it passes on is refused: enough to go on with, and no refusal
// where the name was clear. Run against the site's MCP tools in this process, on the bundled
// tarkov.dev snapshot (data/tarkov), reading the per-call log lines the usage stats come from.
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { setTarkovSnapshotDirForTests } from "@/app/lib/api/tarkov-snapshot";
import { createSession, executeKnightTool, type McpCaller } from "@/app/lib/knight";
import { createEftMcpServer } from "@/app/lib/mcp/server";
import { callListedTool } from "@/app/lib/mcp/tool-list";
import { serveBundledSnapshot } from "./fixtures/tarkov-snapshot";

const TIMEOUT = { timeout: 60_000 };

const mcp: McpCaller = (tool, args) =>
  callListedTool(
    createEftMcpServer({ origin: "https://www.eft-toolset.com", signal: AbortSignal.timeout(30_000), requestId: "test", client: "Knight" }),
    tool,
    args
  );

function chat() {
  const session = createSession({ gameMode: "pve", mcp });
  return async (tool: string, args: Record<string, unknown>) => {
    resetRequestBudgets();
    const result = await executeKnightTool(session, tool, args);
    return { status: result.status, body: JSON.parse(result.content) };
  };
}

/** Why each refused MCP call so far was refused, as logged. */
const refusals = () =>
  vi.mocked(console.info).mock.calls.flatMap(([line]) => {
    const entry = String(line).startsWith("{") ? JSON.parse(String(line)) : null;
    return entry?.event === "mcp_tool_call" && entry.outcome === "input_error" ? [{ tool: entry.tool, ...entry.rejection }] : [];
  });

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  setTarkovSnapshotDirForTests(resolve("data/tarkov"));
  clearTarkovResourceCache();
  resetRequestBudgets();
  serveBundledSnapshot();
});

afterEach(() => {
  setTarkovSnapshotDirForTests(null);
  vi.restoreAllMocks();
});

describe("a weapon name Knight can't use as it is", () => {
  it.each([
    ["suppressed M4", /Did you mean: Colt M4A1 5\.56x45 assault rifle\?/],
    ["M4A1 meta", /Did you mean: Colt M4A1 5\.56x45 assault rifle\?/],
    ["budget AK", /Did you mean: .*Kalashnikov AK-74 /],
    ["AK-15", /Did you mean: .*Kalashnikov AK-12 /],
    ["AR-15", /Did you mean: .*Colt M4A1 /],
    ["MP5SD", /Did you mean: HK MP5 9x19/],
  ])("offers the weapons \"%s\" comes close to, without picking one", TIMEOUT, async (weapon, offers) => {
    const ask = chat();
    const looked = await ask("weapon_and_ammo", { action: "weapon", weapon });
    expect(looked.status).toBe("arg_error");
    expect(looked.body.error).toMatch(offers);
    const built = await ask("build_gun", { weapon });
    expect(built.body.error).toMatch(offers);
    expect(refusals()).toEqual([
      { tool: "get_weapon", reason: "not_found", offered: expect.any(Number) },
      { tool: "optimize_build", reason: "not_found", offered: expect.any(Number) },
    ]);
    expect(refusals().every((entry) => entry.offered > 0)).toBe(true);
  });

  it.each([
    ["AK-47", "Kalashnikov AKM 7.62x39 assault rifle"],
    ["AK47", "Kalashnikov AKM 7.62x39 assault rifle"],
    ["Krinkov", "Kalashnikov AKS-74U 5.45x39 assault rifle"],
  ])("reads \"%s\" as the game's %s, and says so", TIMEOUT, async (weapon, name) => {
    const { status, body } = await chat()("weapon_and_ammo", { action: "weapon", weapon });
    expect(status, body.error).toBe("ok");
    expect(body).toMatchObject({ name, note: `Read "${weapon}" as the weapon ${name}.` });
  });

  it("still refuses a weapon the game doesn't have, and says how to see those it does", TIMEOUT, async () => {
    const ask = chat();
    const { status, body } = await ask("weapon_and_ammo", { action: "weapon", weapon: "Galil" });
    expect(status).toBe("arg_error");
    expect(body.error).toMatch(/No weapon matches "Galil"\. The game may not have it\. A calibre and class, such as "5\.56x45 assault rifle", lists/);
    expect(refusals()).toEqual([{ tool: "get_weapon", reason: "not_found", offered: 0 }]);
    const listed = await ask("weapon_and_ammo", { action: "weapon", weapon: "5.56x45 assault rifle" });
    expect(listed.status).toBe("ambiguous");
    expect(listed.body.error).toContain("Colt M4A1 5.56x45 assault rifle");
  });

  it("lists assault rifles for \"AR\", not weapons with those letters in their name", TIMEOUT, async () => {
    const { status, body } = await chat()("weapon_and_ammo", { action: "weapon", weapon: "AR" });
    expect(status).toBe("ambiguous");
    expect(body.error).toContain("Colt M4A1 5.56x45 assault rifle");
    expect(body.error).not.toMatch(/carbine|bolt-action|shotgun/);
  });
});

describe("a name several items share", () => {
  it("lookup_term gives Knight the items a term could be, so get_item isn't sent the same term", TIMEOUT, async () => {
    const { status, body } = await chat()("lookup_term", { terms: ["tushonka"] });
    expect(status).toBe("ok");
    expect(body.severalItems).toEqual([{ term: "tushonka", candidates: ["Can of beef stew (Small)", "Can of beef stew (Large)"] }]);
    expect(body.severalNote).toMatch(/ask which/);
    // It used to say the term was in no catalog.
    expect(body.hint).toBeUndefined();
    expect(refusals()).toEqual([]);
  });

  it("get_item reads an item and its own preset as the item", TIMEOUT, async () => {
    const { status, body } = await chat()("get_item", { item: "eclipse" });
    expect(status, body.error).toBe("ok");
    expect(body.name).toBe("ECLiPSE RBAV-AF plate carrier (Ranger Green)");
    expect(refusals()).toEqual([]);
  });

  it("get_item still asks between two real items", TIMEOUT, async () => {
    const { status, body } = await chat()("get_item", { item: "tushonka" });
    expect(status).toBe("ambiguous");
    expect(body.error).toContain("Can of beef stew (Small); Can of beef stew (Large)");
  });
});

describe("a suppressor named by its make", () => {
  it("offers the ones that fit the SKS when the best match is another gun's", TIMEOUT, async () => {
    const ask = chat();
    expect((await ask("build_gun", { weapon: "SKS" })).status).toBe("ok");
    const { status, body } = await ask("build_gun", { weapon: "SKS", changes: [{ action: "install", slot: "suppressor", item: "Hexagon" }] });
    expect(status).toBe("ambiguous");
    expect(body.error).toContain("SKS Hexagon 7.62x39 sound suppressor");
    expect(refusals()).toEqual([{ tool: "modify_build", reason: "ambiguous", offered: 2 }]);
  });
});
