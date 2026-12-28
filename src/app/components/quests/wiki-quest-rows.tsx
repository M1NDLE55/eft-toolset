import Link from "@/app/lib/navigation/link";
import type { WikiQuestSummary } from "@/app/lib/quests/types";
import { Badge, heading, panel } from "./quest-bits";

/** Wiki, seasonal-only, event and community goal badges of a quest only the wiki has so far. */
export function WikiQuestBadges({ quest }: { quest: Pick<WikiQuestSummary, "modes" | "event" | "communityGoal"> }) {
  return (
    <>
      <Badge title="From the wiki: tarkov.dev doesn't have this quest yet">Wiki</Badge>
      {quest.modes.length === 1 && quest.modes[0] === "pvp-season" && <Badge tone="plain">Seasonal only</Badge>}
      {quest.event && <Badge tone="plain">Event</Badge>}
      {quest.communityGoal && (
        <Badge tone="plain" title="All players work towards one shared target">
          Community goal
        </Badge>
      )}
    </>
  );
}

/** The quests only the wiki has so far, in play order. No tick or status: there's no tarkov.dev id to keep them by. */
export function WikiQuestRows({ quests }: { quests: WikiQuestSummary[] }) {
  return (
    <section aria-label="New quests from the wiki" className="flex flex-col gap-2">
      <h3 className={heading}>
        New, from the wiki <span className="text-ink-dim">· {quests.length}</span>
      </h3>
      <p className="text-xs text-ink-muted">
        tarkov.dev doesn&apos;t have these quests yet, so they can&apos;t be ticked off, and some details aren&apos;t known.
      </p>
      <ul className={`${panel} divide-y divide-raised-2`}>
        {quests.map((quest) => (
          <li key={quest.slug} className="relative px-3 py-2 max-sm:has-[a:active]:bg-raised">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                href={`/quests/${quest.slug}`}
                className="min-w-0 text-sm font-semibold text-ink-strong underline-offset-2 hover:text-ink-title hover:underline max-sm:after:absolute max-sm:after:inset-0"
              >
                {quest.name}
              </Link>
              <WikiQuestBadges quest={quest} />
            </div>
            <p className="mt-0.5 text-xs text-ink-low">{[quest.trader, quest.maps.join(", ")].filter(Boolean).join(" · ")}</p>
            {quest.after.length > 0 && <p className="mt-0.5 text-2xs text-ink-dim">After: {quest.after.join(" · ")}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
