/**
 * The query parameters each page reads. No page's server render reads the query (only the game mode
 * cookie, see DATA_ARCHITECTURE.md, "Page caching"); these are read in the browser, from the address
 * bar. Everything else on a page URL (fbclid, utm_*, gclid, cache busters) is dropped from the edge
 * cache key and from the URL the page renders from, so those visits share one cached copy and no
 * visitor's tracking id ends up in a copy served to others.
 *
 * A page that starts reading a new parameter must list it here.
 */
const PAGE_QUERY: readonly (readonly [path: RegExp, keys: readonly string[]])[] = [
  // The quest list's filters (src/app/lib/quests/page-state.ts).
  [/^\/quests\/?$/, ["view", "q", "trader", "map", "status", "min", "max", "kappa", "lk", "fir", "own", "scope", "layout"]],
  // The two builds compared (src/app/gun-builder/compare/compare-page.tsx).
  [/^\/gun-builder\/compare\/?$/, ["a", "b"]],
  // Why joining a plan or opening a share link failed (join-page.tsx, share-link-page.tsx).
  [/^\/(?:join|s\/[^/]+)\/?$/, ["error"]],
];

/**
 * Read on every page: the notice after signing in (src/app/components/account/signed-in-notice.tsx)
 * and the Settings window to open (src/app/components/settings/settings-dialog.tsx).
 */
const EVERY_PAGE: readonly string[] = ["account", "settings"];

/**
 * The page URL with only the query parameters the page reads, sorted by name (repeats keep their
 * order), so the same page asked for in different ways is one cache entry. The same URL object when
 * nothing changes.
 */
export function normalisePageUrl(url: URL): URL {
  if (!url.search) return url;
  const kept = new Set(EVERY_PAGE);
  for (const [path, keys] of PAGE_QUERY) if (path.test(url.pathname)) for (const key of keys) kept.add(key);
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) if (kept.has(key)) params.append(key, value);
  params.sort();
  const search = params.size ? `?${params}` : "";
  if (search === url.search) return url;
  const normalised = new URL(url);
  normalised.search = search;
  return normalised;
}
