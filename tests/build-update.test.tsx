import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildUpdateNotice } from "@/app/components/global/build-update-notice";
import {
  applyBuildUpdate,
  canAutoReloadHiddenPage,
  checkForBuildUpdate,
  isApplyingBuildUpdate,
  isBuildUpdateAvailable,
  markBuildUpdateAvailable,
  noteServerBuild,
  observeFetchBuilds,
  resetBuildUpdate,
  shouldSkipPreload,
  upgradeNavigationIfStale,
  watchBuildUpdates,
} from "@/app/lib/build-update";
import Link from "@/app/lib/navigation/link";
import { parsePriceUpdate } from "@/app/lib/prices/live-protocol";
import { BUILD_HEADER, withSecurityHeaders } from "@/app/lib/security/apply";
import { resetStaleBuildReloads } from "@/app/lib/stale-build";

const ENTRY = "/assets/index-AAAAaaaa.js";

let script: HTMLScriptElement;
let reload: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn>;
let replace: ReturnType<typeof vi.fn>;
let unregister: ReturnType<typeof vi.fn>;
let deletedCaches: string[];
let cacheKeys: string[];
let swListeners: Map<string, Set<() => void>>;
let swController: object | null;

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
}

function setPathname(pathname: string) {
  vi.stubGlobal("location", {
    ...window.location,
    origin: "http://localhost:3000",
    href: `http://localhost:3000${pathname}`,
    pathname,
    reload,
    assign,
    replace,
  });
}

function firePageShow(persisted: boolean) {
  const event = new Event("pageshow");
  Object.defineProperty(event, "persisted", { value: persisted });
  window.dispatchEvent(event);
}

async function settle() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  script = document.createElement("script");
  script.type = "module";
  script.src = ENTRY;
  document.head.append(script);

  sessionStorage.clear();
  resetStaleBuildReloads();
  resetBuildUpdate();
  vi.stubEnv("EFT_BUILD_ID", "build-a");

  reload = vi.fn();
  assign = vi.fn();
  replace = vi.fn();
  setPathname("/flea-market");
  setVisibility("visible");
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

  unregister = vi.fn(() => Promise.resolve(true));
  swListeners = new Map();
  swController = {};
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      get controller() {
        return swController;
      },
      getRegistrations: () => Promise.resolve([{ unregister }]),
      addEventListener: (type: string, listener: () => void) => {
        const set = swListeners.get(type) ?? new Set();
        set.add(listener);
        swListeners.set(type, set);
      },
      removeEventListener: (type: string, listener: () => void) => {
        swListeners.get(type)?.delete(listener);
      },
    },
  });

  deletedCaches = [];
  cacheKeys = ["eft-static-v4", "eft-pages-v4-index-AAAAaaaa", "eft-pages-v4-index-BBBBbbbb"];
  vi.stubGlobal("caches", {
    keys: () => Promise.resolve(cacheKeys),
    delete: (key: string) => {
      deletedCaches.push(key);
      return Promise.resolve(true);
    },
  });
});

