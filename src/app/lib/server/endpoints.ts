import { GET as tarkovGet, POST as tarkovPost } from "@/app/lib/api/tarkov-route";
import { authCallback, deleteAccount, devSignIn, getAccount, signIn, signInWithIntent, signOut } from "@/app/lib/account/routes";
import { PROTECTED_RESOURCE_PATH, protectedResourceGet, protectedResourceOptions } from "@/app/lib/mcp/protected-resource";
import sitemap, { sitemapXml } from "@/app/lib/seo/sitemap";
import { robotsTxt } from "@/app/lib/seo/robots";
import { questOgImage } from "@/app/quests/quest-og-image";
import { postUsage } from "@/app/lib/usage/endpoint";
import { getAdminStats, getDailyStats } from "@/app/lib/usage/admin";
import { EDGE_TTL, EDGE_TTL_HEADER } from "./edge-cache";
import { sharingEndpoint } from "@/app/lib/sharing/server/router";
import { GET as marketHistoryGet } from "@/app/lib/prices/history-route";
import { MARKET_HISTORY_PATH } from "@/app/lib/prices/market-history";
import { deleteKnight, deleteKnightFeedback, getKnight, getKnightHistory, postKnightChat, postKnightConfirm, postKnightFeedback } from "@/app/lib/knight/routes";
import { getKnightFeedbackList, KNIGHT_FEEDBACK_ADMIN_PATH, knightFeedbackItemEndpoint } from "@/app/lib/knight/feedback-admin-routes";

type Handler = (request: Request) => Response | Promise<Response>;

// Crawlers fetch these at most daily; both are rebuilt daily.
const CRAWLER_CACHE_CONTROL = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400";

const ROUTES: Record<string, Partial<Record<string, Handler>>> = {
  "/api/tarkov": { GET: tarkovGet, POST: tarkovPost },
  [MARKET_HISTORY_PATH]: { GET: marketHistoryGet },
  "/api/account": { GET: getAccount, DELETE: deleteAccount },
  "/api/account/sign-out": { POST: signOut },
  "/auth/sign-in": { GET: signIn, POST: signInWithIntent },
  "/auth/callback": { GET: authCallback },
  "/auth/dev-sign-in": { GET: devSignIn },
  "/api/usage": { POST: postUsage },
  "/api/knight": { GET: getKnight, DELETE: deleteKnight },
  "/api/knight/history": { GET: getKnightHistory },
  "/api/knight/chat": { POST: postKnightChat },
  "/api/knight/confirm": { POST: postKnightConfirm },
  "/api/knight/feedback": { POST: postKnightFeedback, DELETE: deleteKnightFeedback },
  "/api/admin/stats": { GET: getAdminStats },
  "/api/admin/stats/daily": { GET: getDailyStats },
  [KNIGHT_FEEDBACK_ADMIN_PATH]: { GET: getKnightFeedbackList },
  "/sitemap.xml": {
    GET: async () =>
      new Response(sitemapXml(await sitemap()), {
        headers: { "Content-Type": "application/xml", "Cache-Control": CRAWLER_CACHE_CONTROL, [EDGE_TTL_HEADER]: String(EDGE_TTL.daily) },
      }),
  },
  "/robots.txt": {
    GET: () =>
      new Response(robotsTxt(), {
        headers: { "Content-Type": "text/plain", "Cache-Control": CRAWLER_CACHE_CONTROL, [EDGE_TTL_HEADER]: String(EDGE_TTL.static) },
      }),
  },
};

const QUEST_IMAGE = /^\/quests\/([^/]+)\/(?:opengraph|twitter)-image$/;

/** A quest's share image (`/quests/<slug>/opengraph-image`, `/twitter-image`). */
export function isShareImage(pathname: string) {
  return QUEST_IMAGE.test(pathname);
}

function methodNotAllowed(allowed: string[]) {
  return new Response(null, { status: 405, headers: { Allow: allowed.join(", "), "Cache-Control": "no-store" } });
}

/**
 * The site's endpoints that aren't pages: the data API, account and sign-in routes, OAuth
 * protected-resource metadata, the sitemap, robots.txt and quest share images. Undefined for any
 * other path, which TanStack Start serves.
 */
export function endpointFor(request: Request): Handler | undefined {
  const { pathname } = new URL(request.url);
  const routes = ROUTES[pathname];
  if (routes) return routes[request.method] ?? (() => methodNotAllowed(Object.keys(routes)));
  const sharing = sharingEndpoint(request);
  if (sharing) return sharing;
  const feedback = knightFeedbackItemEndpoint(request);
  if (feedback) return feedback;

  if (pathname === PROTECTED_RESOURCE_PATH || pathname.startsWith(`${PROTECTED_RESOURCE_PATH}/`)) {
    if (request.method === "GET") return protectedResourceGet;
    if (request.method === "OPTIONS") return protectedResourceOptions;
    return () => methodNotAllowed(["GET", "OPTIONS"]);
  }

  const quest = QUEST_IMAGE.exec(pathname);
  if (quest && request.method === "GET") {
    return async () => {
      const response = await questOgImage(decodeURIComponent(quest[1]));
      // Share images are kept at the edge like the quest page they belong to (a 404 only briefly, see page-cache.ts).
      if (response.status === 200 || response.status === 404) response.headers.set(EDGE_TTL_HEADER, String(EDGE_TTL.daily));
      return response;
    };
  }
  return undefined;
}
