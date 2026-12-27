"use client";

import { ArrowRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { FloorPlanFigure } from "@/app/components/maps/floor-plan";
import type { FloorPlan, UndrawnMap } from "@/app/lib/maps/undrawn";
import { mapQuestsPath } from "@/app/lib/seo/map-quests";
import { Button } from "@/components/ui/button";

/** Why Raid Briefing shows a picture for this map instead of a raid to start. */
export function floorPlanBriefingNote(mapName: string) {
  return `${mapName} has no drawn map yet, so a raid can't be started on it here: objective marks, routes, spawns, drawing and map layers all need one.`;
}

/**
 * Raid Briefing's step 2 for a map with only the game's floor plan: the picture, and where its quests
 * and raid details are listed. Nothing here has a place on the picture, and there is no raid to start.
 */
export function FloorPlanBriefing({ map, available }: { map: UndrawnMap & { floorPlan: FloorPlan }; available?: number }) {
  return (
    <div className="flex flex-col gap-3">
      <FloorPlanFigure plan={map.floorPlan} mapName={map.name} detail={floorPlanBriefingNote(map.name)} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button asChild variant="outline" className="max-sm:w-full">
          <Link href={mapQuestsPath(map.key)}>
            {map.name} quests{available !== undefined ? ` (${available} available)` : ""}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
        <Button asChild variant="outline" className="max-sm:w-full">
          <Link href={`/maps/${map.key}`}>
            Extracts, entry key and bosses
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    </div>
  );
}
