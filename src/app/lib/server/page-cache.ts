import { GAME_MODE_COOKIE, isGameMode, type GameMode } from "@/components/game-mode/mode";
import { EDGE_TTL, EDGE_TTL_HEADER } from "./edge-cache";
import { normalisePageUrl } from "./page-query";

/**
 * The edge cache, replacing the old site's ISR and Vercel's CDN. A GET response is kept in the data
 * centre's Cache API when it says how long:
 * - pages, server-function reads and other endpoints with `X-EFT-Edge-TTL: <seconds>` (see
 *   edge-cache.ts), served stale for up to a week while they render again, as ISR did. A page's
 *   permanent redirect is kept for a week, and its 404 for at most ten minutes, never stale;
 * - API responses with `Cache-Control: public, s-maxage=<n>, stale-while-revalidate=<m>`, exactly
 *   as a CDN would keep them.
 * Entries are keyed by the deployment, the visitor's game mode cookie and the URL: for a page, with
 * only the query parameters it reads (page-query.ts), and the page renders from that same URL. A
 * stale entry is served while a fresh copy is made in the background; if that fails the old copy
 * stays. Only 200s, a page's permanent redirects and 404s are stored, and never with Set-Cookie.
 *
 * Each GET is logged with how the cache answered (see logPageCache), for Workers Observability.
 */

const RENDERED_AT_HEADER = "X-EFT-Rendered-At";
const STALE_HEADER = "X-EFT-Stale-Seconds";
/** How long a stale page may still be served while it renders again. */
const PAGE_STALE_SECONDS = 7 * 24 * 60 * 60;
/** Identifies this deployment, so a new one never serves the previous one's pages. */
const DEPLOYMENT = import.meta.env.EFT_BUILD_ID ?? "dev";
const CACHE_ORIGIN = "https://page-cache.eft-toolset.internal";

const revalidating = new Set<string>();

export type CacheResult = "HIT" | "STALE" | "MISS" | "BYPASS";

interface Lifetime {
  /** Fresh for this long. */
  ttl: number;
  /** Then served stale, while refreshed, for this long. */
  stale: number;
  /** Whether the client gets BROWSER_CACHE_CONTROL when the response has no Cache-Control. */
  page: boolean;
}

export interface PageCacheOptions {
  /**
   * A page (or a quest's share image): keyed and rendered with only the query parameters it reads.
   * False for server functions and API endpoints, whose query is their input.
   */
  page: boolean;
  /**
   * Rendering for the shared cache in front of the cached entrypoint (worker-cache.ts): each response
   * also says, in Cloudflare-CDN-Cache-Control, how long that cache may keep it (or no-store), and
   * no log line is written here; the caller logs.
   */
  sharedCache?: boolean;
}

/** The header the shared cache (Workers Caching) reads first and strips before the response leaves Cloudflare. */
export const SHARED_CACHE_CONTROL_HEADER = "Cloudflare-CDN-Cache-Control";

/** The visitor's game mode, by their cookie: PVP without one (crawlers). */
export function gameModeOf(request: Request): GameMode {
  const cookies = request.headers.get("cookie") ?? "";
  const match = new RegExp(`(?:^|;\\s*)${GAME_MODE_COOKIE}=([^;]*)`).exec(cookies);
  return isGameMode(match?.[1]) ? match[1] : "regular";
}

function cacheKey(request: Request) {
  const url = new URL(request.url);
  return new Request(`${CACHE_ORIGIN}/${DEPLOYMENT}/${gameModeOf(request)}${url.pathname}${url.search}`);
}

function directive(cacheControl: string, name: string) {
  const match = new RegExp(`(?:^|,)\\s*${name}=(\\d+)`, "i").exec(cacheControl);
  return match ? Number(match[1]) : null;
}

/** How long the response may be kept, or null when it may not. */
function lifetimeOf(response: Response): Lifetime | null {
  const edge = Number(response.headers.get(EDGE_TTL_HEADER));
  if (Number.isFinite(edge) && edge > 0) return pageLifetime(response.status, edge);
  if (response.status !== 200) return null;
  const cacheControl = response.headers.get("Cache-Control") ?? "";
  if (!/(?:^|,)\s*public\b/i.test(cacheControl) || /no-store|private/i.test(cacheControl)) return null;
  const sMaxAge = directive(cacheControl, "s-maxage");
  if (!sMaxAge) return null;
  return { ttl: sMaxAge, stale: directive(cacheControl, "stale-while-revalidate") ?? 0, page: false };
}

