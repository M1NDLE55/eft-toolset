import { useMemo } from "react";
import { mapPageKey } from "./maps";
import { getFloorPlanMap } from "@/app/lib/maps/undrawn";
import { questStates } from "@/app/lib/quests/availability";
import { questGraph } from "@/app/lib/quests/graph";
import { useQuestProgress } from "@/app/lib/quests/progress-store";
import { useQuestList } from "@/app/lib/quests/query";
import type { QuestList, QuestProgress } from "@/app/lib/quests/types";

export function questSummary(list: QuestList, progress: QuestProgress) {
  const states = questStates(questGraph(list.quests), progress);
  const byMap = new Map<string, number>();
  let available = 0;
  let completed = 0;
  for (const quest of list.quests) {
    const state = states.get(quest.id)?.state;
    if (state === "completed") completed++;
    if (state !== "available") continue;
    available++;
    // A quest may list multiple variants of the same map, e.g. day and night Factory. A map with only a
    // floor plan counts under its own key, as Raid Briefing offers it.
    const pages = new Set(quest.maps.map((key) => list.maps[key]?.page ?? mapPageKey(key) ?? (getFloorPlanMap(key) ? key : null)));
    for (const key of pages) if (key) byMap.set(key, (byMap.get(key) ?? 0) + 1);
  }
  return { completed, available, byMap };
}

export function useQuestSummary() {
  const { list, gameMode, hydrated, error, retry } = useQuestList();
  const progress = useQuestProgress(gameMode);
  const summary = useMemo(() => list && hydrated ? questSummary(list, progress) : null, [list, hydrated, progress]);
  return { list, summary, gameMode, progress, error, retry };
}
