/**
 * Before Maps and Raid Briefing, /raid-planner was the interactive maps, so every old /raid-planner
 * URL goes to Maps: map pages, sketch share links, and saved plans (an account plan or one saved in
 * this browser). A saved id that turns out to be a briefing goes on from there in the browser, as
 * only the browser knows what a saved id is.
 */
const MOVED: [RegExp, string][] = [
  [/^\/raid-planner\/map\/([^/]+)\/?$/, "/maps/$1"],
  [/^\/raid-planner\/share\/([^/]+)\/?$/, "/maps/share/$1"],
  [/^\/raid-planner\/p\/([^/]+)\/?$/, "/maps/p/$1"],
  [/^\/raid-planner\/([^/]+)\/?$/, "/maps/sketch/$1"],
  [/^\/raid-planner\/?$/, "/maps"],
];

/** The new path of a moved page (query kept; the browser keeps the #p= fragment), or null. */
export function legacyRedirect(url: URL): string | null {
  for (const [pattern, target] of MOVED) {
    if (pattern.test(url.pathname)) {
      const next = new URL(url);
      next.pathname = url.pathname.replace(pattern, target);
      return next.href;
    }
  }
  return null;
}
