import { failedChunkUrl, pageErrorKind } from "@/app/lib/usage/page-error";

/**
 * Recovers a page that is still running code from an earlier deploy. Workers Static Assets serves
 * only the current deployment's files, so once a new version is out, a page loaded before it (a tab
 * left open, a restored tab, a page the service worker kept) gets a 404 for any chunk it hasn't
 * loaded yet. Asking again can't help; only a fresh page load, onto the new version, can.
 */

/** The prefix of Vite's hashed build files, the only files that go away with a deploy. */
const ASSETS = "/assets/";
const PROBE_TIMEOUT_MS = 5000;
/** How long a chunk's second try waits for the site to answer, and the pauses between asking. */
const SITE_WAIT_MS = 10_000;
const SITE_WAIT_STEPS_MS = [500, 1000, 2000, 4000];
/** Long enough for the service worker to be let go of; a reload goes ahead regardless after it. */
const RELEASE_TIMEOUT_MS = 2000;
const RELOAD_KEY = "eft:stale-build-reload:";
/** The service worker's page cache (public/sw.js), which may hold the old version's HTML. */
const PAGE_CACHE_PREFIX = "eft-pages-";

/**
 * The script that started this page: Vite names it by its content, and it names every other chunk,
 * so it stands for the build the page came from. Null outside a built page (development, tests).
 */
export function pageBuild(doc: Document | undefined = typeof document === "undefined" ? undefined : document): string | null {
  if (!doc) return null;
  for (const script of doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    const path = assetPath(script.src);
    if (path) return path;
  }
  return null;
}

/** The URL's path when it is one of this site's build files, else null. */
function assetPath(url: string): string | null {
  try {
    const parsed = new URL(url, location.href);
    return parsed.origin === location.origin && parsed.pathname.startsWith(ASSETS) ? parsed.pathname : null;
  } catch {
    return null;
  }
}

/** The status the site answers for the file, or null when no answer came. */
export async function probeAsset(path: string): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    // HEAD isn't answered by the service worker (it handles GETs) or the HTTP cache (no-store).
    const response = await fetch(path, { method: "HEAD", cache: "no-store", credentials: "same-origin", signal: controller.signal });
    return response.status;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The site file to ask about for a chunk that didn't download: the one the browser named or, without
 * one (Safari doesn't say), the page's own entry script. Null when there's none of this site's.
 */
function probePath(error: unknown): string | null {
  const named = failedChunkUrl(error);
  return named ? assetPath(named) : pageBuild();
}

/**
 * Whether a chunk that didn't download is gone because a newer version replaced this page's. The
 * file the browser named is asked for; without one (Safari doesn't say), the page's own entry
 * script is, which a deploy replaces whenever any chunk it can load changed. A file that is still
 * there, or no answer at all, means the visitor's connection, not the deploy.
 */
export async function isStaleBuild(error: unknown): Promise<boolean> {
  if (pageErrorKind(error) !== "chunk_load") return false;
  const path = probePath(error);
  if (path === null) return false;
  const status = await probeAsset(path);
  return status === 404 || status === 410;
}

/** Waits for whichever comes first: `ms`, or the browser saying it's back online. */
function pause(ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
  });
}

/**
 * For a chunk that didn't download: waits until the site answers again, so the one automatic second
 * try (a reload, or the map's fresh request) isn't spent inside the same dropped connection, where
 * it would fail at once too. A connection that drops or switches networks fails every request for a
 * moment, the probe included. Resolves as soon as the site answers (any status), when there's no site
 * file to ask about, or once `limitMs` has passed regardless (a probe already asking gets its few
 * seconds), so the second try always happens.
 */
export async function untilSiteAnswers(error: unknown, limitMs = SITE_WAIT_MS): Promise<void> {
  const path = probePath(error);
  if (path === null) return;
  const deadline = Date.now() + limitMs;
  for (let step = 0; ; step += 1) {
    if ((await probeAsset(path)) !== null) return;
    const left = deadline - Date.now();
    if (left <= 0) return;
    await pause(Math.min(left, SITE_WAIT_STEPS_MS[Math.min(step, SITE_WAIT_STEPS_MS.length - 1)]));
  }
}

/** Whether this build has already used its one automatic reload in this tab. */
export function hasClaimedStaleBuildReload(build: string): boolean {
  const key = RELOAD_KEY + build;
  try {
    if (sessionStorage.getItem(key) !== null) return true;
  } catch {
    // No storage: fall back to window.name.
  }
  try {
    return window.name === key;
  } catch {
    return false;
  }
}

/**
 * Marks the one automatic reload this build gets in this tab, or says it already had it. The mark
 * lives in sessionStorage, or in window.name (kept across a reload in the same tab) when storage is
 * blocked; with neither, no mark could be read back, so it never reloads.
 */
export function claimStaleBuildReload(build: string): boolean {
  const key = RELOAD_KEY + build;
  try {
    if (sessionStorage.getItem(key) !== null) return false;
    sessionStorage.setItem(key, "1");
    if (sessionStorage.getItem(key) === "1") return true;
  } catch {
    // No storage: the window's name below.
  }
  try {
    if (window.name === key) return false;
    window.name = key;
    return window.name === key;
  } catch {
    return false;
  }
}

/** Forgets this tab's reload marks and what this document did, as a new tab does. For tests. */
export function resetStaleBuildReloads() {
  reloading = false;
  restored = false;
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(RELOAD_KEY)) sessionStorage.removeItem(key);
  } catch {
    // Nothing to forget.
  }
  if (window.name.startsWith(RELOAD_KEY)) window.name = "";
}

function withTimeout(promise: Promise<unknown>, ms: number) {
  return Promise.race([promise.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, ms))]);
}

