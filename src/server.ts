import { env, WorkerEntrypoint } from "cloudflare:workers";
import handler from "@tanstack/react-start/server-entry";
import { installWorkerPlatform, withExecutionContext } from "@/app/lib/server/worker-platform";
import { withSecurityHeaders } from "@/app/lib/security/apply";
import { servePage } from "@/app/lib/server/page-cache";
import { serveThroughSharedCache, usesSharedCache, type CachedEntrypoint } from "@/app/lib/server/worker-cache";
import { endpointFor, isShareImage } from "@/app/lib/server/endpoints";
import { handleMcpRequest } from "@/app/lib/mcp/http";
import { DATA_ASSET_PREFIX } from "@/app/lib/server/data-asset-prefix";
import { PVE_ROUTE_PREFIX } from "@/app/lib/game-mode-routes";
import { legacyRedirect } from "@/app/lib/server/legacy-redirects";
import { sharingSocketEndpoint } from "@/app/lib/sharing/server/router";
import { priceSocketEndpoint } from "@/app/lib/prices/live-route";

export { UserDO } from "@/app/lib/durable/user-do";
export { PlanDO } from "@/app/lib/durable/plan-do";
export { LinkDO } from "@/app/lib/durable/link-do";
export { ModerationDO } from "@/app/lib/durable/moderation-do";
export { UsageSaltDO } from "@/app/lib/usage/salt-do";
export { DataRefreshDO } from "@/app/lib/durable/data-refresh-do";
export { KnightFeedbackDO } from "@/app/lib/durable/knight-feedback-do";

installWorkerPlatform(env);

const MCP_PATH = "/api/mcp";
/** TanStack Start's server functions (its default `serverFns.base`). */
const SERVER_FN_PREFIX = "/_serverFn/";

/**
 * Every request the static assets don't answer. Order: the private data snapshot, the old PVE copy
 * URLs, the MCP endpoint, then the other endpoints (src/app/lib/server/endpoints.ts) and TanStack
 * Start's pages and server functions, cached at the edge where they say so and given the site's
 * security headers.
 */
async function fetchHandler(request: Request, _env: Env, ctx: ExecutionContext): Promise<Response> {
  installWorkerPlatform(env, request);
  const url = new URL(request.url);

  if (url.pathname === DATA_ASSET_PREFIX || url.pathname.startsWith(`${DATA_ASSET_PREFIX}/`)) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  // The PVE copies used to have their own URLs; they always redirected to the real page.
  if (url.pathname === PVE_ROUTE_PREFIX || url.pathname.startsWith(`${PVE_ROUTE_PREFIX}/`)) {
    const target = new URL(url);
    target.pathname = url.pathname.slice(PVE_ROUTE_PREFIX.length) || "/";
    return withSecurityHeaders(request, Response.redirect(target.href, 308));
  }

  // The old /raid-planner pages (the interactive maps) moved to /maps.
  const moved = legacyRedirect(url);
  if (moved) return withSecurityHeaders(request, Response.redirect(moved, 308));

  if (url.pathname === MCP_PATH) return handleMcpRequest(request);

  // Live sockets (plans, the library change feed, prices) go straight to their Durable Object.
  const socket = sharingSocketEndpoint(request) ?? priceSocketEndpoint(request);
  if (socket) return socket(request);

  // The shared cache's routes go through the cached entrypoint (worker-cache.ts). ctx.exports is
  // missing only outside the Workers runtime.
  const cached = (ctx as ExecutionContext & { exports?: { CachedPages?: CachedEntrypoint } }).exports?.CachedPages;
  if (cached && usesSharedCache(request)) return withSecurityHeaders(request, await serveThroughSharedCache(request, cached));

  const endpoint = endpointFor(request);
  // Pages and share images read no query on the server, so their cache keys keep only what the browser reads.
  const page = endpoint ? isShareImage(url.pathname) : !url.pathname.startsWith(SERVER_FN_PREFIX);
  const response = await servePage(request, ctx, render, { page });
  return withSecurityHeaders(request, response);
}

/** A page or endpoint, rendered: one of the endpoints (endpoints.ts), else TanStack Start. */
function render(request: Request): Promise<Response> {
  const endpoint = endpointFor(request);
  return Promise.resolve(endpoint ? endpoint(request) : handler.fetch(request));
}

/**
 * The shared cache's entrypoint: Workers Caching keeps its responses (wrangler.jsonc, `exports`),
 * under the key the handler above passes as cf.cacheKey. It renders through the page cache and says
 * how long the shared cache may keep each response (see worker-cache.ts). Only the handler above
 * calls it, through ctx.exports; it has no route of its own.
 */
export class CachedPages extends WorkerEntrypoint<Env> {
  override fetch(request: Request): Promise<Response> {
    const ctx = this.ctx;
    return withExecutionContext(ctx, () => {
      installWorkerPlatform(env, request);
      return servePage(request, ctx, render, { page: true, sharedCache: true });
    });
  }
}

export default {
  fetch: (request, workerEnv, ctx) => withExecutionContext(ctx, () => fetchHandler(request, workerEnv, ctx)),
} satisfies ExportedHandler<Env>;
