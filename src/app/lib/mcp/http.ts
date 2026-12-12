import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { clientIp, crossIsolateLimit } from "@/app/lib/api/rate-limit";
import {
  RequestBodyBusyError,
  RequestBodyTooLargeError,
  readBodyWithLimit,
} from "@/app/lib/api/request-body";
import { releaseOperationSlot, tryAcquireOperationSlot } from "@/app/lib/api/tarkov-server";
import { SITE_ORIGIN } from "@/app/lib/site";
import {
  identifyCaller,
  isChatGptRequest,
  mcpAuthConfig,
  OAUTH_SECURITY_SCHEMES,
  signInRequiredButMissing,
  signInToolResult,
  wwwAuthenticate,
  type ChallengeReason,
  type McpAuthConfig,
} from "./auth";
import type { RequestBudget } from "@/app/lib/api/rate-limit";
import { chargeMcpBudget, type Payer } from "./budget";
import { MCP_TOOL_DEADLINE_MS, signalWithDeadline, type ToolContext } from "./context";
import { createEftMcpServer } from "./server";
import { requestCountry, requestIdentity } from "@/app/lib/usage/record";

export interface McpHttpLimits {
  /** Two maximum-length share links (compare_builds) fit with room to spare. */
  maxRequestBytes: number;
  /** Tools stop at this deadline and return an error result the model can act on. */
  toolDeadlineMs: number;
  /**
   * Tool calls running at once in this isolate, which leaves most of its operation pool for the
   * website. Rate limits, not this cap, bound the service as a whole.
   */
  maxConcurrentToolCalls: number;
}

export const DEFAULT_MCP_LIMITS: McpHttpLimits = {
  maxRequestBytes: 1024 * 1024,
  toolDeadlineMs: MCP_TOOL_DEADLINE_MS,
  maxConcurrentToolCalls: 6,
};

// Rate-limit tokens per request: tool calls cost more than handshakes and lists, and the
// tools that run the optimiser cost most. The base cost is a binary fraction so that the two
// charges of a tool call add up exactly.
const BASE_COST = 0.25;
const TOOL_CALL_COST = 1;
const TOOL_COSTS: Record<string, number> = { optimize_build: 3, modify_build: 2 };

let activeToolCalls = 0;

const BASE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Vary: "Origin",
};

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

const AUTH_CORS_HEADERS: Record<string, string> = {
  ...CORS_HEADERS,
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Authorization",
  "Access-Control-Expose-Headers": "Mcp-Protocol-Version, WWW-Authenticate",
};

interface JsonRpcMessage {
  method?: unknown;
  id?: unknown;
  params?: { name?: unknown; _meta?: unknown };
}

export const MCP_ROUTE = "/api/mcp";

/** What each request's server is built with; carried to the factory in the request's AuthInfo. */
interface EftAuthExtra extends Record<string, unknown> {
  toolContext: ToolContext;
  securitySchemes?: readonly object[];
}

/**
 * Cloudflare's stateless MCP handler (Agents SDK, MCP SDK v2): a fresh server for every request,
 * serving 2026-07-28 clients and 2025-era Streamable HTTP clients from this one route. Origins are
 * checked here before it runs (see corsHeaders), so its own Origin check is handed to us, and its
 * CORS headers are replaced with ours.
 */
const mcpHandler = createMcpHandler(
  ({ authInfo }) => {
    const extra = authInfo?.extra as EftAuthExtra | undefined;
    if (!extra) throw new Error("MCP request reached the server without its context.");
    return createEftMcpServer(extra.toolContext, { securitySchemes: extra.securitySchemes });
  },
  {
    route: MCP_ROUTE,
    legacy: "stateless",
    responseMode: "json",
    allowedOriginHostnames: "*",
    corsOptions: false,
    onerror: (error) => console.error("MCP handler error", error),
  }
);

/** Every request to /api/mcp. */
export async function handleMcpRequest(request: Request, limits: McpHttpLimits = DEFAULT_MCP_LIMITS): Promise<Response> {
  // The old Vercel firewall rule: at most 600 requests a minute per client IP, before anything else.
  const ipLimited = await crossIsolateLimit(request, "mcp");
  if (ipLimited) {
    return jsonRpcError(corsHeaders(request, mcpAuthConfig()) ?? {}, 429, -32000, "Too many requests.", {
      "Retry-After": String(ipLimited.retryAfterSeconds),
    });
  }
  switch (request.method) {
    case "POST":
      return handleMcpPost(request, limits);
    case "OPTIONS":
      return mcpPreflight(request);
    default:
      return mcpMethodNotAllowed(request);
  }
}

