// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { servePage, SHARED_CACHE_CONTROL_HEADER } from "@/app/lib/server/page-cache";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";
import {
  serveThroughSharedCache,
  sharedCacheKey,
  sharedCacheRequest,
  usesSharedCache,
  type CachedEntrypoint,
} from "@/app/lib/server/worker-cache";

// Workers Caching can't run in tests (Cloudflare: "Local Vitest tests do not exercise Workers
// Caching"). These check what this code controls: which requests go through it, the key, what the
// cached entrypoint sees, and the Cloudflare-CDN-Cache-Control it answers with, against a stand-in
// that keys on cf.cacheKey alone and keeps a response only as that header allows.

/** The data centre's Cache API in memory, honouring max-age on put (as in edge-cache.test.ts). */
function memoryCache() {
  const entries = new Map<string, { response: Response; expires: number }>();
  return {
    async match(request: Request) {
      const entry = entries.get(request.url);
      if (!entry || entry.expires <= Date.now()) return undefined;
      return new Response(entry.response.clone().body, entry.response);
    },
    async put(request: Request, response: Response) {
      const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control") ?? "")?.[1] ?? 0);
      const body = await response.arrayBuffer();
      entries.set(request.url, { response: new Response(body, response), expires: Date.now() + maxAge * 1000 });
    },
  };
}

/** Workers Caching, as far as these tests need it: keyed on cf.cacheKey, fresh for max-age, never no-store. */
function sharedCacheStandIn(inner: (request: Request) => Promise<Response>) {
  const entries = new Map<string, { body: ArrayBuffer; init: ResponseInit; expires: number }>();
  const seen: Request[] = [];
  const entrypoint: CachedEntrypoint = {
    async fetch(request, init) {
      const key = init?.cf?.cacheKey;
      if (!key) throw new Error("no cache key");
      const entry = entries.get(key);
      if (entry && entry.expires > Date.now()) {
        const headers = new Headers(entry.init.headers);
        headers.set("CF-Cache-Status", "HIT");
        return new Response(entry.body, { ...entry.init, headers });
      }
      seen.push(request);
      const response = await inner(request);
      const control = response.headers.get(SHARED_CACHE_CONTROL_HEADER) ?? "";
      const maxAge = /max-age=(\d+)/.exec(control)?.[1];
      const headers = new Headers(response.headers);
      const body = await response.arrayBuffer();
      if (!/no-store|private/.test(control) && maxAge && !response.headers.has("Set-Cookie")) {
        entries.set(key, { body, init: { status: response.status, headers }, expires: Date.now() + Number(maxAge) * 1000 });
      }
      headers.set("CF-Cache-Status", "MISS");
      return new Response(body, { status: response.status, headers });
    },
  };
  return { entrypoint, entries, seen };
}

let pending: Promise<unknown>[];
const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext;
let logs: Record<string, unknown>[];

