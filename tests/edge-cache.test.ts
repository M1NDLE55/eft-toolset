// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { servePage } from "@/app/lib/server/page-cache";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";
import { normalisePageUrl } from "@/app/lib/server/page-query";

/** The Workers Cache API in memory: keyed by URL, honouring max-age on put as Cloudflare does. */
function memoryCache() {
  const entries = new Map<string, { response: Response; expires: number }>();
  return {
    entries,
    async match(request: Request) {
      const entry = entries.get(request.url);
      if (!entry || entry.expires <= Date.now()) return undefined;
      const headers = new Headers(entry.response.headers);
      headers.set("CF-Cache-Status", "HIT");
      return new Response(entry.response.clone().body, { status: entry.response.status, headers });
    },
    async put(request: Request, response: Response) {
      const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get("Cache-Control") ?? "")?.[1] ?? 0);
      const body = await response.arrayBuffer();
      entries.set(request.url, { response: new Response(body, { status: response.status, headers: response.headers }), expires: Date.now() + maxAge * 1000 });
    },
  };
}

let cache: ReturnType<typeof memoryCache>;
let pending: Promise<unknown>[];
const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext;
const settle = () => Promise.all(pending.splice(0));

let logs: Record<string, unknown>[];

beforeEach(() => {
  logs = [];
  vi.spyOn(console, "info").mockImplementation((line: unknown) => void logs.push(JSON.parse(String(line))));
  cache = memoryCache();
  pending = [];
  vi.stubGlobal("caches", { default: cache });
  // The dev server renders afresh; these tests are about the built Worker.
  vi.stubEnv("DEV", false);
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function page(body: string, seconds = 300) {
  return async () => new Response(body, { headers: { "Content-Type": "text/html", ...edgeCacheHeaders(seconds) } });
}

describe("the edge page cache", () => {
  it("renders once, then serves the copy with the old site's Cache-Control and none of its own headers", async () => {
    const render = vi.fn(page("<p>one</p>"));
    const first = await servePage(new Request("https://www.eft-toolset.com/item"), ctx, render);
    await settle();
    const second = await servePage(new Request("https://www.eft-toolset.com/item"), ctx, render);
    expect(await second.text()).toBe("<p>one</p>");
    expect(render).toHaveBeenCalledTimes(1);
    for (const [response, status] of [
      [first, "MISS"],
      [second, "HIT"],
    ] as const) {
      expect(response.headers.get("Cache-Control")).toBe("s-maxage=300, stale-while-revalidate=31535700");
      expect(response.headers.get("X-EFT-Cache")).toBe(status);
      expect(response.headers.get("X-EFT-Edge-TTL")).toBeNull();
      expect(response.headers.get("CF-Cache-Status")).toBeNull();
    }
  });

  it("serves a stale copy while it renders again, and keeps it if that fails", async () => {
    let body = "old";
    const render = vi.fn(async () => (body === "fail" ? new Response("broken", { status: 500 }) : page(body)()));
    await servePage(new Request("https://www.eft-toolset.com/ammo"), ctx, render);
    await settle();
    vi.setSystemTime(Date.now() + 301_000);
    body = "new";
    expect(await (await servePage(new Request("https://www.eft-toolset.com/ammo"), ctx, render)).text()).toBe("old");
    await settle();
    expect(await (await servePage(new Request("https://www.eft-toolset.com/ammo"), ctx, render)).text()).toBe("new");

    vi.setSystemTime(Date.now() + 301_000);
    body = "fail";
    const stale = await servePage(new Request("https://www.eft-toolset.com/ammo"), ctx, render);
    expect(stale.headers.get("X-EFT-Cache")).toBe("STALE");
    await settle();
    expect(await (await servePage(new Request("https://www.eft-toolset.com/ammo"), ctx, render)).text()).toBe("new");
  });

  it("keeps each game mode apart, by the visitor's cookie", async () => {
    const render = vi.fn(async (request: Request) => page(request.headers.get("cookie")?.includes("pve") ? "pve" : "pvp")());
    const pve = { headers: { cookie: "eft-game-mode=pve" } };
    expect(await (await servePage(new Request("https://www.eft-toolset.com/item"), ctx, render)).text()).toBe("pvp");
    expect(await (await servePage(new Request("https://www.eft-toolset.com/item", pve), ctx, render)).text()).toBe("pve");
    await settle();
    expect(await (await servePage(new Request("https://www.eft-toolset.com/item", pve), ctx, render)).text()).toBe("pve");
    expect(await (await servePage(new Request("https://www.eft-toolset.com/item"), ctx, render)).text()).toBe("pvp");
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("caches API responses by their own s-maxage, and returns their Cache-Control unchanged", async () => {
    const control = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";
    const render = vi.fn(async () => Response.json({ data: 1 }, { headers: { "Cache-Control": control } }));
    await servePage(new Request("https://www.eft-toolset.com/api/tarkov?op=x&v={}"), ctx, render);
    await settle();
    const hit = await servePage(new Request("https://www.eft-toolset.com/api/tarkov?op=x&v={}"), ctx, render);
    expect(hit.headers.get("Cache-Control")).toBe(control);
    expect(render).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 901_000);
    await servePage(new Request("https://www.eft-toolset.com/api/tarkov?op=x&v={}"), ctx, render);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("never stores errors, private responses, responses that set cookies, or anything but GET", async () => {
    const cases: [Request, () => Promise<Response>][] = [
      [new Request("https://x.test/a"), async () => new Response("err", { status: 500, headers: edgeCacheHeaders(300) })],
      [new Request("https://x.test/b"), async () => new Response("p", { headers: { "Cache-Control": "private, no-store" } })],
      [new Request("https://x.test/c"), async () => new Response("c", { headers: { ...edgeCacheHeaders(300), "Set-Cookie": "a=b" } })],
      [new Request("https://x.test/d", { method: "POST" }), page("post")],
      [new Request("https://x.test/e"), async () => new Response("no ttl")],
    ];
    for (const [request, render] of cases) await servePage(request, ctx, render);
    await settle();
    expect(cache.entries.size).toBe(0);
  });
  it("keeps a page's permanent redirect for a week, and never a temporary one", async () => {
    const redirect = (status: number) =>
      vi.fn(async () => new Response(null, { status, headers: { Location: "/item/pack-of-oat-flakes", ...edgeCacheHeaders(EDGE_TTL.items) } }));
    const permanent = redirect(308);
    const url = "https://www.eft-toolset.com/item/Pack%20of%20oat%20flakes";
    const first = await servePage(new Request(url), ctx, permanent, { page: true });
    expect(first.status).toBe(308);
    expect(first.headers.get("Location")).toBe("/item/pack-of-oat-flakes");
    await settle();
    vi.setSystemTime(Date.now() + (EDGE_TTL.redirect - 60) * 1000);
    const hit = await servePage(new Request(url), ctx, permanent, { page: true });
    expect([hit.status, hit.headers.get("X-EFT-Cache"), hit.headers.get("Location")]).toEqual([308, "HIT", "/item/pack-of-oat-flakes"]);
    expect(permanent).toHaveBeenCalledTimes(1);

    const temporary = redirect(307);
    await servePage(new Request("https://www.eft-toolset.com/quests/a"), ctx, temporary, { page: true });
    await settle();
    await servePage(new Request("https://www.eft-toolset.com/quests/a"), ctx, temporary, { page: true });
    expect(temporary).toHaveBeenCalledTimes(2);
  });

  it("keeps a page's 404 for ten minutes at most and never serves it stale, so a new item gets its page", async () => {
    let found = false;
    const render = vi.fn(async () =>
      found ? page("<p>new item</p>", EDGE_TTL.items)() : new Response("not found", { status: 404, headers: edgeCacheHeaders(EDGE_TTL.items) })
    );
    const url = "https://www.eft-toolset.com/item/new-item";
    const first = await servePage(new Request(url), ctx, render, { page: true });
    expect(first.status).toBe(404);
    expect(first.headers.get("Cache-Control")).toBe(`s-maxage=${EDGE_TTL.notFound}`);
    await settle();
    expect((await servePage(new Request(url), ctx, render, { page: true })).headers.get("X-EFT-Cache")).toBe("HIT");
    expect(render).toHaveBeenCalledTimes(1);

    // The next data refresh brings the item: once the 404 expires, the page renders at once.
    found = true;
    vi.setSystemTime(Date.now() + (EDGE_TTL.notFound + 1) * 1000);
    const next = await servePage(new Request(url), ctx, render, { page: true });
    expect([next.status, next.headers.get("X-EFT-Cache"), await next.text()]).toEqual([200, "MISS", "<p>new item</p>"]);
  });

  it("keys a page by the query parameters it reads, and renders it without the others", async () => {
    const render = vi.fn(async (request: Request) => page(new URL(request.url).search || "none")());
    const get = async (path: string, page = true) =>
      (await servePage(new Request(`https://www.eft-toolset.com${path}`), ctx, render, { page })).text();
    expect(await get("/item/salewa?fbclid=abc&utm_source=x")).toBe("none");
    await settle();
    expect(await get("/item/salewa")).toBe("none");
    expect(await get("/item/salewa?gclid=1")).toBe("none");
    expect(render).toHaveBeenCalledTimes(1);

    // The quest list's filters are its own, in any order.
    expect(await get("/quests?trader=Prapor&fbclid=abc&kappa=1")).toBe("?kappa=1&trader=Prapor");
    await settle();
    expect(await get("/quests?kappa=1&trader=Prapor")).toBe("?kappa=1&trader=Prapor");
    expect(render).toHaveBeenCalledTimes(2);

    // Server functions and API endpoints keep their whole query: it's their input.
    expect(await get("/_serverFn/abc?payload=1&fbclid=2", false)).toBe("?payload=1&fbclid=2");
  });

  it("never keeps a response that sets a cookie, and tells every cache after it not to either", async () => {
    const render = vi.fn(async () => new Response("signed in", { headers: { ...edgeCacheHeaders(EDGE_TTL.items), "Set-Cookie": "session=1" } }));
    const response = await servePage(new Request("https://www.eft-toolset.com/item/salewa"), ctx, render, { page: true });
    await settle();
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-EFT-Cache")).toBeNull();
    expect(response.headers.get("X-EFT-Edge-TTL")).toBeNull();
    expect(cache.entries.size).toBe(0);
  });

  it("gives an error none of the cache's headers", async () => {
    const render = vi.fn(async () => new Response("err", { status: 500, headers: edgeCacheHeaders(EDGE_TTL.items) }));
    const response = await servePage(new Request("https://www.eft-toolset.com/item/salewa"), ctx, render, { page: true });
    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBeNull();
    expect(response.headers.get("X-EFT-Edge-TTL")).toBeNull();
    expect(response.headers.get("X-EFT-Cache")).toBeNull();
  });

  it("logs how it answered each GET, with nothing that identifies the visitor or the page", async () => {
    const render = page("<p>item</p>");
    const pve = { headers: { cookie: "eft-game-mode=pve", "user-agent": "Bot", "cf-connecting-ip": "203.0.113.9" } };
    await servePage(new Request("https://www.eft-toolset.com/item/salewa?fbclid=secret", pve), ctx, render, { page: true });
    await settle();
    await servePage(new Request("https://www.eft-toolset.com/item/salewa", pve), ctx, render, { page: true });
    await servePage(new Request("https://www.eft-toolset.com/api/tarkov?op=x"), ctx, async () => new Response("no ttl"));
    await servePage(new Request("https://www.eft-toolset.com/api/usage", { method: "POST" }), ctx, async () => new Response(null, { status: 204 }));
    expect(logs).toEqual([
      { event: "page_cache", cache: "MISS", status: 200, kind: "page", route: "/item/*", mode: "pve" },
      { event: "page_cache", cache: "HIT", status: 200, kind: "page", route: "/item/*", mode: "pve" },
      { event: "page_cache", cache: "BYPASS", status: 200, kind: "api", route: "/api/*", mode: "regular" },
    ]);
    expect(JSON.stringify(logs)).not.toMatch(/salewa|secret|Bot|203\.0/);
  });
});

describe("page query parameters", () => {
  const normalised = (path: string) => {
    const url = normalisePageUrl(new URL(`https://www.eft-toolset.com${path}`));
    return `${url.pathname}${url.search}`;
  };

  it("keeps only what the page reads, sorted", () => {
    expect(normalised("/item/salewa?utm_source=a&utm_medium=b&fbclid=c")).toBe("/item/salewa");
    expect(normalised("/quests?view=items&q=gas%20analyzer&ref=x&status=done")).toBe("/quests?q=gas+analyzer&status=done&view=items");
    expect(normalised("/gun-builder/compare?b=2&a=1&x=3")).toBe("/gun-builder/compare?a=1&b=2");
    expect(normalised("/join?error=expired&fbclid=1")).toBe("/join?error=expired");
    expect(normalised("/s/AbC123?error=gone")).toBe("/s/AbC123?error=gone");
    expect(normalised("/?settings=account&account=signed-in&gclid=1")).toBe("/?account=signed-in&settings=account");
    // Filters belong to the quest list only.
    expect(normalised("/item/salewa?trader=Prapor")).toBe("/item/salewa");
  });

  it("leaves a URL with nothing to drop as it is", () => {
    const url = new URL("https://www.eft-toolset.com/quests?trader=Prapor");
    expect(normalisePageUrl(url)).toBe(url);
    const bare = new URL("https://www.eft-toolset.com/item/salewa");
    expect(normalisePageUrl(bare)).toBe(bare);
  });
});