/** A page's lifetime by its status, given the route's edge TTL. */
function pageLifetime(status: number, ttl: number): Lifetime | null {
  if (status === 200) return { ttl, stale: PAGE_STALE_SECONDS, page: true };
  if (status === 301 || status === 308) return { ttl: Math.max(ttl, EDGE_TTL.redirect), stale: PAGE_STALE_SECONDS, page: true };
  if (status === 404) return { ttl: Math.min(ttl, EDGE_TTL.notFound), stale: 0, page: true };
  return null;
}

function storedLifetime(response: Response): Lifetime {
  const lifetime = lifetimeOf(response);
  const stale = Number(response.headers.get(STALE_HEADER));
  return { ttl: lifetime?.ttl ?? 0, stale: Number.isFinite(stale) ? stale : 0, page: lifetime?.page ?? false };
}

/**
 * What a browser may do with a page or server-function read kept at the edge: ask again each time.
 * One URL answers for every game mode (by cookie), so a copy the browser reused, stale-while-revalidate
 * included, could be the mode the visitor just left.
 */
const BROWSER_CACHE_CONTROL = "max-age=0, must-revalidate";

/**
 * The response as the client gets it: the internal headers removed and, for a page kept at the edge,
 * BROWSER_CACHE_CONTROL unless it sets its own. One that sets a cookie is marked private, so no cache
 * after this one keeps it either.
 */
