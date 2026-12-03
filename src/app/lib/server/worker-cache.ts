import { GAME_MODE_COOKIE } from "@/components/game-mode/mode";
import { cacheResultOf, gameModeOf, logPageCache, SHARED_CACHE_CONTROL_HEADER, type CacheResult } from "./page-cache";
import { normalisePageUrl } from "./page-query";

/**
 * The shared cache: Cloudflare's Workers Caching, in front of the `CachedPages` entrypoint
 * (src/server.ts), tiered across data centres, where the page cache (page-cache.ts) is one data
 * centre's. The Worker's own handler stays uncached and calls the entrypoint for the routes below,
 * with the cache key it builds here. Workers Caching keys on the path and query only, never on
 * cookies, so the key names the game mode itself: PVP and PVE never share an entry.
 *
 * The entrypoint renders through the page cache as before, so a miss here can still be a hit there,
 * and says how long this cache may keep each response in Cloudflare-CDN-Cache-Control (page-cache.ts):
 * only 200s, a page's permanent redirects and 404s, never one that sets a cookie.
 *
 * It never sees who is asking: the request it gets carries no cookie but the game mode and no
 * Authorization header, so nothing signed-in or personal can be rendered into a shared copy.
 *
 * Entries are kept per Worker version (no cross_version_cache): an older deployment's HTML names
 * script chunks that the new deployment no longer serves, so each deploy starts empty, as the page
 * cache does, and needs no purge.
 */

/**
 * The routes served through the shared cache. A pilot: item pages and the quest share images, the
 * long tail crawlers walk. Another page route can join once its HTML is shown to depend only on the
 * game mode and the query parameters page-query.ts keeps.
 */
const SHARED_CACHE_ROUTES: readonly RegExp[] = [/^\/item\/[^/]+\/?$/, /^\/quests\/[^/]+\/(?:opengraph|twitter)-image$/];

/** The cached entrypoint, as `ctx.exports.CachedPages`. */
export interface CachedEntrypoint {
  fetch(request: Request, init?: RequestInit & { cf?: { cacheKey?: string } }): Promise<Response>;
}

/** Whether the request goes through the shared cache: a GET (not a socket) for one of its routes. */
export function usesSharedCache(request: Request): boolean {
  if (request.method !== "GET" || request.headers.has("Upgrade")) return false;
  const { pathname } = new URL(request.url);
  return SHARED_CACHE_ROUTES.some((route) => route.test(pathname));
}

/** The shared cache key: the game mode, the path, and only the query parameters the page reads. */
export function sharedCacheKey(request: Request): string {
  const url = normalisePageUrl(new URL(request.url));
  return `/${gameModeOf(request)}${url.pathname}${url.search}`;
}

/**
 * The request the cached entrypoint renders: the page's URL with only the query it reads, and of the
 * visitor's cookies only the game mode; no session, no Authorization.
 */
export function sharedCacheRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  headers.delete("Authorization");
  headers.set("Cookie", `${GAME_MODE_COOKIE}=${gameModeOf(request)}`);
  // "manual": a fetch follows redirects by default, which would answer an item's old name link with
  // its page instead of the 308.
  return new Request(normalisePageUrl(new URL(request.url)), { method: "GET", headers, redirect: "manual" });
}

/** Workers Caching's answer, from the CF-Cache-Status it adds, as the page cache's results. */
function sharedResult(status: string | null): CacheResult | null {
  switch (status?.toUpperCase()) {
    case "HIT":
    case "REVALIDATED":
      return "HIT";
    case "STALE":
    case "UPDATING":
      return "STALE";
    case "MISS":
    case "EXPIRED":
      return "MISS";
    case "BYPASS":
    case "DYNAMIC":
      return "BYPASS";
    default:
      return null;
  }
}

/**
 * Serves the request through the shared cache. X-EFT-Cache says how the shared cache answered, or,
 * when it rendered, how the page cache did; the log line has both.
 */
export async function serveThroughSharedCache(request: Request, cached: CachedEntrypoint): Promise<Response> {
  const response = await cached.fetch(sharedCacheRequest(request), { cf: { cacheKey: sharedCacheKey(request) } });
  const sharedStatus = response.headers.get("CF-Cache-Status");
  const shared = sharedResult(sharedStatus);
  const pageCache = cacheResultOf(response);
  // A copy the shared cache kept carries the page cache's answer from when it was rendered.
  const result = shared === "HIT" || shared === "STALE" ? shared : pageCache;
  const headers = new Headers(response.headers);
  if (headers.has("X-EFT-Cache") || shared) headers.set("X-EFT-Cache", result);
  // Cloudflare strips it on the way out; without Workers Caching (wrangler dev) it's stripped here.
  headers.delete(SHARED_CACHE_CONTROL_HEADER);
  logPageCache(request, true, result, response.status, { layer: "shared", shared: sharedStatus?.toUpperCase().slice(0, 16) ?? null, pageCache });
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
