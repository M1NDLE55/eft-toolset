import { createStart } from "@tanstack/react-start";
import { renderDataUnavailableAdapter } from "@/app/lib/render-errors";

/**
 * How the browser calls server functions: always asking the server. Their answers depend on the game
 * mode cookie, not only the URL, and browsers still hold copies from when the site let them be reused
 * for a year (see BROWSER_CACHE_CONTROL in src/app/lib/server/page-cache.ts), which may be another mode's.
 */
export const fetchServerFn: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-cache" });

export const startInstance = createStart(() => ({
  serializationAdapters: [renderDataUnavailableAdapter],
  serverFns: { fetch: fetchServerFn },
}));