function forClient(response: Response, lifetime: Lifetime | null, result: CacheResult) {
  const headers = new Headers(response.headers);
  headers.delete(EDGE_TTL_HEADER);
  headers.delete(RENDERED_AT_HEADER);
  headers.delete(STALE_HEADER);
  if (!lifetime && setsCookie(response)) headers.set("Cache-Control", "private, no-store");
  else if (lifetime?.page && !headers.has("Cache-Control")) headers.set("Cache-Control", BROWSER_CACHE_CONTROL);
  if (lifetime) headers.set("X-EFT-Cache", result);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const ORIGINAL_CACHE_CONTROL_HEADER = "X-EFT-Original-Cache-Control";

async function store(cache: Cache, key: Request, response: Response, lifetime: Lifetime) {
  const headers = new Headers(response.headers);
  headers.set(RENDERED_AT_HEADER, String(Date.now()));
  headers.set(STALE_HEADER, String(lifetime.stale));
  // The Cache API keys its own expiry on Cache-Control: it drops the entry once it can't be served
  // even stale. What the response said is kept apart and restored when it is served.
  headers.set(ORIGINAL_CACHE_CONTROL_HEADER, response.headers.get("Cache-Control") ?? "");
  headers.set("Cache-Control", `public, max-age=${lifetime.ttl + lifetime.stale}`);
  await cache.put(key, new Response(response.body, { status: response.status, headers }));
}

/** A stored entry with the headers the origin sent, none of the cache's own. */
function restore(cached: Response) {
  const headers = new Headers(cached.headers);
  const original = headers.get(ORIGINAL_CACHE_CONTROL_HEADER);
  if (original) headers.set("Cache-Control", original);
  else headers.delete("Cache-Control");
  headers.delete(ORIGINAL_CACHE_CONTROL_HEADER);
  headers.delete("CF-Cache-Status");
  return new Response(cached.body, { status: cached.status, headers });
}

function setsCookie(response: Response) {
  return response.headers.has("Set-Cookie");
}

/** The request a page renders from, and is keyed by: its URL with only the query parameters it reads. */
function pageRequest(request: Request): Request {
  const url = new URL(request.url);
  const normalised = normalisePageUrl(url);
  return normalised === url ? request : new Request(normalised, request);
}

/**
 * One structured line per GET, which Workers Observability reads as fields: how the cache answered
 * (HIT, STALE, MISS, or BYPASS for a response it doesn't keep), the status, the kind of route, its
 * first path segment with any further segments as `*` (`/item/*`), and the game mode. Nothing that
 * identifies a visitor: no full path, query, address or user agent.
 */
export function logPageCache(request: Request, page: boolean, cache: CacheResult, status: number, extra: Record<string, string | null> = {}) {
  const { pathname } = new URL(request.url);
  const [first = "", ...rest] = pathname.split("/").filter(Boolean);
  const kind = page ? "page" : pathname.startsWith("/_serverFn/") ? "server-fn" : pathname.startsWith("/api/") ? "api" : "other";
  const route = `/${first.slice(0, 40)}${"/*".repeat(Math.min(rest.length, 3))}`;
  console.info(JSON.stringify({ event: "page_cache", cache, status, kind, route, mode: gameModeOf(request), ...extra }));
}

export async function servePage(
  request: Request,
  ctx: ExecutionContext,
  render: (request: Request) => Promise<Response>,
  { page, sharedCache = false }: PageCacheOptions = { page: false }
): Promise<Response> {
  // The dev server always renders afresh.
  if (request.method !== "GET" || import.meta.env.DEV || typeof caches === "undefined") {
    const response = await render(request);
    return sharedCache ? withSharedCacheControl(response, null) : response;
  }
  const answer = await serveFromCache(page ? pageRequest(request) : request, ctx, render);
  if (sharedCache) return withSharedCacheControl(answer.response, answer.sharedFor);
  logPageCache(request, page, cacheResultOf(answer.response), answer.response.status);
  return answer.response;
}

/** How the cache answered, by the response's X-EFT-Cache: BYPASS without one. */
export function cacheResultOf(response: Response): CacheResult {
  return (response.headers.get("X-EFT-Cache") as CacheResult | null) ?? "BYPASS";
}

/**
 * What the shared cache may do with a response: keep it fresh for `fresh` seconds and then serve it
 * stale for `stale` while it renders again (or when that fails); null for not at all. max-age, not
 * s-maxage, which would turn stale serving off. A 404 is never served stale.
 */
interface SharedFor {
  fresh: number;
  stale: number;
}

function withSharedCacheControl(response: Response, sharedFor: SharedFor | null): Response {
  const value =
    !sharedFor || sharedFor.fresh <= 0
      ? "no-store"
      : `max-age=${sharedFor.fresh}, stale-while-revalidate=${sharedFor.stale}, stale-if-error=${sharedFor.stale}`;
  // A copy: a response's own headers can be immutable (Response.redirect).
  const headers = new Headers(response.headers);
  headers.set(SHARED_CACHE_CONTROL_HEADER, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

interface Answer {
  response: Response;
  /** How long the shared cache may keep it: only a copy fresh in this cache, never a stale one. */
  sharedFor: SharedFor | null;
}

async function serveFromCache(
  request: Request,
  ctx: ExecutionContext,
  render: (request: Request) => Promise<Response>
): Promise<Answer> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = cacheKey(request);
  const cached = await cache.match(key);
  if (cached) {
    const renderedAt = Number(cached.headers.get(RENDERED_AT_HEADER));
    const origin = restore(cached);
    const lifetime = storedLifetime(origin);
    const age = (Date.now() - renderedAt) / 1000;
    if (age < lifetime.ttl) {
      return { response: forClient(origin, lifetime, "HIT"), sharedFor: { fresh: Math.floor(lifetime.ttl - age), stale: lifetime.stale } };
    }
    if (age < lifetime.ttl + lifetime.stale) {
      if (!revalidating.has(key.url)) {
        revalidating.add(key.url);
        ctx.waitUntil(
          (async () => {
            try {
              const fresh = await render(request.clone() as Request);
              const freshLifetime = lifetimeOf(fresh);
              if (freshLifetime && !setsCookie(fresh)) await store(cache, key, fresh, freshLifetime);
              else void fresh.body?.cancel().catch(() => undefined);
            } catch (error) {
              console.warn("A cached response couldn't be refreshed; the old copy stays.", error);
            } finally {
              revalidating.delete(key.url);
            }
          })()
        );
      }
      return { response: forClient(origin, lifetime, "STALE"), sharedFor: null };
    }
  }

  const response = await render(request);
  const lifetime = lifetimeOf(response);
  if (!lifetime) return { response: response.headers.has(EDGE_TTL_HEADER) ? forClient(response, null, "BYPASS") : response, sharedFor: null };
  // Never kept, here or by any cache after this one.
  if (setsCookie(response)) return { response: forClient(response, null, "BYPASS"), sharedFor: null };
  const [forCache, forVisitor] = response.body ? response.body.tee() : [null, null];
  ctx.waitUntil(store(cache, key, new Response(forCache, response), lifetime).catch(() => undefined));
  return { response: forClient(new Response(forVisitor, response), lifetime, "MISS"), sharedFor: { fresh: lifetime.ttl, stale: lifetime.stale } };
}
