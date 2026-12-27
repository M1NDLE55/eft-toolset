import { EDGE_TTL } from "@/app/lib/server/edge-cache";
import type { Season } from "@/app/lib/season/season";

/** How long the season page is kept: only briefly when it was rendered without its modifiers. */
export function seasonTtl(season: Season | null | undefined) {
  return season ? EDGE_TTL.daily : EDGE_TTL.behind;
}
