"use client";

import { ExternalLink, MapPin, X } from "lucide-react";
import type { QuestDetail } from "@/app/lib/quests/types";
import { mapPageKey } from "@/app/lib/quests/maps";
import { questName } from "@/app/lib/quests/display";
import type { BriefingQuest } from "@/app/briefing/briefing-quests.server";
import { QuestBadges } from "@/app/components/quests/quest-bits";
import { QuestCompleteCheck, QuestTrackingNotice } from "@/app/components/quests/quest-tracker";
import { basicRewards, QuestBody, questMetaParts } from "@/app/components/quests/quest-body";
import { Button } from "@/components/ui/button";

/** Keys the quest needs on this map: the quest's own list, and any its objectives name. */
export function questKeysOn(detail: QuestDetail, mapKey: string): string[] {
  const listed = detail.quest.keys.filter((entry) => !entry.map || mapPageKey(entry.map) === mapKey).flatMap((entry) => entry.keys);
  const named = detail.objectives
    .filter((objective) => objective.maps.length === 0 || objective.maps.some((key) => mapPageKey(key) === mapKey))
    .flatMap((objective) => objective.requiredKeys.flat());
  return [...new Set([...listed, ...named])];
}

/**
 * One quest in a briefing, as its quest page shows it (src/app/components/quests/quest-body.tsx):
 * a compact header (a tick to mark it complete, name, trader, badges) with icon buttons to see it
 * on the map, open its quest page or remove it, then
 * everything the quest page has but its written summary, objectives ticked off with the player's
 * quest progress and wiki pictures that open full size.
 */
export function QuestPanel({
  quest: { detail, wiki, buildPage },
  color,
  mapKey,
  onShowOnMap,
  onRemove,
  onCompleted,
}: {
  quest: BriefingQuest;
  /** The quest's colour on the map. */
  color: string;
  mapKey: string;
  onShowOnMap?: () => void;
  onRemove?: () => void;
  /** After the player ticked the quest complete here. */
  onCompleted?: () => void;
}) {
  const { quest } = detail;
  const name = questName(quest);
  const here = detail.objectives.some((objective) => objective.locations.some((location) => mapPageKey(location.map) === mapKey));
  const headingId = `quest-${quest.id}`;
  const rewards = basicRewards(detail);
  const metaLine = [questMetaParts(detail, { experience: false }).join(" · "), rewards.length > 0 ? `(${rewards.join(" | ")})` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <article className="flex flex-col gap-8 p-4" aria-labelledby={headingId}>
      <header className="flex flex-col gap-2">
        <div className="flex items-start gap-1">
          {/* The 40px target overhangs the 24px box, which lines up with the name. */}
          <QuestCompleteCheck quest={{ id: quest.id, name }} onCompleted={onCompleted} className="-my-2 -ml-2" />
          <div className="min-w-0 flex-1">
            <h2 id={headingId} className="flex items-start gap-2 text-base font-bold uppercase tracking-wider text-ink-title">
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
              {name}
            </h2>
          </div>
          <div className="-mr-2 -mt-2 flex shrink-0 items-center">
            {here && onShowOnMap && (
              <Button size="icon" variant="ghost" onClick={onShowOnMap} title="Show on map" className="size-9 text-accent hover:text-accent-hi">
                <MapPin aria-hidden />
                <span className="sr-only">Show {name} on the map</span>
              </Button>
            )}
            {quest.slug && (
              <Button size="icon" variant="ghost" asChild className="size-9" title="Open the quest page">
                <a href={`/quests/${quest.slug}`} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden />
                  <span className="sr-only">Open the {name} quest page</span>
                </a>
              </Button>
            )}
            {onRemove && (
              <Button size="icon" variant="ghost" onClick={onRemove} title="Remove from this raid" className="size-9">
                <X aria-hidden />
                <span className="sr-only">Remove {name} from this raid</span>
              </Button>
            )}
          </div>
        </div>
        {/* Below the buttons, so it has the panel's whole width and stays on one line. */}
        <div className="flex flex-col gap-1.5 text-sm text-ink-muted">
          <p className="truncate" title={metaLine}>
            {metaLine}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <QuestBadges quest={quest} />
          </div>
        </div>
        {/* Takes no room until it has something to say. */}
        <QuestTrackingNotice className="-mt-2 has-[p]:mt-0" />
      </header>

      <QuestBody detail={detail} wiki={wiki} buildPage={buildPage} level={3} idPrefix={`${headingId}-`} layout="briefing" />
    </article>
  );
}