afterEach(() => {
  script.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("server build signals", () => {
  it("adds X-EFT-Build to Worker responses when EFT_BUILD_ID is set", () => {
    vi.stubEnv("EFT_BUILD_ID", "deploy-42");
    const response = withSecurityHeaders(new Request("https://www.eft-toolset.com/api/tarkov"), new Response("ok"));
    expect(response.headers.get(BUILD_HEADER)).toBe("deploy-42");
    // A response kept from an earlier deploy says this one's.
    const kept = new Response("ok", { headers: { [BUILD_HEADER]: "deploy-41" } });
    expect(withSecurityHeaders(new Request("https://www.eft-toolset.com/"), kept).headers.get(BUILD_HEADER)).toBe("deploy-42");
  });

  it("parses optional build id on PriceUpdate frames and ignores malformed optional values", () => {
    const base = { type: "prices", version: 3, publishedAt: null, confirmedAt: null, checking: false, stale: false, liveForMs: 1_000 };
    expect(parsePriceUpdate(JSON.stringify({ ...base, build: "deploy-42" }))).toMatchObject({ version: 3, build: "deploy-42" });
    expect(parsePriceUpdate(JSON.stringify(base))).not.toHaveProperty("build");
    // Malformed or oversized build metadata is ignored instead of dropping a valid price update.
    expect(parsePriceUpdate(JSON.stringify({ ...base, build: "" }))).toMatchObject({ version: 3 });
    expect(parsePriceUpdate(JSON.stringify({ ...base, build: "" }))).not.toHaveProperty("build");
    expect(parsePriceUpdate(JSON.stringify({ ...base, build: "x".repeat(65) }))).toMatchObject({ version: 3 });
    expect(parsePriceUpdate(JSON.stringify({ ...base, build: "x".repeat(65) }))).not.toHaveProperty("build");
  });
});

describe("build update detection", () => {
  it("detects a newer deploy when the entry script is gone, sharing one request between checks", async () => {
    let status = 200;
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status })));
    vi.stubGlobal("fetch", fetchSpy);

    await expect(checkForBuildUpdate()).resolves.toBe(false);
    expect(isBuildUpdateAvailable()).toBe(false);

    status = 404;
    const [first, second] = await Promise.all([checkForBuildUpdate(), checkForBuildUpdate()]);
    expect([first, second]).toEqual([true, true]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(isBuildUpdateAvailable()).toBe(true);
  });

  it("returns null when the site doesn't answer or replies with a transient HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(checkForBuildUpdate()).resolves.toBeNull();

    for (const status of [429, 500, 503]) {
      vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(null, { status }))));
      await expect(checkForBuildUpdate()).resolves.toBeNull();
    }
    expect(isBuildUpdateAvailable()).toBe(false);
  });

  it("verifies mismatched server builds, recovers after transient errors, and re-checks after propagation TTL", async () => {
    vi.useFakeTimers();
    let status = 503;
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status })));
    vi.stubGlobal("fetch", fetchSpy);

    // Same build: no probe.
    noteServerBuild("build-a");
    await settle();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Transient 503 does not poison build-b; a short cooldown prevents bursts, then it retries and detects 404.
    noteServerBuild("build-b");
    await settle();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(isBuildUpdateAvailable()).toBe(false);

    noteServerBuild("build-b");
    await settle();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Still 200 (e.g. edge propagation lag or stale cache): remembered for the TTL, then re-checked.
    status = 200;
    vi.advanceTimersByTime(10_000);
    noteServerBuild("build-b");
    await settle();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(isBuildUpdateAvailable()).toBe(false);

    noteServerBuild("build-b");
    await settle();
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    status = 404;
    vi.advanceTimersByTime(60_000);
    noteServerBuild("build-b");
    await settle();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(isBuildUpdateAvailable()).toBe(true);
  });

  it("observes X-EFT-Build on same-origin fetch responses without touching cross-origin calls", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (init?.method === "HEAD") return Promise.resolve(new Response(null, { status: 404 }));
      if (url.startsWith("https://other.example")) {
        return Promise.resolve(new Response("ok", { headers: { [BUILD_HEADER]: "build-other" } }));
      }
      return Promise.resolve(new Response("payload", { headers: { [BUILD_HEADER]: "build-b" } }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const uninstall = observeFetchBuilds(window);
    try {
      await fetch("https://other.example/data");
      await settle();
      expect(isBuildUpdateAvailable()).toBe(false);

      const res = await fetch("/api/tarkov");
      expect(await res.text()).toBe("payload");
      await settle();
      expect(isBuildUpdateAvailable()).toBe(true);
    } finally {
      uninstall();
    }
  });

  it("throttles focus checks and confirms controllerchange against the entry script", async () => {
    vi.useFakeTimers();
    let status = 200;
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status })));
    vi.stubGlobal("fetch", fetchSpy);
    const swUpdate = vi.fn(() => Promise.resolve());

    // First-ever install (controller starts null): first controllerchange does not probe.
    swController = null;
    const stop = watchBuildUpdates({
      getRegistration: () => Promise.resolve({ update: swUpdate } as unknown as ServiceWorkerRegistration),
      checkIntervalMs: 60_000,
    });

    try {
      for (const listener of swListeners.get("controllerchange") ?? []) listener();
      await settle();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(isBuildUpdateAvailable()).toBe(false);

      // Focus triggers both entry probe and registration.update(), throttled.
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(swUpdate).toHaveBeenCalledTimes(1);

      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(swUpdate).toHaveBeenCalledTimes(1);

      // A new worker claiming an already-current page (200) does NOT falsely mark it stale.
      for (const listener of swListeners.get("controllerchange") ?? []) listener();
      await settle();
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(isBuildUpdateAvailable()).toBe(false);

      // Once the interval passes, focus checks again.
      vi.advanceTimersByTime(60_000);
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(swUpdate).toHaveBeenCalledTimes(2);

      // A new worker claiming an actually stale page (404) marks the update available.
      status = 404;
      for (const listener of swListeners.get("controllerchange") ?? []) listener();
      await settle();
      expect(fetchSpy).toHaveBeenCalledTimes(4);
      expect(isBuildUpdateAvailable()).toBe(true);
    } finally {
      stop();
    }
  });
});

