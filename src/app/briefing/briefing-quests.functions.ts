import { createServerFn } from "@tanstack/react-start";
import { cacheAtEdge } from "@/app/lib/server/edge-response";
import { EDGE_TTL } from "@/app/lib/server/edge-cache";
import { requestGameMode } from "@/app/lib/server/request-mode";
import { loadBriefingQuests, briefingQuestIdsInput } from "./briefing-quests.server";

/** The details of a briefing's quests, for the visitor's game mode. */
export const fetchBriefingQuests = createServerFn({ method: "GET" })
  .validator((input: { ids: string[] }) => ({ ids: briefingQuestIdsInput(input?.ids) }))
  .handler(async ({ data }) => {
    cacheAtEdge(EDGE_TTL.daily);
    return loadBriefingQuests(requestGameMode(), data.ids);
  });
