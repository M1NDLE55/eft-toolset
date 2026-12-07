"use client";

import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { questStates, type QuestState } from "@/app/lib/quests/availability";
import { filterQuests } from "@/app/lib/quests/filters";
import { questGraph } from "@/app/lib/quests/graph";
import { useQuestProgress } from "@/app/lib/quests/progress-store";
import { useQuestList } from "@/app/lib/quests/query";
import type { QuestSummary } from "@/app/lib/quests/types";
import { MAX_RAID_QUESTS } from "@/app/lib/maps/plan-kind";
import { useHydrated } from "@/app/lib/storage/use-store";
import { QuestBadges, StatePill } from "@/app/components/quests/quest-bits";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { focusRing } from "@/app/components/maps/ui";
import { cn } from "@/lib/utils";

const GROUPS: { state: QuestState; title: string; open: boolean }[] = [
  { state: "available", title: "Available to you", open: true },
  { state: "locked", title: "Locked", open: false },
  { state: "completed", title: "Done", open: false },
  { state: "failed", title: "Failed", open: false },
];

/** The quests on a map, grouped by where they stand for the player, available first. */
export function useMapQuests(mapKey: string | null) {
  const query = useQuestList();
  const hydrated = useHydrated();
  const progress = useQuestProgress(query.gameMode);
  const list = query.list;
  const statuses = useMemo(() => (list && hydrated ? questStates(questGraph(list.quests), progress) : null), [list, hydrated, progress]);
  const quests = useMemo(() => (list && mapKey ? filterQuests(list, { map: mapKey, ownFaction: true }, statuses ?? undefined) : []), [list, mapKey, statuses]);
  return { query, list, statuses, quests, progress };
}

/**
 * Picks quests for a raid on one map: a searchable list of the quests with objectives there,
 * the ones available to the player first (from their progress on the Quests page).
 */
export function QuestPicker({
  mapKey,
  selected,
  onToggle,
  className,
  scroll = false,
}: {
  mapKey: string;
  selected: readonly string[];
  onToggle: (quest: QuestSummary) => void;
  className?: string;
  /**
   * For a dialog: the search stays put and only the list scrolls, so the list's scrollbar starts
   * below the search and the search's focus ring isn't clipped. Needs a height-limited flex parent.
   */
  scroll?: boolean;
}) {
  const { query, statuses, quests, progress } = useMapQuests(mapKey);
  const [text, setText] = useState("");
  const chosen = new Set(selected);
  const full = selected.length >= MAX_RAID_QUESTS;
  const shown = text.trim() && query.list ? filterQuests({ ...query.list, quests }, { text }) : quests;

  if (query.error && !query.list) {
    return (
      <div className={cn("flex flex-col items-start gap-2 border border-line-2 p-4 text-sm", className)}>
        <p className="text-red-200">The quests couldn&apos;t be loaded.</p>
        <Button size="sm" variant="outline" onClick={query.retry}>
          Try again
        </Button>
      </div>
    );
  }
  if (!query.list) {
    return (
      <div className={cn("flex flex-col gap-2", className)} aria-busy="true">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="h-14 animate-pulse border border-line bg-panel" />
        ))}
      </div>
    );
  }

  const grouped = GROUPS.map((group) => ({
    ...group,
    quests: shown.filter((quest) => (statuses?.get(quest.id)?.state ?? "available") === group.state),
  })).filter((group) => group.quests.length > 0);

  return (
    <div className={cn("flex flex-col gap-3", scroll && "min-h-0", className)}>
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-low" aria-hidden />
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Search quests, traders or items"
          aria-label="Search quests"
          className="pl-9 max-sm:text-base"
        />
      </div>
      {statuses && quests.length > 0 && progress.completed.length === 0 && (
        <p className="shrink-0 text-xs text-ink-muted">
          Tip: mark the quests you&apos;ve done on the{" "}
          <Link href="/quests" className="text-accent-hi underline underline-offset-2">
            Quests page
          </Link>{" "}
          and only the ones you can take show as available.
        </p>
      )}
      <div className={cn("flex flex-col gap-3", scroll && "-mx-1 -mb-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1")}>
        {grouped.length === 0 && <p className="border border-dashed border-line-2 p-4 text-sm text-ink-muted">No quests match.</p>}
        {grouped.map((group) => (
          <details key={group.state} open={group.open || Boolean(text.trim()) || group.quests.some((quest) => chosen.has(quest.id))} className="group/section flex flex-col gap-2">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-3xs font-bold uppercase tracking-widest text-accent-hi">
              {group.title} · {group.quests.length}
            </summary>
            <ul className="mt-2 flex flex-col gap-1.5">
              {group.quests.map((quest) => {
                const on = chosen.has(quest.id);
                const status = statuses?.get(quest.id);
                return (
                  <li key={quest.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      disabled={!on && full}
                      onClick={() => onToggle(quest)}
                      className={cn(
                        "flex w-full items-center gap-3 border px-3 py-2.5 text-left transition-colors disabled:opacity-50",
                        on ? "border-accent bg-accent-deep" : "border-line-2 bg-base hover:border-line-3",
                        focusRing
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center border",
                          on ? "border-accent bg-accent text-base" : "border-line-3"
                        )}
                        aria-hidden
                      >
                        {on && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm font-semibold text-ink-strong">{quest.name}</span>
                        <span className="flex flex-wrap items-center gap-1.5 text-3xs uppercase tracking-widest text-ink-muted">
                          {quest.trader && <span>{quest.trader}</span>}
                          {quest.minPlayerLevel > 1 && <span>Level {quest.minPlayerLevel}</span>}
                          <QuestBadges quest={quest} />
                        </span>
                      </span>
                      {status && status.state !== "available" && <StatePill state={status.state} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        ))}
      </div>
      {full && <p className="shrink-0 text-xs text-ink-muted">A briefing holds up to {MAX_RAID_QUESTS} quests.</p>}
    </div>
  );
}