describe("hidden-tab auto-reload", () => {
  it("reloads quietly on read-only pages, keeps other builds' caches and SW intact, and only claims once per build", async () => {
    vi.useFakeTimers();
    const stop = watchBuildUpdates({ hiddenReloadMs: 10_000, hiddenJitterMs: 5_000, random: () => 0.5 });

    try {
      markBuildUpdateAvailable();
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));

      // Returning before 12.5s cancels the auto-reload.
      await vi.advanceTimersByTimeAsync(10_000);
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(reload).not.toHaveBeenCalled();

      // Staying hidden past 12.5s clears only this build's page cache and reloads once.
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(12_500);
      await settle();
      expect(unregister).not.toHaveBeenCalled();
      expect(deletedCaches).toEqual(["eft-pages-v4-index-AAAAaaaa"]);
      expect(reload).toHaveBeenCalledTimes(1);

      // If the browser aborts that reload without firing pageshow, the guard still resets and no extra cleanup/reload runs.
      await vi.advanceTimersByTimeAsync(5_000);
      expect(isApplyingBuildUpdate()).toBe(false);
      expect(upgradeNavigationIfStale("/quests")).toBe(true);
      await settle();
      expect(assign).toHaveBeenCalledWith("/quests");
      firePageShow(true);

      // Subsequent hiding after the build is already claimed does not delete caches or reload again.
      deletedCaches = [];
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(12_500);
      await settle();
      expect(deletedCaches).toEqual([]);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("aborts a hidden reload if the visitor returns during async cache cleanup, without consuming the claim", async () => {
    vi.useFakeTimers();
    let finishCleanup!: () => void;
    vi.stubGlobal("caches", {
      keys: () =>
        new Promise<string[]>((resolve) => {
          finishCleanup = () => resolve(cacheKeys);
        }),
      delete: (key: string) => {
        deletedCaches.push(key);
        return Promise.resolve(true);
      },
    });

    const stop = watchBuildUpdates({ hiddenReloadMs: 10_000, hiddenJitterMs: 0, random: () => 0 });
    try {
      markBuildUpdateAvailable();
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(isApplyingBuildUpdate()).toBe(true);

      // Visitor returns while cache cleanup is still pending.
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      finishCleanup();
      await settle();

      expect(reload).not.toHaveBeenCalled();
      expect(isApplyingBuildUpdate()).toBe(false);

      // Later hiding again can still auto-reload because the once-per-build claim was not consumed.
      vi.stubGlobal("caches", {
        keys: () => Promise.resolve(cacheKeys),
        delete: (key: string) => {
          deletedCaches.push(key);
          return Promise.resolve(true);
        },
      });
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(10_000);
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("only auto-reloads on allowlisted read-only routes and never while a dialog or alertdialog is open", () => {
    setVisibility("hidden");
    for (const allowed of ["/", "/flea-market", "/flea-market/pve", "/ammo", "/ammo/556x45", "/item/ledx", "/keys", "/quests", "/credits", "/mcp", "/policies/disclaimer-and-use-policy"]) {
      expect(canAutoReloadHiddenPage(document, allowed)).toBe(true);
    }

    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    expect(canAutoReloadHiddenPage(document, "/flea-market")).toBe(false);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

    for (const blocked of ["/briefing", "/briefing/go", "/gun-builder", "/gun-builder/compare", "/knight", "/maps", "/item-groups", "/data", "/join", "/s/abc", "/admin/stats", "/unknown-new-editor"]) {
      expect(canAutoReloadHiddenPage(document, blocked)).toBe(false);
    }

    for (const role of ["dialog", "alertdialog"]) {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", role);
      document.body.append(dialog);
      try {
        expect(canAutoReloadHiddenPage(document, "/flea-market")).toBe(false);
      } finally {
        dialog.remove();
      }
    }
  });
});

describe("navigation upgrade on stale build", () => {
  it("upgrades cross-page navigations without unregistering SW or touching newer caches, and recovers after bfcache Back", async () => {
    expect(upgradeNavigationIfStale("/quests")).toBe(false);
    expect(shouldSkipPreload("/quests")).toBe(false);

    markBuildUpdateAvailable();

    // Same-page query/hash update stays SPA.
    expect(shouldSkipPreload("/flea-market?q=ledx")).toBe(false);
    expect(upgradeNavigationIfStale("/flea-market?q=ledx")).toBe(false);
    expect(assign).not.toHaveBeenCalled();

    // Cross-page link skips preload and performs a network navigation, clearing only build A's page cache.
    expect(shouldSkipPreload("/quests")).toBe(true);
    expect(upgradeNavigationIfStale("/quests")).toBe(true);
    await settle();
    expect(unregister).not.toHaveBeenCalled();
    expect(deletedCaches).toEqual(["eft-pages-v4-index-AAAAaaaa"]);
    expect(assign).toHaveBeenCalledWith("/quests");

    // Restoring this page from bfcache (Back button) resets the guard so the next navigation works.
    firePageShow(true);
    expect(upgradeNavigationIfStale("/ammo")).toBe(true);
    await settle();
    expect(assign).toHaveBeenCalledWith("/ammo");
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it("releases the navigation guard if an in-page reload/navigation is aborted without unloading", async () => {
    vi.useFakeTimers();
    markBuildUpdateAvailable();

    await applyBuildUpdate();
    expect(isApplyingBuildUpdate()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5_000);
    expect(isApplyingBuildUpdate()).toBe(false);

    await applyBuildUpdate();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("uses location.replace when replace is requested", async () => {
    markBuildUpdateAvailable();
    expect(upgradeNavigationIfStale("/ammo", { replace: true })).toBe(true);
    await settle();
    expect(replace).toHaveBeenCalledWith("/ammo");
  });

  it("integrates with Link and TanStack Router: cross-page Link upgrades via network, same-page query Link stays SPA", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    const rootRoute = createRootRoute({ component: Outlet });
    const fleaRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/flea-market",
      component: () => (
        <div>
          <Link href="/flea-market?q=ledx">Filter</Link>
          <Link href="/quests">Quests</Link>
        </div>
      ),
    });
    const questsRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/quests",
      component: () => <div>Quests page</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([fleaRoute, questsRoute]),
      history: createMemoryHistory({ initialEntries: ["/flea-market"] }),
    });

    try {
      await act(async () => {
        await router.load();
        root.render(<RouterProvider router={router} />);
      });

      markBuildUpdateAvailable();
      const [filterLink, questsLink] = host.querySelectorAll<HTMLAnchorElement>("a");

      // Same-page query change uses TanStack Router SPA navigation.
      await act(async () => {
        filterLink.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
        await settle();
      });
      expect(assign).not.toHaveBeenCalled();
      expect(router.state.location.href).toBe("/flea-market?q=ledx");

      // Cross-page link upgrades through the network instead of SPA navigation.
      await act(async () => {
        questsLink.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
        await settle();
      });
      expect(assign).toHaveBeenCalledWith("/quests");
      expect(router.state.location.pathname).toBe("/flea-market");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

describe("BuildUpdateNotice", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("stays hidden until an update is ready, then reloads or dismisses", async () => {
    act(() => root.render(<BuildUpdateNotice />));
    expect(host.textContent).toBe("");

    act(() => markBuildUpdateAvailable());
    expect(host.textContent).toContain("A new version of EFT Toolset is ready.");

    const dismiss = host.querySelector<HTMLButtonElement>('button[title="Dismiss"]');
    expect(dismiss).not.toBeNull();
    act(() => dismiss!.click());
    expect(host.textContent).toBe("");
  });

  it("triggers a network reload when Reload is clicked and re-enables if restored from bfcache", async () => {
    markBuildUpdateAvailable();
    act(() => root.render(<BuildUpdateNotice />));

    const reloadBtn = [...host.querySelectorAll("button")].find((button) => button.textContent === "Reload");
    expect(reloadBtn).toBeDefined();
    act(() => reloadBtn!.click());
    await settle();
    expect(reloadBtn!.disabled).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    act(() => firePageShow(true));
    expect(reloadBtn!.disabled).toBe(false);
    act(() => reloadBtn!.click());
    await settle();
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
