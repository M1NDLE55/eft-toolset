import { BUILD_HEADER } from "@/app/lib/security/apply";
import { claimStaleBuildReload, clearObsoletePageCaches, hasClaimedStaleBuildReload, pageBuild, probeAsset } from "@/app/lib/stale-build";

/**
 * Notices a newer deploy while a tab is open, so the tab can move onto it before a chunk goes
 * missing (stale-build.ts recovers once one has). Three signals say a deploy may have happened: the
 * build id the Worker sends on same-origin responses (X-EFT-Build) and on live price frames, a tab
 * coming back into view, and a new service worker taking over. All three are hints (a cached
 * response, a server-only deploy, or a fresh page whose new worker just finished installing can
 * fire while this page is still current), so each is confirmed by asking for this page's entry
 * script: it is gone from the site (404/410) once the client build has changed.
 *
 * Once a newer build is confirmed, links to another page load it from the network, a notice offers a
 * reload (BuildUpdateNotice), and a tab left hidden on a read-only page reloads by itself.
 */

/** A tab coming back into view checks at most this often (entry script and service worker). */
const CHECK_INTERVAL_MS = 5 * 60_000;
/** How long a server build id confirmed not to replace this client build is remembered (covers edge propagation). */
const CURRENT_BUILD_TTL_MS = 60_000;
/** Brief pause after an inconclusive probe (offline, 429, 5xx) before server-build hints retry. */
const RETRY_COOLDOWN_MS = 10_000;
/** How long a tab with a newer build waiting stays hidden before it reloads by itself. */
const HIDDEN_RELOAD_MS = 15 * 60_000;
/** Spread over the hidden reloads, so the tabs a deploy finds don't all reload together. */
const HIDDEN_RELOAD_JITTER_MS = 60_000;
/** Releases the navigation guard if the browser aborts a load without unloading the page. */
const LEAVING_RESET_MS = 5_000;
/**
 * Read-only routes safe to reload automatically while hidden: positive allowlist so interactive
 * pages (/gun-builder, /briefing, /maps, /knight, /item-groups, /data, /join, /s, /admin) and any
 * future stateful routes are protected by default.
 */
const AUTO_RELOAD_PATHS = ["/", "/ammo", "/flea-market", "/item", "/keys", "/quests", "/credits", "/mcp", "/policies"] as const;

const listeners = new Set<() => void>();
/** Server build ids recently confirmed not to replace this page's client build, mapped to checked time. */
const currentBuilds = new Map<string, number>();
let available = false;
let leaving = false;
let probing: Promise<boolean | null> | null = null;
let retryAfter = 0;
let pageShowBound = false;
let leavingTimer: ReturnType<typeof setTimeout> | undefined;

function notify() {
  for (const listener of listeners) listener();
}

function clearLeavingTimer() {
  clearTimeout(leavingTimer);
  leavingTimer = undefined;
}

function setLeaving(next: boolean) {
  if (!next) clearLeavingTimer();
  if (leaving === next) return;
  leaving = next;
  notify();
}

function armLeavingReset() {
  clearLeavingTimer();
  leavingTimer = setTimeout(() => {
    leavingTimer = undefined;
    setLeaving(false);
  }, LEAVING_RESET_MS);
}

function onPageShow(event: PageTransitionEvent) {
  if (event.persisted) setLeaving(false);
}

function onPageHide() {
  clearLeavingTimer();
}

/** Ensures bfcache restoration clears the navigation guard so links and Reload stay responsive. */
function ensurePageShowReset() {
  if (pageShowBound || typeof window === "undefined") return;
  pageShowBound = true;
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("pagehide", onPageHide);
}

/** Whether a newer build than this page's is live. */
export function isBuildUpdateAvailable(): boolean {
  return available;
}

/** Whether a reload or network navigation onto the newer build is currently in flight. */
export function isApplyingBuildUpdate(): boolean {
  return leaving;
}

export function subscribeBuildUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markBuildUpdateAvailable() {
  if (available) return;
  available = true;
  notify();
}

/**
 * Reloads the page from the network onto the current build (once), clearing only this old build's
 * kept page caches so other tabs on the newer deploy keep their caches and service worker intact.
 */
