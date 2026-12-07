import { createServerFn } from "@tanstack/react-start";
import { cacheAtEdge } from "@/app/lib/server/edge-response";
import { EDGE_TTL } from "@/app/lib/server/edge-cache";
import { requestGameMode } from "@/app/lib/server/request-mode";
import { loadMapQuestsPage } from "./map-quests.server";

export const fetchMapQuestsPage = createServerFn({ method: "GET" })
  .validator((input: { map: string }) => ({ map: String(input.map) }))
  .handler(async ({ data }) => {
    cacheAtEdge(EDGE_TTL.daily);
    return loadMapQuestsPage(requestGameMode(), data.map);
  });
