"use client";

import type { KnightVisual } from "@/app/lib/knight/api-types";
import { AmmoChartCard } from "./ammo-chart-card";
import { BuildCard, WeaponCard } from "./build-card";
import { ItemCard, ItemListCard } from "./item-card";
import { MapMiniCard } from "./map-mini-card";
import { QuestCard, QuestProgressCard } from "./quest-card";
import { snapshotDate } from "./shared";

function KnightVisualCard({ visual, snapshot }: { visual: KnightVisual; snapshot: string | null }) {
  switch (visual.kind) {
    case "ammo_chart":
      return <AmmoChartCard visual={visual} snapshot={snapshot} />;
    case "item":
      return <ItemCard visual={visual} snapshot={snapshot} />;
    case "item_list":
      return <ItemListCard visual={visual} snapshot={snapshot} />;
    case "build":
      return <BuildCard visual={visual} snapshot={snapshot} />;
    case "weapon":
      return <WeaponCard visual={visual} snapshot={snapshot} />;
    case "map":
      return <MapMiniCard visual={visual} />;
    case "quest":
      return <QuestCard visual={visual} />;
    case "quest_progress":
      return <QuestProgressCard visual={visual} />;
    default:
      // A kind this build doesn't know yet (a newer server): skip it rather than break the message.
      return null;
  }
}

/**
 * The cards a Knight reply carries (an ammo chart, an item's prices, a build, a map…), stacked under
 * its text. `createdAt` is when the reply was written: a card from an earlier day is tagged as a
 * snapshot so its prices never pass for live ones. Without it (a reply still streaming) it is live.
 */
export function KnightVisuals({ visuals, createdAt }: { visuals: KnightVisual[] | undefined; createdAt?: number }) {
  const cards = (visuals ?? []).filter((visual): visual is KnightVisual => Boolean(visual && typeof visual === "object" && "kind" in visual));
  if (cards.length === 0) return null;
  const snapshot = snapshotDate(createdAt);
  return (
    <div className="flex min-w-0 flex-col gap-2.5" data-knight-visuals>
      {cards.map((visual, index) => (
        <KnightVisualCard key={`${visual.kind}-${index}`} visual={visual} snapshot={snapshot} />
      ))}
    </div>
  );
}
