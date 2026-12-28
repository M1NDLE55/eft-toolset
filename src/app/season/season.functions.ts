import { createServerFn } from "@tanstack/react-start";
import { getSeason } from "@/app/lib/api/tarkov-server";
import { readForRender } from "@/app/lib/api/server-render";
import { cacheAtEdge } from "@/app/lib/server/edge-response";
import { seasonTtl } from "./season-ttl";

/**
 * The current season, or null when it can't be read. A season's modifiers hardly change, so any copy
 * will do while tarkov.dev is down. Without one the page still has the season's start and rules, so it
 * renders without the modifiers and is cached only briefly.
 */
export const fetchSeason = createServerFn({ method: "GET" }).handler(async () => {
  const season = (await readForRender("Season page", getSeason, undefined, Number.POSITIVE_INFINITY)) ?? null;
  cacheAtEdge(seasonTtl(season));
  return season;
});
