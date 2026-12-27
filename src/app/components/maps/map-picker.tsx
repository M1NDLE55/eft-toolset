"use client";

import Link from "@/app/lib/navigation/link";
import { Check } from "lucide-react";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { floorPlanMaps, undrawnMaps } from "@/app/lib/maps/undrawn";
import { prefetchMap } from "@/app/lib/maps/prefetch";
import { useQuestSummary } from "@/app/lib/quests/summary";
import { plural } from "@/app/lib/seo/format";
import { briefingStartPath } from "@/app/lib/seo/map-quests";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { useGameMode } from "@/components/game-mode/context";
import { cn } from "@/lib/utils";
import { focusRing } from "./ui";
import { MapCardBody, mapCardClass } from "./map-card";

const gridClass = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,12em),1fr))] gap-3 text-xs";

/**
 * Raid Briefing's maps. A map with no drawing but a floor plan picture is offered too, marked as such:
 * picking it shows the picture instead of a raid to start.
 */
export function MapPicker({ selected, available, onPick }: {
  selected: string | null;
  available?: ReadonlyMap<string, number>;
  onPick: (mapKey: string) => void;
}) {
  const { gameMode } = useGameMode();
  return (
    <div role="group" aria-label="Choose a map" className={gridClass}>
      {mapConfigs.map((config) => {
        const active = selected === config.key;
        const count = available?.get(config.key) ?? 0;
        return (
          <button
            key={config.key}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(config.key)}
            onPointerEnter={() => prefetchMap(config, gameMode)}
            onFocus={() => prefetchMap(config, gameMode)}
            className={cn(mapCardClass, "border", active ? "border-accent ring-1 ring-accent" : "border-line-2 hover:border-accent")}
          >
            <MapCardBody config={config}>
              {available ? `${plural(count, "quest")} available` : plural(config.floors.length + 1, "level")}
            </MapCardBody>
            {active && <Check className="absolute right-2 top-2 size-5 bg-accent p-0.5 text-on-accent" aria-hidden />}
          </button>
        );
      })}
      {floorPlanMaps.map((map) => {
        const active = selected === map.key;
        const count = available?.get(map.key) ?? 0;
        return (
          <button
            key={map.key}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(map.key)}
            className={cn(mapCardClass, "border", active ? "border-accent ring-1 ring-accent" : "border-dashed border-line-2 hover:border-accent")}
          >
            <span className="text-sm font-bold text-ink-strong">{map.name}</span>
            <span className="text-2xs text-ink-muted">
              Floor plan only{available ? ` · ${plural(count, "quest")} available` : ""}
            </span>
            {active && <Check className="absolute right-2 top-2 size-5 bg-accent p-0.5 text-on-accent" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}

export function MapLinks({ plans }: { plans: readonly { mapKey: string }[] }) {
  const { summary, gameMode, progress, error, retry } = useQuestSummary();
  const counts = new Map<string, number>();
  for (const plan of plans) counts.set(plan.mapKey, (counts.get(plan.mapKey) ?? 0) + 1);

  return (
    <section aria-labelledby="maps-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="maps-heading" className="text-sm font-bold uppercase tracking-widest text-ink-title">Choose a map</h2>
        {error ? (
          <button type="button" onClick={retry} className="text-xs text-accent-hi">Retry loading quest counts</button>
        ) : (
          <Link href="/quests?view=available" className={cn("text-xs text-ink-muted hover:text-accent-hi", focusRing)}>{MODE_LABEL[gameMode]} · {progress.level ? `Lvl ${progress.level}` : "All levels"} · Available quests →</Link>
        )}
      </div>
      <ul className={gridClass}>
        {mapConfigs.map((config) => {
          const count = counts.get(config.key) ?? 0;
          const available = summary?.byMap.get(config.key) ?? 0;
          return (
            <li key={config.key} className="flex flex-col border border-line bg-panel">
              <Link
                href={`/maps/${config.key}`}
                onPointerEnter={() => prefetchMap(config, gameMode)}
                onFocus={() => prefetchMap(config, gameMode)}
                onTouchStart={() => prefetchMap(config, gameMode)}
                className={mapCardClass}
              >
                <MapCardBody config={config}>
                  {plural(config.floors.length + 1, "level")}{count > 0 && ` · ${plural(count, "saved plan")}`}
                </MapCardBody>
              </Link>
              <Link
                href={briefingStartPath(config.key)}
                aria-label={`Brief a raid on ${config.name}${summary ? `, ${plural(available, "available quest")}` : ""}`}
                className={cn("flex min-h-10 flex-wrap items-center justify-between gap-1 px-2 py-2 hover:bg-raised", focusRing)}
              >
                {summary && <span className={available ? "text-ink-strong" : "text-ink-muted"}>{plural(available, "quest")}</span>}
                <span className="ml-auto text-accent-hi">Brief →</span>
              </Link>
            </li>
          );
        })}
        {/* Maps with raid data but no drawing yet: their page lists the data (and the floor plan picture, if any), and there's nothing to draw on. */}
        {undrawnMaps.map((map) => (
          <li key={map.key} className="flex flex-col border border-line bg-panel">
            <Link href={`/maps/${map.key}`} className={mapCardClass}>
              <span className="text-sm font-bold text-ink-strong">{map.name}</span>
              <span className="text-2xs text-ink-muted">
                {map.floorPlan ? "Floor plan picture · no interactive map yet" : "No drawn map yet · bosses & raid details"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