export async function applyBuildUpdate(): Promise<void> {
  if (leaving) return;
  ensurePageShowReset();
  setLeaving(true);
  try {
    await clearObsoletePageCaches();
    armLeavingReset();
    window.location.reload();
  } catch {
    setLeaving(false);
  }
}

/**
 * Asks whether this page's entry script is still on the site; 404/410 means a newer client build
 * replaced it (`true`), 2xx/304 means it is still served (`false`), and anything else (network
 * failure, 429, 5xx, outside a built page) is inconclusive (`null`). Concurrent checks share one request.
 */
export function checkForBuildUpdate(): Promise<boolean | null> {
  if (available) return Promise.resolve(true);
  const entry = pageBuild();
  if (entry === null) return Promise.resolve(null);
  if (probing) return probing;
  const check = probeAsset(entry)
    .then((status): boolean | null => {
      if (status === 404 || status === 410) {
        markBuildUpdateAvailable();
        return true;
      }
      if (status !== null && ((status >= 200 && status < 300) || status === 304)) return false;
      return null;
    })
    .finally(() => {
      probing = null;
    });
  probing = check;
  return check;
}

/** A build id the server reported: when it isn't this page's, checks whether the client build changed. */
export function noteServerBuild(build: string | null | undefined) {
  const own = import.meta.env.EFT_BUILD_ID;
  if (!build || !own || build === own || available) return;
  const now = Date.now();
  const checkedAt = currentBuilds.get(build);
  if (checkedAt !== undefined && now - checkedAt < CURRENT_BUILD_TTL_MS) return;
  if (now < retryAfter) return;
  void checkForBuildUpdate().then((newer) => {
    if (newer === false) currentBuilds.set(build, Date.now());
    else if (newer === null) retryAfter = Date.now() + RETRY_COOLDOWN_MS;
  });
}

