// @vitest-environment node
// Knight checks whether a name is an item before relying on it: for lookup_term's unmatched terms,
// and when it recovers a lookup the model refused or answered from memory. These run Knight against
// the site's MCP tools in this process, on the bundled tarkov.dev snapshot (data/tarkov), and read the
// per-call log lines the usage stats come from: a name that turns out not to be an item is an answer
// to the check, not a failed tool call.
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { setTarkovSnapshotDirForTests } from "@/app/lib/api/tarkov-snapshot";
import { createSession, executeKnightTool, runKnight, type McpCaller } from "@/app/lib/knight";
import { createEftMcpServer } from "@/app/lib/mcp/server";
import { callListedTool } from "@/app/lib/mcp/tool-list";
import { serveBundledSnapshot } from "./fixtures/tarkov-snapshot";

const TIMEOUT = { timeout: 60_000 };

/** The site's MCP tools in this process, as Knight's worker calls them. */
const mcp: McpCaller = (tool, args) =>
  callListedTool(
    createEftMcpServer({ origin: "https://www.eft-toolset.com", signal: AbortSignal.timeout(30_000), requestId: "test", client: "Knight" }),
    tool,
    args
  );

/** The tool and outcome of every MCP call logged so far. */
function loggedCalls() {
  return vi
    .mocked(console.info)
    .mock.calls.map(([line]) => {
      try {
        return JSON.parse(String(line));
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.event === "mcp_tool_call")
    .map((entry) => ({ tool: entry.tool, outcome: entry.outcome }));
}

/** An OpenRouter stand-in that answers each request with the next reply. */
function openRouter(replies: string[]) {
  let count = 0;
  return (async () => {
    const content = replies[Math.min(count++, replies.length - 1)];
    const body = { id: "gen", choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

const player = { mode: "PvE" as const, level: 22, faction: "USEC", signedIn: false };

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

describe("Knight's item checks", () => {
  it("names the lookup_term terms that are items without failing a call for those that aren't", TIMEOUT, async () => {
    const session = createSession({ gameMode: "pve", mcp });
    // "untar" is the short name of two items; "technological key" is no item at all.
    const result = await executeKnightTool(session, "lookup_term", { terms: ["MF-UNTAR", "untar", "technological key"] });
    expect(JSON.parse(result.content).items).toEqual([{ term: "MF-UNTAR", item: "MF-UNTAR body armor" }]);
    expect(loggedCalls().filter((call) => call.outcome !== "ok")).toEqual([]);
  });

  it("keeps a refusal of a name that isn't an item without failing a call", TIMEOUT, async () => {
    const refusal = "Not Tarkov. Tarkov questions, I'm here.";
    const run = await runKnight({ conversation: [{ role: "user", content: "technological key" }], player, mcp, apiKey: "t", fetch: openRouter([refusal]) });
    expect(run.reply).toBe(refusal);
    expect(run.toolCalls).toEqual([]);
    expect(loggedCalls().filter((call) => call.outcome !== "ok")).toEqual([]);
  });

  it("still recovers a refused item name with get_item", TIMEOUT, async () => {
    const run = await runKnight({
      conversation: [{ role: "user", content: "MF-UNTAR" }],
      player,
      mcp,
      apiKey: "t",
      fetch: openRouter(["Not a call I can work with, chief. Intel doesn't cover it.", "MF-UNTAR body armor."]),
    });
    expect(run.toolCalls).toMatchObject([{ name: "get_item", status: "ok", repaired: ["refused a bare item name -> get_item"] }]);
    expect(loggedCalls().filter((call) => call.outcome !== "ok")).toEqual([]);
  });

  it("grounds a from-memory definition of an item, and fails no call for a term that isn't one", TIMEOUT, async () => {
    const answered = await runKnight({
      conversation: [{ role: "user", content: "What is the MF-UNTAR?" }],
      player,
      mcp,
      apiKey: "t",
      fetch: openRouter(["The MF-UNTAR is a body armor.", "MF-UNTAR body armor, per the data."]),
    });
    expect(answered.toolCalls.map((call) => call.name)).toContain("get_item");
    const unknown = await runKnight({
      conversation: [{ role: "user", content: "What is a technological key?" }],
      player,
      mcp,
      apiKey: "t",
      fetch: openRouter(["A technological key is a rare key.", "No such key."]),
    });
    expect(unknown.toolCalls.map((call) => call.name)).not.toContain("get_item");
    expect(loggedCalls().filter((call) => call.outcome !== "ok")).toEqual([]);
  });
});
