import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RenderDataUnavailableError } from "@/app/lib/render-errors";

// A priced page (the item index, the flea market, ammo, keys) gets newer prices pushed while open and
// reloads its route's data for them. When that reload fails for a passing reason, the page keeps the
// prices it shows: a visitor whose request was dropped (a flaky connection, a reload mid-update)
// isn't shown the error page, and nothing is recorded as a page error.

const beacons: Array<{ event: string; errorKind?: string }> = [];
vi.mock("@/app/lib/usage/track", () => ({
  trackUsage: (event: string, fields: Record<string, string> = {}) => void beacons.push({ event, ...fields }),
}));

let live: typeof import("@/app/lib/prices/live-prices");
let status: typeof import("@/app/components/global/route-status");
let modes: typeof import("@/components/game-mode/context");
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Live prices and the error page keep state for the page's life: fresh copies for each test.
  vi.resetModules();
  live = await import("@/app/lib/prices/live-prices");
  status = await import("@/app/components/global/route-status");
  modes = await import("@/components/game-mode/context");
  beacons.length = 0;
  sessionStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("WebSocket", FakePriceSocket);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function settle() {
  await act(async () => {
    for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const text = () => host.textContent ?? "";
const errorKinds = () => beacons.filter((beacon) => beacon.event === "page.error").map((beacon) => beacon.errorKind);

/** The price socket: the refresher's word that a newer price version is out. */
class FakePriceSocket {
  static OPEN = 1;
  static last: FakePriceSocket | null = null;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() {
    FakePriceSocket.last = this;
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}

describe("a priced page whose live price update fails", () => {
  async function announce(version: number) {
    const message = { type: "prices", version, publishedAt: null, confirmedAt: null, checking: false, stale: false, liveForMs: 30 * 60_000 };
    await act(async () => FakePriceSocket.last!.onmessage?.({ data: JSON.stringify(message) }));
    await settle();
  }

  /** The PVE flea market's shape: a loader that serves a price version, and a page that follows live prices. */
  async function renderPricedPage(load: () => Promise<{ version: number }>) {
    const rootRoute = createRootRoute({ component: () => <modes.GameModeProvider><Outlet /></modes.GameModeProvider> });
    const page = createRoute({
      getParentRoute: () => rootRoute,
      path: "/prices",
      loader: ({ route }) => live.keepShownPrices(route, load),
      component: function PricedPage() {
        // Typed here: the route refers to itself, so TypeScript can't infer it.
        const data: { version: number } = page.useLoaderData();
        live.useLiveRoutePrices(page.id, data.version, "pve");
        return <p>Prices v{data.version}</p>;
      },
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([page]),
      history: createMemoryHistory({ initialEntries: ["/prices?utm_source=chatgpt.com"] }),
      defaultErrorComponent: status.RouteErrorPage,
    });
    await act(async () => root.render(<RouterProvider router={router} />));
    await settle();
    return router;
  }

  it("keeps the prices it shows when the request gets no answer, and updates on the next version", async () => {
    const load = vi
      .fn<() => Promise<{ version: number }>>()
      .mockResolvedValueOnce({ version: 1 })
      .mockRejectedValueOnce(new TypeError("Load failed"))
      .mockResolvedValue({ version: 3 });
    await renderPricedPage(load);
    expect(text()).toContain("Prices v1");

    await announce(2);
    expect(load).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Prices v1");
    expect(text()).not.toContain("Loading");
    expect(text()).not.toContain("ERROR");
    expect(errorKinds()).toEqual([]);

    await announce(3);
    expect(load).toHaveBeenCalledTimes(3);
    expect(text()).toContain("Prices v3");
    expect(errorKinds()).toEqual([]);
  });

  it("keeps them when the server's data wasn't ready in time either", async () => {
    const load = vi.fn<() => Promise<{ version: number }>>().mockResolvedValueOnce({ version: 1 }).mockRejectedValue(new RenderDataUnavailableError("PVE prices"));
    await renderPricedPage(load);
    await announce(2);
    expect(text()).toContain("Prices v1");
    expect(errorKinds()).toEqual([]);
  });

  it("still shows a bug's error", async () => {
    const load = vi.fn<() => Promise<{ version: number }>>().mockResolvedValueOnce({ version: 1 }).mockRejectedValue(new TypeError("data.items is undefined"));
    await renderPricedPage(load);
    await announce(2);
    expect(text()).toContain("Something went wrong");
    expect(errorKinds()).toEqual(["crash"]);
  });

  it("keeps nothing for a reload that isn't a live update: it fails and retries as any page does", async () => {
    const load = vi.fn<() => Promise<{ version: number }>>().mockResolvedValueOnce({ version: 1 }).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({ version: 1 });
    const router = await renderPricedPage(load);
    await act(async () => void router.invalidate().catch(() => undefined));
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
    expect(text()).toContain("Prices v1");
    expect(errorKinds()).toEqual(["network"]);
  });
});