/** The build name embedded in the service worker's page cache key (vite.config.ts, serviceWorkerBuild). */
function buildCacheSuffix(entry: string | null): string | null {
  if (!entry) return null;
  const name = entry.replace(/^.*\//, "").replace(/\.js$/, "");
  return name || null;
}

/**
 * Drops only this old build's kept page caches (eft-pages-*-<build>) without unregistering the
 * service worker or disturbing a newer deploy's caches used by other tabs. Because sw.js uses
 * networkFirst and falls back only to its own PAGE_CACHE, clearing this build's cache ensures the
 * next load comes from the network (or a newer worker's cache).
 */
export async function clearObsoletePageCaches(entry: string | null = pageBuild()) {
  const suffix = buildCacheSuffix(entry);
  if (!suffix || typeof caches === "undefined") return;
  const release = (async () => {
    const keys = await caches.keys();
    const match = (key: string) =>
      key.startsWith(PAGE_CACHE_PREFIX) && key.replace(/^eft-pages-[^-]+-/, "").split("+").includes(suffix);
    await Promise.all(keys.filter(match).map((key) => caches.delete(key)));
  })();
  await withTimeout(release, RELEASE_TIMEOUT_MS);
}

/**
 * Releases the service worker and drops its kept page caches so the following load goes straight to
 * the network instead of answering with an old build's HTML. Used for emergency chunk-load recovery.
 */
async function releasePageCaches() {
  const release = (async () => {
    const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(registrations.map((registration) => registration.unregister()));
    if (typeof caches === "undefined") return;
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(PAGE_CACHE_PREFIX)).map((key) => caches.delete(key)));
  })();
  await withTimeout(release, RELEASE_TIMEOUT_MS);
}

/**
 * Loads the page afresh from the network. The service worker is let go first: it answers a page it
 * can't fetch within a few seconds from its cache, which could be the old version again. The reload
 * then goes straight to the site, and the new page registers the current worker. Its kept pages
 * are dropped too, and a reload never comes from the back/forward cache.
 */
async function reloadFromNetwork() {
  await releasePageCaches();
  window.location.reload();
}

/** TanStack Router's mark for the reload it makes when a route's chunk is missing (lazyRouteComponent). */
const ROUTER_RELOAD_KEY = "tanstack_router_reload:";

/**
 * Hands a chunk that didn't download to the page's own recovery. TanStack Router reloads the page
 * once by itself when a route's chunk is missing: a plain reload, which the service worker may answer
 * with the same old page, and which records nothing. Vite reports every failed dynamic import first
 * (`vite:preloadError`), so the router's reload is marked as done there, and the failure reaches the
 * route's error page (RouteErrorPage), which tells a replaced version from a dropped connection.
 */
export function handOverChunkErrors(target: Window = window) {
  target.addEventListener("vite:preloadError", (event) => {
    const error = (event as Event & { payload?: unknown }).payload;
    if (pageErrorKind(error) !== "chunk_load") return;
    try {
      sessionStorage.setItem(ROUTER_RELOAD_KEY + (error as Error).message, "1");
    } catch {
      // No storage: the router can't mark its reload either, and lets the error through.
    }
  });
}

/** This document has started its reload for a missing chunk. */
let reloading = false;
/** This document came back from the back/forward cache, so it is older than the tab's last reload. */
let restored = false;

if (typeof window !== "undefined") {
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    restored = true;
    reloading = false;
  });
}

/**
 * Whether an automatic reload may be what loaded this document. It always gives a page of navigation
 * type "reload"; Back, a link and a typed address don't. Unknown counts as yes.
 */
function mayComeFromReload(): boolean {
  if (restored) return false;
  try {
    const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    return !navigation || navigation.type === "reload";
  } catch {
    return true;
  }
}

/**
 * Whether this page may reload to replace its missing chunk. The build's mark (claimStaleBuildReload)
 * stops a reload that brought the same build back from repeating. But Back can bring up an old page
 * again from the browser's own cache, without asking the site, in a tab that has reloaded since. No
 * reload loaded that page, so it gets its own: what comes next is a page a reload loaded, which the
 * mark does stop.
 */
function claimChunkReload(build: string): boolean {
  const claimed = claimStaleBuildReload(build) || (!reloading && hasClaimedStaleBuildReload(build) && !mayComeFromReload());
  if (claimed) reloading = true;
  return claimed;
}

export type StaleBuildRecovery =
  /** The page is reloading onto the current version; show it loading. */
  | "reloading"
  /** The file is gone but the reload for it already happened (claimChunkReload): show the error. */
  | "gone"
  /** Not an old version's missing file, or it couldn't tell: the usual recovery. */
  | "none";

const checks = new WeakMap<object, Promise<StaleBuildRecovery>>();

/**
 * For a chunk that didn't download: when this page's version has been replaced, reloads once
 * (claimChunkReload) onto the current one, calling `onReload` first so it can be recorded. Asked
 * again for the same error (an error page remounting), it answers from the first check.
 */
export function recoverFromStaleBuild(error: unknown, onReload: () => void): Promise<StaleBuildRecovery> {
  if (pageErrorKind(error) !== "chunk_load") return Promise.resolve("none");
  const key = typeof error === "object" && error !== null ? error : null;
  const known = key ? checks.get(key) : undefined;
  if (known) return known;
  const check = (async (): Promise<StaleBuildRecovery> => {
    if (!(await isStaleBuild(error))) return "none";
    const build = pageBuild() ?? failedChunkUrl(error) ?? "unknown";
    if (!claimChunkReload(build)) return "gone";
    onReload();
    void reloadFromNetwork();
    return "reloading";
  })();
  if (key) checks.set(key, check);
  return check;
}
