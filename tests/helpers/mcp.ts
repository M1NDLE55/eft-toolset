import { expect, onTestFinished, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mcpPost as POST } from "../mcp-post";
import { clearTarkovResourceCache } from "@/app/lib/api/tarkov-server";
import { resetRequestBudgets } from "@/app/lib/api/rate-limit";
import { setPlatform } from "@/app/lib/server/platform";
import { ERROR_META_KEY } from "@/app/lib/mcp/context";
import { durableEnv } from "./durable-env";

export function setupMcp(fixtures: Record<string, unknown>) {
  onTestFinished(() => {
    setPlatform();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  clearTarkovResourceCache();
  resetRequestBudgets();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const resource = new URL(String(input)).pathname.split("/").pop()!;
    const fixture = fixtures[resource];
    if (!fixture) return new Response("missing", { status: 404 });
    return new Response(JSON.stringify(fixture), { status: 200 });
  });
  const durable = durableEnv();
  setPlatform({ durable: durable.env as never });
  return durable;
}

/** An MCP client on the real route: signed in as a local test user ("Bearer dev:<name>", development only), or signed out. */
export async function agent(name?: string) {
  vi.stubEnv("DEV_AUTH", "1");
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
    fetch: (async (url: string | URL, init?: RequestInit) => POST(new Request(url, init))) as typeof fetch,
    requestInit: { headers: { ...(name ? { Authorization: `Bearer dev:${name}` } : {}), "User-Agent": "Knight/1.0" } },
  });
  const client = new Client({ name: "Knight", version: "1" });
  await client.connect(transport);
  onTestFinished(() => client.close());
  return {
    client,
    async call<T = Record<string, unknown>>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
      const result = await client.callTool({ name: tool, arguments: args });
      if (result.isError) throw new Error((result.content as { text: string }[])[0].text);
      return result.structuredContent as T;
    },
    async fail(tool: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name: tool, arguments: args });
      expect(result.isError, `${tool} should fail`).toBe(true);
      return { message: (result.content as { text: string }[])[0].text, error: (result._meta as Record<string, { code: string }> | undefined)?.[ERROR_META_KEY] };
    },
  };
}