function isSameOrigin(input: RequestInfo | URL): boolean {
  try {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new URL(url, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

const OBSERVED = Symbol("eft:build-observed");

/**
 * Wraps `fetch` so the build id on every same-origin response reaches noteServerBuild. The response
 * and any error pass through untouched. Returns a function that puts the original back.
 */
export function observeFetchBuilds(target: { fetch: typeof fetch } = window): () => void {
  const original = target.fetch as typeof fetch & { [OBSERVED]?: true };
  if (original[OBSERVED]) return () => undefined;
  const observed = Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const response = original.call(target, input, init);
      if (isSameOrigin(input)) {
        response.then(
          (answer) => noteServerBuild(answer.headers.get(BUILD_HEADER)),
          () => undefined
        );
      }
      return response;
    },
    { [OBSERVED]: true as const }
  );
  target.fetch = observed;
  return () => {
    if (target.fetch === observed) target.fetch = original;
  };
}

/** Whether `href` leaves this page (another path on this site); a query or hash change doesn't. */
function leavesPage(href: string): boolean {
  try {
    const url = new URL(href, location.href);
    return url.origin === location.origin && url.pathname !== location.pathname;
  } catch {
    return false;
  }
}

/**
 * With a newer build live, a link to another page loads it from the network (past this old build's
 * kept page caches) instead of navigating inside this old build. True when it did.
 */
export function upgradeNavigationIfStale(href: string, options: { replace?: boolean } = {}): boolean {
  if (!available || !leavesPage(href)) return false;
  if (!leaving) {
    ensurePageShowReset();
    setLeaving(true);
    void (async () => {
      try {
        await clearObsoletePageCaches();
        armLeavingReset();
        if (options.replace) window.location.replace(href);
        else window.location.assign(href);
      } catch {
        setLeaving(false);
      }
    })();
  }
  return true;
}

/** Whether to skip preloading `href`: its chunks would be this old build's, which may be gone. */
export function shouldSkipPreload(href: string): boolean {
  return available && leavesPage(href);
}

function isAutoReloadPath(pathname: string): boolean {
  return AUTO_RELOAD_PATHS.some((path) => (path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`)));
}

/** Whether the hidden page can reload unasked: online, read-only route, no open dialog or alert dialog. */
export function canAutoReloadHiddenPage(doc: Document = document, pathname = location.pathname): boolean {
  if (doc.visibilityState !== "hidden" || !navigator.onLine) return false;
  if (!isAutoReloadPath(pathname)) return false;
  return doc.querySelector('[role="dialog"], [role="alertdialog"]') === null;
}

export interface WatchBuildUpdatesOptions {
  /** The service worker's registration, so a tab coming into view also checks for a new one. */
  getRegistration?: () => Promise<ServiceWorkerRegistration | undefined> | undefined;
  checkIntervalMs?: number;
  hiddenReloadMs?: number;
  hiddenJitterMs?: number;
  random?: () => number;
}

/**
 * Checks for a newer build whenever the tab comes back into view (at most once per interval),
 * confirms when a new service worker takes over, and reloads a tab left hidden on a read-only page
 * once a newer build is live. Returns a function that stops watching.
 */
export function watchBuildUpdates({
  getRegistration,
  checkIntervalMs = CHECK_INTERVAL_MS,
  hiddenReloadMs = HIDDEN_RELOAD_MS,
  hiddenJitterMs = HIDDEN_RELOAD_JITTER_MS,
  random = Math.random,
}: WatchBuildUpdatesOptions = {}): () => void {
  ensurePageShowReset();
  let disposed = false;
  let checkedAt = -Infinity;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelHiddenReload = () => {
    clearTimeout(hiddenTimer);
    hiddenTimer = undefined;
  };

  const runHiddenReload = async () => {
    if (disposed || leaving || !canAutoReloadHiddenPage()) return;
    const build = pageBuild();
    if (!build || hasClaimedStaleBuildReload(build)) return;
    setLeaving(true);
    try {
      await clearObsoletePageCaches(build);
      // Re-check after async cache cleanup: the visitor may have returned or opened a dialog meanwhile.
      if (disposed || !canAutoReloadHiddenPage()) {
        setLeaving(false);
        return;
      }
      // Shares stale-build's once-per-build mark, so a page that comes back old never reloads in a loop.
      if (!claimStaleBuildReload(build)) {
        setLeaving(false);
        return;
      }
      armLeavingReset();
      window.location.reload();
    } catch {
      setLeaving(false);
    }
  };

  const scheduleHiddenReload = () => {
    if (disposed || !available || leaving || hiddenTimer !== undefined || document.visibilityState !== "hidden") return;
    const build = pageBuild();
    if (!build || hasClaimedStaleBuildReload(build)) return;
    hiddenTimer = setTimeout(
      () => {
        hiddenTimer = undefined;
        void runHiddenReload();
      },
      hiddenReloadMs + Math.floor(random() * hiddenJitterMs)
    );
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      scheduleHiddenReload();
      return;
    }
    cancelHiddenReload();
    if (available || Date.now() - checkedAt < checkIntervalMs) return;
    checkedAt = Date.now();
    void checkForBuildUpdate();
    void getRegistration?.()
      ?.then((registration) => registration?.update())
      .catch(() => undefined);
  };

  // A worker taking over from another one may mean a newer deploy, or a fresh page whose new worker
  // just finished installing after networkFirst already served the new HTML: confirm via the entry probe.
  const serviceWorker = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
  let controlled = Boolean(serviceWorker?.controller);
  const onControllerChange = () => {
    if (controlled) void checkForBuildUpdate();
    controlled = true;
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  serviceWorker?.addEventListener("controllerchange", onControllerChange);
  let wasAvailable = available;
  const unsubscribe = subscribeBuildUpdate(() => {
    if (available && !wasAvailable) {
      wasAvailable = true;
      scheduleHiddenReload();
    }
  });
  scheduleHiddenReload();
  return () => {
    disposed = true;
    cancelHiddenReload();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    serviceWorker?.removeEventListener("controllerchange", onControllerChange);
    unsubscribe();
  };
}

/** Forgets what this tab learned. For tests. */
export function resetBuildUpdate() {
  available = false;
  clearLeavingTimer();
  leaving = false;
  probing = null;
  retryAfter = 0;
  currentBuilds.clear();
  listeners.clear();
  if (pageShowBound && typeof window !== "undefined") {
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("pagehide", onPageHide);
    pageShowBound = false;
  }
}
