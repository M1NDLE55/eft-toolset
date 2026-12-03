// @vitest-environment node
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { mcpPost as POST } from "./mcp-post";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { MCP_TOOL_NAMES, SIGN_IN_TOOL_NAMES } from "@/app/lib/mcp/catalog";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { createTarkovFixtures } from "./fixtures/tarkov";
import { writeFixtureSnapshot } from "./fixtures/wiki";

beforeAll(() => setWikiSnapshotDirectory(writeFixtureSnapshot()));

beforeEach(() => {
  clearTarkovResourceCache();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  const fixtures = createTarkovFixtures();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const resource = new URL(String(input)).pathname.split("/").pop()!;
    const fixture = (fixtures as Record<string, unknown>)[resource];
    if (!fixture) return new Response("missing", { status: 404 });
    return new Response(JSON.stringify(fixture), { status: 200 });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function connect(headers: Record<string, string> = {}) {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (async (url: string | URL, init?: RequestInit) => POST(new Request(url, init))) as typeof fetch,
    requestInit: { headers },
  });
  const client = new Client({ name: "t", version: "1" });
  await client.connect(transport);
  return client;
}

it("lists every tool to a signed-in client, and only those that work signed out to a signed-out one", async () => {
  vi.stubEnv("DEV_AUTH", "1");
  const user = await connect({ Authorization: "Bearer dev:knight" });
  const all = await user.listTools();
  expect(all.tools.map((tool) => tool.name).toSorted()).toEqual(MCP_TOOL_NAMES.toSorted());
  expect(user.getInstructions()).toContain("savedBuildId");
  const optimize = all.tools.find((tool) => tool.name === "optimize_build")!;
  expect(Object.keys(optimize.inputSchema.properties!)).toContain("saveTo");
  expect(Object.keys((optimize.inputSchema.properties!.build as { properties: object }).properties)).toContain("savedBuildId");
  await user.close();

  const anonymous = await connect();
  const listed = (await anonymous.listTools()).tools;
  expect(listed.map((tool) => tool.name).toSorted()).toEqual(MCP_TOOL_NAMES.filter((name) => !SIGN_IN_TOOL_NAMES.has(name)).toSorted());
  expect(listed.map((tool) => tool.name)).toContain("open_link");
  // No account-only field is offered anywhere, nor described in the instructions.
  const text = JSON.stringify(listed);
  for (const field of ['"savedBuildId"', '"saveTo"', '"save"', '"saved"', '"planId"']) expect(text).not.toContain(field);
  expect(anonymous.getInstructions()).not.toMatch(/savedBuildId|saveTo|list_library/);
  expect(anonymous.getInstructions()).toContain("open_link");
  // Hiding is listing only: a hidden field still validates and answers as before.
  const saved = await anonymous.callTool({ name: "evaluate_build", arguments: { build: { weapon: "weapon" }, saveTo: { id: "x" } } });
  expect(saved.isError).toBe(true);
  expect(JSON.stringify(saved.content)).not.toContain("Input validation error");
  await anonymous.close();
});

it("serves every tool to the SDK client, whose output validation accepts each result", async () => {
  const client = await connect();
  const tools = await client.listTools();
  const calls: [string, Record<string, unknown>][] = [
    ["search_items", { query: "rifle" }],
    ["get_item", { item: "Test Rifle" }],
    ["get_item_prices", { items: ["Test Rifle"] }],
    ["list_weapons", {}],
    ["get_weapon", { weapon: "weapon" }],
    ["get_slot_options", { build: { weapon: "weapon" }, slotPath: ["slot"] }],
    ["evaluate_build", { build: { weapon: "weapon", parts: [{ slotPath: ["slot"], item: "mod" }], ammo: "ammo" } }],
    ["get_ammo_options", { build: { weapon: "weapon" } }],
    ["evaluate_build", { build: { weapon: "weapon", preset: "default" }, includeShoppingList: true }],
    ["modify_build", { build: { weapon: "weapon" }, changes: [{ action: "fill_required" }] }],
    ["optimize_build", { build: { weapon: "weapon" }, goal: "recoil" }],
    ["compare_builds", { left: { weapon: "weapon" }, right: { weapon: "weapon", preset: "default" } }],
    ["list_maps", {}],
    ["get_map_details", { map: "factory" }],
    ["create_raid_plan", { map: "factory", name: "x", route: [{ place: "Gate" }] }],
    ["create_import_link", { itemGroups: [{ name: "a", items: ["Test Rifle"] }] }],
    ["get_wiki_page", { page: "Tagilla" }],
    // Optional output branches.
    ["get_item", { item: "Test Rifle", include: ["tasks", "barters", "crafts"] }],
    ["get_item", { item: "rifle", include: [] }],
    ["search_items", { caliber: "5.56", compact: true, limit: 100 }],
    ["search_items", { query: "rilfe", category: "gun" }],
    ["create_import_link", { itemGroups: [{ name: "b", items: ["rilfe", "zzzz qqqq"] }] }],
    ["get_item_prices", { items: ["Test Rifle", { item: "Test Mod", count: 3 }, "zzzz qqqq"], includeDiscordText: true, sortBy: "perSlot" }],
    ["get_map_details", { map: "factory", sections: ["spawns", "locks", "lootContainers"], lootContainerTypes: ["safe"] }],
    ["evaluate_build", { build: { weapon: "weapon", preset: "default", ammo: "Test Ammo" }, includeDiscordText: true }],
    ["optimize_build", { build: { weapon: "weapon" }, goal: "ergonomics", budgetRUB: 1 }],
    ["modify_build", { build: { weapon: "weapon" }, changes: [{ action: "set_ammo", item: "Test Ammo" }, { action: "clear_ammo" }] }],
    ["get_ammo_options", { build: { weapon: "weapon", preset: "default" }, sortBy: "price", limit: 1 }],
    ["get_wiki_page", { page: "customs extracts" }],
    ["get_wiki_page", { page: "Chemical Part 2", sections: ["Guide", "nope"] }],
    ["get_wiki_page", { page: "Labs" }],
    ["get_wiki_page", { page: "Hideout" }],
    ["create_raid_plan", { map: "factory", name: "y", layers: ["extracts:pmc", "nope"], notes: [{ at: { x: 1, z: 2 }, title: "n" }] }],
  ];
  // tools/list publishes compact schemas while the server validates with the full ones, so
  // every input the server accepts must also pass the schema a client sees.
  const validator = new AjvJsonSchemaValidator();
  const inputSchemas = new Map(tools.tools.map((tool) => [tool.name, validator.getValidator(tool.inputSchema)]));
  for (const [name, args] of calls) {
    const check = inputSchemas.get(name)!(args);
    expect(check.valid, `${name}: ${check.errorMessage}`).toBe(true);
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content)}`);
    expect(result.structuredContent, name).toBeTruthy();
  }
  const plan = await client.callTool({ name: "create_raid_plan", arguments: { map: "factory", name: "x" } });
  const link = (plan.structuredContent as { shareLink: string }).shareLink;
  const read = await client.callTool({ name: "read_raid_plan", arguments: { link } });
  expect(read.isError).toBeFalsy();
  await client.close();
});
