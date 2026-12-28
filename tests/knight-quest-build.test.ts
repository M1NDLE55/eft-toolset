// @vitest-environment node
// Knight building a gun for a quest: build it, then swap in the parts the quest names. Knight only
// knows kinds of slot ("tactical"), so the site has to find the slot on the gun that takes the part.
// Run against the site's MCP tools in this process, on the bundled tarkov.dev snapshot (data/tarkov).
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
const GRIP = "AR-15 Tactical Dynamics Skeletonized pistol grip";
const FLASH_HIDER = "Yankee Hill Annihilator multi-caliber flash hider";
const FLASHLIGHT = "Steiner LAS/TAC 2 tactical flashlight";

const mcp: McpCaller = (tool, args) =>
  callListedTool(
    createEftMcpServer({ origin: "https://www.eft-toolset.com", signal: AbortSignal.timeout(30_000), requestId: "test", client: "Knight" }),
    tool,
    args
  );

interface Reply {
  error?: string;
  applied?: string[];
  problems?: string[];
  conflicts?: unknown[];
  missingRequiredSlots?: unknown[];
  parts?: { slot: string; name: string }[];
}

/** One Knight session building on its own last build, as a chat does. */
function chat() {
  const session = createSession({ gameMode: "pve", mcp });
  return async (args: Record<string, unknown>) => {
    resetRequestBudgets();
    const result = await executeKnightTool(session, "build_gun", args);
    return { status: result.status, body: JSON.parse(result.content) as Reply };
  };
}

const partNames = (body: Reply) => (body.parts ?? []).map((part) => part.name);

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

describe("Knight's quest builds", () => {
  it.each([{}, { goal: "recoil" }, { goal: "ergonomics" }, { goal: "cost" }, { optic: "none" }])(
    "fits every part Gunsmith - MPX names on the MPX it just built (%o)",
    TIMEOUT,
    async (options) => {
      const build = chat();
      expect((await build({ weapon: "MPX", ...options })).status).toBe("ok");
      const { status, body } = await build({
        weapon: "MPX",
        changes: [
          { action: "install", slot: "pistol grip", item: GRIP },
          { action: "install", slot: "muzzle", item: FLASH_HIDER },
          { action: "install", slot: "tactical", item: FLASHLIGHT },
        ],
      });
      expect(status, body.error).toBe("ok");
      expect(partNames(body)).toEqual(expect.arrayContaining([GRIP, FLASH_HIDER, FLASHLIGHT]));
      expect(body.applied![2]).toMatch(/^Installed Steiner LAS\/TAC 2 tactical flashlight in Receiver \/ Handguard \/ /);
      expect(body.conflicts).toEqual([]);
      expect(body.missingRequiredSlots).toEqual([]);
    }
  );

  it.each(["flashlight", "tactical flashlight", "flash light", "laser", "mod_tactical", "mount"])("reads the slot \"%s\" as one for the flashlight, not the muzzle", TIMEOUT, async (slot) => {
    const build = chat();
    const before = await build({ weapon: "MPX", goal: "recoil" });
    const { status, body } = await build({ weapon: "MPX", changes: [{ action: "install", slot, item: FLASHLIGHT }] });
    expect(status, body.error).toBe("ok");
    // Nothing the gun already had made way for it.
    expect(partNames(body)).toEqual(expect.arrayContaining([...partNames(before.body), FLASHLIGHT]));
  });

  it("adds no second flashlight when an edit repeats the last one", TIMEOUT, async () => {
    const build = chat();
    await build({ weapon: "MPX", goal: "recoil" });
    const change = { weapon: "MPX", changes: [{ action: "install", slot: "tactical", item: FLASHLIGHT }] };
    const first = await build(change);
    const again = await build(change);
    expect(again.status, again.body.error).toBe("ok");
    expect(again.body.applied).toEqual([expect.stringMatching(/^Steiner LAS\/TAC 2 tactical flashlight is already in Receiver \/ Handguard \/ /)]);
    expect(partNames(again.body)).toEqual(partNames(first.body));
  });

  it("removes the flashlight, never the muzzle device, when asked to take the flashlight off", TIMEOUT, async () => {
    const build = chat();
    const built = await build({ weapon: "P226", optic: "none" });
    expect(built.status, built.body.error).toBe("ok");
    const lit = await build({ weapon: "P226", changes: [{ action: "install", slot: "tactical", item: "NcSTAR Tactical Blue Laser" }] });
    expect(lit.status, lit.body.error).toBe("ok");
    const { status, body } = await build({ weapon: "P226", changes: [{ action: "remove", slot: "flashlight" }] });
    expect(status, body.error).toBe("ok");
    expect(body.applied).toEqual(["Removed NcSTAR Tactical Blue Laser from Tactical."]);
  });
});
