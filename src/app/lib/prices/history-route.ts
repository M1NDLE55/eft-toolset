import { isGameMode } from "@/components/game-mode/mode";
import { refresher } from "@/app/lib/api/refresher";
import { consumeRequestBudget, crossIsolateLimit } from "@/app/lib/api/rate-limit";
import { EDGE_TTL, EDGE_TTL_HEADER } from "@/app/lib/server/edge-cache";
import { isMarketItemId, type MarketHistoryAnswer } from "./market-history";

function errorResponse(message: string, code: string, status: number, extra: Record<string, string> = {}) {
  return Response.json({ error: { message, code } }, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra } });
}

/**
 * GET /api/prices/history?mode=<regular|pve|pvp-season>&item=<id>: an item's market history over the last 30
 * days, from the mode's refresher (market-history.ts). The same for everyone, so it is kept at the
 * edge; a recording is added at most hourly.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const gameMode = url.searchParams.get("mode");
  const item = url.searchParams.get("item");
  if (Array.from(url.searchParams.keys()).length !== 2 || !isGameMode(gameMode) || !isMarketItemId(item)) {
    return errorResponse("Expected the mode and item query parameters.", "INVALID_REQUEST", 400);
  }
  const limited = (await crossIsolateLimit(request, "web")) ?? consumeRequestBudget(request);
  if (!limited.allowed) return errorResponse("Too many requests.", "RATE_LIMITED", 429, { "Retry-After": String(limited.retryAfterSeconds) });

  const service = refresher(gameMode);
  if (!service) return errorResponse("Price history isn't available here.", "UNAVAILABLE", 503);
  let points;
  try {
    points = await service.marketHistory(gameMode, item);
  } catch (error) {
    console.warn("Market history couldn't be read.", error instanceof Error ? error.message : error);
    return errorResponse("Price history is temporarily unavailable.", "UNAVAILABLE", 503);
  }
  const answer: MarketHistoryAnswer = { item, points };
  return Response.json(answer, {
    headers: {
      "Cache-Control": `public, max-age=${EDGE_TTL.marketHistory}`,
      "X-Content-Type-Options": "nosniff",
      [EDGE_TTL_HEADER]: String(EDGE_TTL.marketHistory),
    },
  });
}