beforeEach(() => {
  pending = [];
  logs = [];
  vi.spyOn(console, "info").mockImplementation((line: unknown) => void logs.push(JSON.parse(String(line))));
  vi.stubGlobal("caches", { default: memoryCache() });
  vi.stubEnv("DEV", false);
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const SITE = "https://www.eft-toolset.com";
const PVE = { cookie: "eft-game-mode=pve" };

/** The site with the shared cache in front of a render. */
function site(render: (request: Request) => Promise<Response>) {
  const shared = sharedCacheStandIn((request) => servePage(request, ctx, render, { page: true, sharedCache: true }));
  const get = (path: string, headers: Record<string, string> = {}) =>
    serveThroughSharedCache(new Request(`${SITE}${path}`, { headers }), shared.entrypoint);
  return { ...shared, get };
}

const html = (body: string, seconds: number = EDGE_TTL.items, init: ResponseInit = {}) =>
  new Response(body, { ...init, headers: { "Content-Type": "text/html", ...edgeCacheHeaders(seconds), ...(init.headers as object) } });

describe("which requests use the shared cache", () => {
  it("is item pages and quest share images, on GET, for the pilot", () => {
    const uses = (path: string, init?: RequestInit) => usesSharedCache(new Request(`${SITE}${path}`, init));
    expect(uses("/item/salewa-first-aid-kit")).toBe(true);
    expect(uses("/item/salewa-first-aid-kit?fbclid=1")).toBe(true);
    expect(uses("/quests/debut/opengraph-image")).toBe(true);
    expect(uses("/quests/debut/twitter-image")).toBe(true);
    expect(uses("/item")).toBe(false);
    expect(uses("/quests/debut")).toBe(false);
    expect(uses("/ammo")).toBe(false);
    expect(uses("/_serverFn/abc")).toBe(false);
    expect(uses("/api/tarkov?op=x")).toBe(false);
    expect(uses("/item/salewa-first-aid-kit", { method: "POST" })).toBe(false);
    expect(uses("/item/salewa-first-aid-kit", { headers: { Upgrade: "websocket" } })).toBe(false);
  });
});

describe("the shared cache key", () => {
  const key = (path: string, headers: Record<string, string> = {}) => sharedCacheKey(new Request(`${SITE}${path}`, { headers }));

  it("names the game mode, with PVP for a visitor without the cookie (crawlers)", () => {
    expect(key("/item/salewa")).toBe("/regular/item/salewa");
    expect(key("/item/salewa", { cookie: "eft-game-mode=regular" })).toBe("/regular/item/salewa");
    expect(key("/item/salewa", { cookie: "theme=dark; eft-game-mode=pve" })).toBe("/pve/item/salewa");
    expect(key("/item/salewa", { cookie: "eft-game-mode=nonsense" })).toBe("/regular/item/salewa");
  });

  it("keeps only the query parameters the page reads", () => {
    expect(key("/item/salewa?utm_source=x&fbclid=y&gclid=z")).toBe("/regular/item/salewa");
    expect(key("/item/salewa?account=signed-in&utm_source=x")).toBe("/regular/item/salewa?account=signed-in");
    expect(key("/quests/debut/opengraph-image?v=2")).toBe("/regular/quests/debut/opengraph-image");
  });
});

describe("the cached entrypoint", () => {
  it("never sees who is asking: no session cookie, no Authorization, only the game mode", () => {
    const request = sharedCacheRequest(
      new Request(`${SITE}/item/salewa?fbclid=1`, {
        headers: { cookie: "wos-session=secret; eft-game-mode=pve; other=1", Authorization: "Bearer token", Accept: "text/html" },
      })
    );
    expect(request.url).toBe(`${SITE}/item/salewa`);
    expect(request.headers.get("cookie")).toBe("eft-game-mode=pve");
    expect(request.headers.get("authorization")).toBeNull();
    expect(request.headers.get("accept")).toBe("text/html");
    // Otherwise the call to the entrypoint would follow an item's 308 and answer with its page.
    expect(request.redirect).toBe("manual");
  });

  it("keeps PVP and PVE apart, and gives a crawler the PVP page", async () => {
    const render = vi.fn(async (request: Request) => html(request.headers.get("cookie")?.includes("pve") ? "pve" : "pvp"));
    const { get } = site(render);
    expect(await (await get("/item/salewa")).text()).toBe("pvp");
    expect(await (await get("/item/salewa", PVE)).text()).toBe("pve");
    expect(await (await get("/item/salewa", PVE)).text()).toBe("pve");
    expect(await (await get("/item/salewa", { cookie: "eft-game-mode=regular" })).text()).toBe("pvp");
    expect(await (await get("/item/salewa", { "user-agent": "Googlebot" })).text()).toBe("pvp");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("shares one entry among a page's tracking parameters", async () => {
    const render = vi.fn(async (request: Request) => html(new URL(request.url).search || "clean"));
    const { get } = site(render);
    expect(await (await get("/item/salewa?fbclid=abc")).text()).toBe("clean");
    expect(await (await get("/item/salewa?utm_source=x&utm_medium=y")).text()).toBe("clean");
    expect(await (await get("/item/salewa")).text()).toBe("clean");
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("never lets a signed-in visitor's request, or any response that sets a cookie, into the shared cache", async () => {
    const render = vi.fn(async (request: Request) => {
      // The render never sees a session; if anything set a cookie, it's never shared.
      expect(request.headers.get("cookie")).not.toMatch(/session/);
      return html("page", EDGE_TTL.items, { headers: { "Set-Cookie": "nudge=1" } });
    });
    const { get, entries } = site(render);
    const response = await get("/item/salewa", { cookie: "wos-session=secret" });
    expect(response.headers.get("Set-Cookie")).toBe("nudge=1");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(entries.size).toBe(0);
    await get("/item/salewa", { cookie: "wos-session=secret" });
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("tells the shared cache how long to keep each status, with stale serving for pages only", async () => {
    const control = async (response: Response) => {
      const answer = await servePage(new Request(`${SITE}/item/x${Math.random()}`), ctx, async () => response, { page: true, sharedCache: true });
      return answer.headers.get(SHARED_CACHE_CONTROL_HEADER);
    };
    const week = 7 * 24 * 60 * 60;
    expect(await control(html("page"))).toBe(`max-age=${EDGE_TTL.items}, stale-while-revalidate=${week}, stale-if-error=${week}`);
    expect(await control(new Response(null, { status: 308, headers: { Location: "/item/y", ...edgeCacheHeaders(EDGE_TTL.items) } }))).toBe(
      `max-age=${EDGE_TTL.redirect}, stale-while-revalidate=${week}, stale-if-error=${week}`
    );
    expect(await control(new Response("gone", { status: 404, headers: edgeCacheHeaders(EDGE_TTL.items) }))).toBe(
      `max-age=${EDGE_TTL.notFound}, stale-while-revalidate=0, stale-if-error=0`
    );
    // Without these, Cloudflare would keep a response without Cache-Control for two hours by default.
    expect(await control(new Response("error", { status: 500, headers: edgeCacheHeaders(EDGE_TTL.items) }))).toBe("no-store");
    expect(await control(new Response(null, { status: 307, headers: { Location: "/quests/y", ...edgeCacheHeaders(EDGE_TTL.daily) } }))).toBe("no-store");
    expect(await control(new Response("no ttl"))).toBe("no-store");
    // Never s-maxage, which would turn stale serving off.
    expect(await control(html("page"))).not.toMatch(/s-maxage/);
  });

  it("caches a 308 for a week and a 404 for ten minutes, then renders again", async () => {
    let known = false;
    const render = vi.fn(async (request: Request) => {
      if (new URL(request.url).pathname === "/item/Old%20Name") {
        return new Response(null, { status: 308, headers: { Location: "/item/new-name", ...edgeCacheHeaders(EDGE_TTL.items) } });
      }
      return known ? html("found") : new Response("not found", { status: 404, headers: edgeCacheHeaders(EDGE_TTL.items) });
    });
    const { get } = site(render);
    expect((await get("/item/Old%20Name")).status).toBe(308);
    const redirect = await get("/item/Old%20Name");
    expect([redirect.status, redirect.headers.get("Location"), redirect.headers.get("X-EFT-Cache")]).toEqual([308, "/item/new-name", "HIT"]);
    expect((await get("/item/brand-new")).status).toBe(404);
    expect((await get("/item/brand-new")).status).toBe(404);
    expect(render).toHaveBeenCalledTimes(2);

    known = true;
    vi.setSystemTime(Date.now() + (EDGE_TTL.notFound + 1) * 1000);
    const found = await get("/item/brand-new");
    expect([found.status, await found.text()]).toEqual([200, "found"]);
  });

  it("logs how both caches answered, and keeps its own header from the visitor", async () => {
    const { get } = site(async () => html("page"));
    const miss = await get("/item/salewa", PVE);
    const hit = await get("/item/salewa", PVE);
    expect(miss.headers.get(SHARED_CACHE_CONTROL_HEADER)).toBeNull();
    expect([miss.headers.get("X-EFT-Cache"), hit.headers.get("X-EFT-Cache")]).toEqual(["MISS", "HIT"]);
    expect(logs).toEqual([
      { event: "page_cache", cache: "MISS", status: 200, kind: "page", route: "/item/*", mode: "pve", layer: "shared", shared: "MISS", pageCache: "MISS" },
      { event: "page_cache", cache: "HIT", status: 200, kind: "page", route: "/item/*", mode: "pve", layer: "shared", shared: "HIT", pageCache: "MISS" },
    ]);
  });
});
