"use client";

import { Wrench } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { QuestStatus } from "@/app/lib/quests/availability";
import { levelLabel, mapLabels, questName, sameNameHints } from "@/app/lib/quests/display";
import { questGraph } from "@/app/lib/quests/graph";
import type { QuestList, QuestSummary } from "@/app/lib/quests/types";
import { CompleteToggle, QuestBadges, StatePill, heading, lockedReason, panel } from "./quest-bits";

function QuestRow({
  quest,
  list,
  status,
  onToggle,
  disabled,
  nameOf,
  hint,
  hasGunsmithBuild,
}: {
  quest: QuestSummary;
  list: QuestList;
  status: QuestStatus | undefined;
  /** Tells it apart from quests with the same name. */
  hint: string | undefined;
  onToggle: (quest: QuestSummary) => void;
  disabled: boolean;
  nameOf: (id: string) => string;
  hasGunsmithBuild?: boolean;
}) {
  const name = questName(quest);
  const meta = [
    hint ?? null,
    levelLabel(quest.minPlayerLevel),
    ...quest.traderLevels.map((entry) => `${entry.trader} LL${entry.level}`),
    mapLabels(quest.maps, list.maps).join(", ") || null,
  ].filter(Boolean);
  const reason = status?.state === "locked" ? lockedReason(status, nameOf) : "";
  return (
    // On a phone the whole row opens the quest (its name's link stretches over it); the tick and
    // the build link sit above that.
    <li className="relative flex items-center gap-3 px-2 py-2 max-sm:has-[a:active]:bg-raised sm:px-3">
      <CompleteToggle
        name={name}
        completed={status?.state === "completed"}
        disabled={disabled}
        onToggle={() => onToggle(quest)}
        className="relative z-10"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {quest.slug ? (
            <Link
              href={`/quests/${quest.slug}`}
              className="min-w-0 text-sm font-semibold text-ink-strong underline-offset-2 hover:text-ink-title hover:underline max-sm:after:absolute max-sm:after:inset-0"
            >
              {name}
            </Link>
          ) : (
            <span className="min-w-0 text-sm font-semibold text-ink-strong">{name}</span>
          )}
          <QuestBadges quest={quest} />
          {hasGunsmithBuild && quest.slug && (
            <Link
              href={`/gun-builder/gunsmith/${quest.slug}`}
              className="relative z-10 inline-flex shrink-0 items-center gap-1 border border-line-2 bg-base px-1.5 py-0.5 text-3xs font-bold uppercase tracking-wider text-ink-soft transition-colors hover:border-accent hover:text-accent-hi"
              title={`Open ${name} build in Gun Builder`}
            >
              <Wrench className="h-2.5 w-2.5" aria-hidden />
              Build<span className="sr-only"> for {name}</span>
            </Link>
          )}
        </div>
        {meta.length > 0 && <p className="mt-0.5 text-xs text-ink-low">{meta.join(" · ")}</p>}
        {reason && <p className="mt-0.5 line-clamp-2 text-2xs text-ink-dim">Needs: {reason}</p>}
      </div>
      {/* Most rows are available: on a phone only the other states get a pill, leaving the name room. */}
      {status && <StatePill state={status.state} className={status.state === "available" ? "max-sm:hidden" : undefined} />}
    </li>
  );
}

/** Quests grouped under their trader, in the list's order, each with its complete toggle and status. */
export function QuestRows({
  quests,
  list,
  statuses,
  onToggle,
  disabled,
  nameOf,
  gunsmithSlugs,
}: {
  quests: QuestSummary[];
  list: QuestList;
  statuses: ReadonlyMap<string, QuestStatus> | null;
  onToggle: (quest: QuestSummary) => void;
  disabled: boolean;
  nameOf: (id: string) => string;
  gunsmithSlugs?: ReadonlySet<string>;
}) {
  const hints = sameNameHints(questGraph(list.quests), list.maps);
  const groups = new Map<string, QuestSummary[]>();
  for (const quest of quests) {
    const trader = quest.trader ?? "Other";
    const group = groups.get(trader);
    if (group) group.push(quest);
    else groups.set(trader, [quest]);
  }
  return (
    <div className="flex flex-col gap-5">
      {Array.from(groups, ([trader, entries]) => (
        <section key={trader} aria-label={`${trader} quests`} className="flex flex-col gap-2">
          <h3 className={heading}>
            {trader} <span className="text-ink-dim">· {entries.length}</span>
          </h3>
          <ul className={`${panel} divide-y divide-raised-2`}>
            {entries.map((quest) => (
              <QuestRow
                key={quest.id}
                quest={quest}
                list={list}
                status={statuses?.get(quest.id)}
                onToggle={onToggle}
                disabled={disabled}
                nameOf={nameOf}
                hint={hints.get(quest.id)}
                hasGunsmithBuild={Boolean(quest.slug && gunsmithSlugs?.has(quest.slug))}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
