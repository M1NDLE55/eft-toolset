"use client";

import { ExternalLink, MapPin, X } from "lucide-react";
import Image from "@/app/lib/navigation/image";
import type { QuestDetail } from "@/app/lib/quests/types";
import { mapPageKey } from "@/app/lib/quests/maps";
import { questName } from "@/app/lib/quests/display";
import type { BriefingQuest } from "@/app/briefing/briefing-quests.server";
import { QuestBadges } from "@/app/components/quests/quest-bits";
import { QuestBody, questMetaParts } from "@/app/components/quests/quest-body";
import { PageMedia } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { questColor } from "./quest-markers";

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
 * the quest's header, with a link to its quest page and a button to see it on the map, then
 * everything the quest page has but its written summary, objectives ticked off with the player's
 * quest progress and wiki pictures that open full size.
 */
export function QuestPanel({
  quest: { detail, wiki, buildPage },
  index,
  mapKey,
  onShowOnMap,
  onRemove,
}: {
  quest: BriefingQuest;
  index: number;
  mapKey: string;
  onShowOnMap?: () => void;
  onRemove?: () => void;
}) {
  const { quest } = detail;
  const name = questName(quest);
  const here = detail.objectives.some((objective) => objective.locations.some((location) => mapPageKey(location.map) === mapKey));
  const headingId = `quest-${quest.id}`;
  return (
    <article className="flex flex-col gap-8 p-4" aria-labelledby={headingId}>
      <header className="flex flex-col gap-3">
        <div className="flex items-start gap-4">
          {quest.image && (
            <PageMedia className="hidden shrink-0 sm:flex">
              <Image src={quest.image} alt="" width={112} height={64} className="h-16 w-auto object-cover" />
            </PageMedia>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h2 id={headingId} className="flex items-start gap-2 text-xl font-black uppercase tracking-widest text-ink-title">
              <span className="mt-2 size-3 shrink-0 rounded-full" style={{ background: questColor(index) }} aria-hidden />
              {name}
            </h2>
            <div className="flex flex-col gap-1.5 text-sm text-ink-muted">
              <p>{questMetaParts(detail, { experience: false }).join(" · ")}</p>
              <div className="flex flex-wrap gap-1.5">
                <QuestBadges quest={quest} />
              </div>
            </div>
          </div>
          <div className="-mr-2 -mt-2 flex shrink-0 items-center">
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
        {here && onShowOnMap && (
          <Button size="sm" onClick={onShowOnMap} className="self-start">
            <MapPin aria-hidden /> Show on map
          </Button>
        )}
        {!here && <p className="text-xs text-ink-muted">The data doesn&apos;t mark where this quest&apos;s objectives are on the map.</p>}
      </header>

      <QuestBody detail={detail} wiki={wiki} buildPage={buildPage} level={3} idPrefix={`${headingId}-`} layout="briefing" />
    </article>
  );
}
