// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { mcpPost as POST } from "./mcp-post";

// Every client loads tools/list into its context before the user says anything, so its size
// is a cost every conversation pays. Raise these only for a new tool or a field a caller
// can't do without, and look for something to trim first.
// 43 KB with get_data_status (under 1 KB); the shared dataAsOf and dataNotice fields are left out of each tool.
// 58 KB with the thirteen account tools (library, links, live plans, reports; about 15 KB together).
// Seasonal PVP adds "pvp-season" to every tool's gameMode, in and out.
// Raid Briefings (quests on create_raid_plan and edit_raid_plan, a boss filter on get_map_details) add under 0.5 KB.
// 68 KB with the five quest tools (about 6 KB; list_quests and get_quest also signed out) and
// set_allow_copy and duplicate_raid_plan (about 2 KB), plus neededByYou, kind and quests, and bossElsewhere.
// 70 KB with create_raid_plan's auto route block, optimize_build's balanced goal, optic and suppressed,
// and part categories on get_slot_options and modify_build (about 1 KB together; signed out too).
// The budget is for a signed-in caller, who gets the full list; a signed-out caller (only where
// MCP sign-in is off) gets it without the tools and fields that need an account.
const TOOL_LIST_BUDGET_BYTES = 70_000;
const SIGNED_OUT_BUDGET_BYTES = 50_000;
const TOOL_BUDGET_BYTES = 4_500;

afterEach(() => {
  vi.unstubAllEnvs();
});

async function listTools(signedIn = true) {
  vi.stubEnv("DEV_AUTH", "1");
  const response = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(signedIn ? { Authorization: "Bearer dev:tester" } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
  );
  const text = await response.text();
  return { bytes: new TextEncoder().encode(text).length, tools: JSON.parse(text).result.tools as Record<string, unknown>[] };
}

it("keeps tools/list within its size budget", async () => {
  const { bytes, tools } = await listTools();
  const sizes = Object.fromEntries(tools.map((tool) => [tool.name, JSON.stringify(tool).length]));
  expect(bytes, JSON.stringify(sizes)).toBeLessThanOrEqual(TOOL_LIST_BUDGET_BYTES);
  for (const [name, size] of Object.entries(sizes)) expect(size, name).toBeLessThanOrEqual(TOOL_BUDGET_BYTES);
  const signedOut = await listTools(false);
  expect(signedOut.bytes).toBeLessThanOrEqual(SIGNED_OUT_BUDGET_BYTES);
});

it("publishes self-contained schemas that every client can read", async () => {
  const tools = [...(await listTools()).tools, ...(await listTools(false)).tools];
  const json = JSON.stringify(tools);
  // Several clients fail to resolve references in tool schemas, so shapes are inlined.
  expect(json).not.toMatch(/"\$ref"|"\$defs"|"definitions"/);
  for (const tool of tools) {
    const output = tool.outputSchema as { type: string; properties: Record<string, unknown>; required: string[] };
    expect(output.type, `${tool.name}`).toBe("object");
    expect(Object.keys(output.properties).length, `${tool.name}`).toBeGreaterThan(0);
    for (const field of output.required ?? []) expect(output.properties, `${tool.name}.${field}`).toHaveProperty(field);
  }
});