export async function handleMcpPost(request: Request, limits: McpHttpLimits = DEFAULT_MCP_LIMITS) {
  const auth = mcpAuthConfig();
  const cors = corsHeaders(request, auth);
  if (!cors) return jsonRpcError(null, 403, -32000, "Requests from this origin are not allowed.");

  if (signInRequiredButMissing(auth)) {
    logMissingSignIn();
    return jsonRpcError(cors, 503, -32000, "The AI tools are unavailable right now. Try again later.");
  }

  const caller = await identifyCaller(request, auth);
  if (caller.kind === "unverifiable") {
    return jsonRpcError(cors, 503, -32000, "Sign-in can't be checked right now. Try again shortly.", { "Retry-After": "5" });
  }
  // Every request needs a valid token. Challenges aren't rate limited: they are what makes
  // clients sign in or refresh.
  if (auth && caller.kind !== "user") {
    const reason = caller.kind === "invalid" ? "invalid_token" : "sign_in";
    return authChallenge(request, auth, cors, reason, await readMessageIfPossible(request, limits, cors));
  }
  const payer: Payer = caller.kind === "user" ? caller : { kind: "anonymous", ip: clientIp(request) };
  const limited = (budget: RequestBudget) =>
    jsonRpcError(cors, 429, -32000, "Too many requests.", { "Retry-After": String(budget.retryAfterSeconds) });

  // Charge the base cost before reading the body so over-budget clients can't keep reads busy;
  // a tool call that can't pay the rest gets the base cost back.
  const base = await chargeMcpBudget(payer, BASE_COST);
  if (!base.allowed) return limited(base);
  const message = await readMessage(request, limits, cors);
  if (message instanceof Response) return message;
  const isToolCall = message.method === "tools/call";
  if (isToolCall) {
    const toolName = typeof message.params?.name === "string" ? message.params.name : "";
    const tool = await chargeMcpBudget(payer, (TOOL_COSTS[toolName] ?? TOOL_CALL_COST) - BASE_COST, BASE_COST);
    if (!tool.allowed) return limited(tool);
  }

  // A stateless server has nothing to do with a notification.
  if (typeof message.method === "string" && !("id" in message)) {
    return new Response(null, { status: 202, headers: { ...BASE_HEADERS, ...cors } });
  }
  if (isToolCall && !acquireSlot(limits)) return busy(cors);

  const requestId = crypto.randomUUID().slice(0, 8);
  const toolContext: ToolContext = {
    origin: linkOrigin(request),
    signal: signalWithDeadline(request.signal, limits.toolDeadlineMs),
    requestId,
    userId: payer.kind === "user" ? payer.subject : undefined,
    client: clientName(request, message),
    usage: {
      country: requestCountry(request),
      identity: requestIdentity(request, clientIp(request), payer.kind === "user" ? payer.subject : undefined),
    },
  };
  const authInfo: AuthInfo = {
    token: "",
    clientId: "eft-toolset",
    scopes: [],
    extra: { toolContext, securitySchemes: auth ? OAUTH_SECURITY_SCHEMES : undefined } satisfies EftAuthExtra,
  };
  let released = !isToolCall;
  const release = () => {
    if (released) return;
    released = true;
    releaseSlot();
  };
  try {
    // The body was read and checked above; the handler gets it parsed, with the request's headers.
    // Its DNS-rebinding guard reads Host for localhost URLs, which a request built in code may lack.
    const headers = new Headers(request.headers);
    if (!headers.has("host")) headers.set("host", new URL(request.url).host);
    const forwarded = new Request(request.url, { method: "POST", headers, signal: request.signal });
    const response = await mcpHandler.fetch(forwarded, { authInfo, parsedBody: message });
    const responseHeaders = new Headers(response.headers);
    for (const [key, value] of Object.entries({ ...BASE_HEADERS, ...cors })) responseHeaders.set(key, value);
    // Streamed (SSE) answers finish after this returns: the tool slot is held until the body ends.
    const body = response.body && isToolCall ? releaseWhenDone(response.body, release) : response.body;
    if (!body) release();
    if (response.status >= 500) console.error(`MCP request ${requestId} failed with ${response.status}`);
    return new Response(body, { status: response.status, headers: responseHeaders });
  } catch (error) {
    release();
    console.error(`MCP request ${requestId} failed`, error);
    const id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
    return jsonRpcError(cors, 500, -32603, `Internal error. Reference: ${requestId}.`, {}, id);
  }
}

function releaseWhenDone(body: ReadableStream<Uint8Array>, release: () => void) {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          release();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        release();
        controller.error(error);
      }
    },
    async cancel(reason) {
      release();
      await reader.cancel(reason).catch(() => undefined);
    },
  });
}

/** ChatGPT tool calls get a tool result with mcp/www_authenticate; everyone else gets the spec 401. */
function authChallenge(
  request: Request,
  auth: McpAuthConfig,
  cors: Record<string, string>,
  reason: ChallengeReason,
  message: JsonRpcMessage | null
) {
  const id = typeof message?.id === "string" || typeof message?.id === "number" ? message.id : null;
  if (message?.method === "tools/call" && id !== null && isChatGptRequest(request, message.params)) {
    return Response.json(
      { jsonrpc: "2.0", id, result: signInToolResult(auth, reason) },
      { headers: { ...BASE_HEADERS, ...cors } }
    );
  }
  const headers = { ...BASE_HEADERS, ...cors, "WWW-Authenticate": wwwAuthenticate(auth, reason) };
  const text = reason === "sign_in" ? "Sign in to use EFT Toolset." : "The access token is expired or invalid.";
  return Response.json({ jsonrpc: "2.0", error: { code: -32000, message: text }, id }, { status: 401, headers });
}

let missingSignInLogged = false;

function logMissingSignIn() {
  if (missingSignInLogged) return;
  missingSignInLogged = true;
  console.error("MCP endpoint is closed: production requires sign-in, but MCP_AUTHKIT_DOMAIN is not set.");
}

async function readMessageIfPossible(request: Request, limits: McpHttpLimits, cors: Record<string, string>) {
  const message = await readMessage(request, limits, cors);
  return message instanceof Response ? null : message;
}

/** The request's single JSON-RPC message, or the response that explains why it can't be read. */
async function readMessage(
  request: Request,
  limits: McpHttpLimits,
  cors: Record<string, string>
): Promise<JsonRpcMessage | Response> {
  let rawBody: string;
  try {
    rawBody = await readBodyWithLimit(request, limits.maxRequestBytes, "mcp");
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      const limit = `${Math.round(limits.maxRequestBytes / 1024)} KiB`;
      return jsonRpcError(cors, 413, -32600, `Request body is larger than ${limit}. Send fewer or shorter share links per call.`);
    }
    if (error instanceof RequestBodyBusyError) return busy(cors);
    return jsonRpcError(cors, 400, -32700, "Request body could not be read.");
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonRpcError(cors, 400, -32700, "Parse error: the body must be JSON-RPC.");
  }
  // MCP dropped JSON-RPC batches in 2025-06-18, and no current client sends them.
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonRpcError(cors, 400, -32600, "Send one JSON-RPC message per request.");
  }
  return body;
}

export function mcpMethodNotAllowed(request: Request) {
  return jsonRpcError(corsHeaders(request, mcpAuthConfig()) ?? {}, 405, -32000, "This MCP server is stateless. Send JSON-RPC messages with POST.", {
    Allow: "POST, OPTIONS",
  });
}

export function mcpPreflight(request: Request) {
  const cors = corsHeaders(request, mcpAuthConfig());
  return new Response(null, { status: cors ? 204 : 403, headers: { ...BASE_HEADERS, ...cors } });
}

function busy(cors: Record<string, string>) {
  return jsonRpcError(cors, 429, -32000, "The service is busy. Try again shortly.", { "Retry-After": "1" });
}

function jsonRpcError(
  cors: Record<string, string> | null,
  status: number,
  code: number,
  message: string,
  extraHeaders: Record<string, string> = {},
  id: string | number | null = null
) {
  return Response.json(
    { jsonrpc: "2.0", error: { code, message }, id },
    { status, headers: { ...BASE_HEADERS, ...cors, ...extraHeaders } }
  );
}

function acquireSlot(limits: McpHttpLimits) {
  if (activeToolCalls >= limits.maxConcurrentToolCalls || !tryAcquireOperationSlot()) return false;
  activeToolCalls += 1;
  return true;
}

function releaseSlot() {
  activeToolCalls -= 1;
  releaseOperationSlot();
}

/**
 * CORS headers for the request, or null when its origin is not allowed. Browsers send
 * Origin; other clients usually don't. Allowed: no Origin, this site, and local development
 * tools such as the MCP Inspector.
 */
function corsHeaders(request: Request, auth: McpAuthConfig | null): Record<string, string> | null {
  const base = auth ? AUTH_CORS_HEADERS : CORS_HEADERS;
  const origin = request.headers.get("origin");
  if (!origin) return base;
  return isAllowedOrigin(origin) ? { ...base, "Access-Control-Allow-Origin": origin } : null;
}

function isAllowedOrigin(origin: string) {
  if (origin === SITE_ORIGIN) return true;
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/**
 * The origin for links in tool results. Production uses the canonical site, so request
 * headers never decide where links point; development uses the request's own origin.
 */
function linkOrigin(request: Request) {
  return process.env.NODE_ENV === "production" ? SITE_ORIGIN : new URL(request.url).origin;
}

/**
 * The client's name, for "Knight · via AI" attribution (§13). Stateless requests don't carry the
 * MCP clientInfo (it is only sent on initialize), so this reads a clientInfo the caller passes in
 * _meta, or else the first product in its User-Agent. Display text only: never trusted for access.
 */
function clientName(request: Request, message: JsonRpcMessage): string | undefined {
  const meta = message.params?._meta as { clientInfo?: { name?: unknown } } | undefined;
  const raw = typeof meta?.clientInfo?.name === "string" ? meta.clientInfo.name : (request.headers.get("user-agent") ?? "").split(/[\s/]/)[0];
  const name = raw.replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, 40);
  return name || undefined;
}
