"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { GunsmithTaskSummary } from "@/app/lib/builds/gunsmith-pages";
import { useGameMode } from "@/components/game-mode/context";
import { useQuestProgress } from "@/app/lib/quests/progress-store";
import { useHydrated } from "@/app/lib/storage/use-store";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import {
  FilterEmptyState,
  FilterPill,
  FilterResetButton,
  FilterSearchInput,
  ItemIconTile,
} from "@/app/components/reference/guide-primitives";
import { plural } from "@/app/lib/seo/format";
import { cn } from "@/lib/utils";

const GROUPS: { key: GunsmithTaskSummary["group"]; title: string; short: string }[] = [
  { key: "master", title: "Gunsmith Master", short: "Gunsmith Master" },
  { key: "weapon", title: "Gunsmith weapon tasks", short: "Weapon tasks" },
  { key: "other", title: "Other weapon build tasks", short: "Other tasks" },
];

export function GunsmithHubClient({ tasks }: { tasks: GunsmithTaskSummary[] }) {
  const hydrated = useHydrated();
  const { gameMode } = useGameMode();
  const progress = useQuestProgress(gameMode);
  const completedSet = useMemo(
    () => (hydrated ? new Set(progress.completed) : new Set<string>()),
    [hydrated, progress.completed]
  );

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [groupFilter, setGroupFilter] = useState<GunsmithTaskSummary["group"] | "">("");
  const [hideCompleted, setHideCompleted] = useState(false);

  const completedCount = useMemo(
    () => (hydrated ? tasks.filter((task) => task.id && completedSet.has(task.id)).length : 0),
    [hydrated, tasks, completedSet]
  );

  const groupCounts = useMemo(() => {
    const counts = new Map<GunsmithTaskSummary["group"], number>();
    for (const task of tasks) counts.set(task.group, (counts.get(task.group) ?? 0) + 1);
    return GROUPS.map((group) => ({ ...group, count: counts.get(group.key) ?? 0 })).filter((group) => group.count > 0);
  }, [tasks]);

  const phrase = deferredQuery.trim().toLowerCase();
  const hasFilters = Boolean(phrase || groupFilter || hideCompleted);

  const filtered = useMemo(() => {
    return tasks.filter((task) => {
      if (groupFilter && task.group !== groupFilter) return false;
      if (hideCompleted && task.id && completedSet.has(task.id)) return false;
      if (!phrase) return true;
      return (
        task.name.toLowerCase().includes(phrase) ||
        task.weapons.some((weapon) => weapon.toLowerCase().includes(phrase)) ||
        (task.trader?.toLowerCase().includes(phrase) ?? false)
      );
    });
  }, [tasks, groupFilter, hideCompleted, completedSet, phrase]);

  function clearFilters() {
    setQuery("");
    setGroupFilter("");
    setHideCompleted(false);
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Search & filter toolbar */}
      <div className="flex flex-col gap-3 border border-line bg-panel p-3 sm:p-4">
        <FilterSearchInput
          value={query}
          onChange={setQuery}
          label="Search Gunsmith tasks or weapons"
          placeholder="Search tasks or weapons…"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {groupCounts.length > 1 && (
            <>
              <FilterPill active={groupFilter === ""} onClick={() => setGroupFilter("")} className="max-sm:h-10">
                All ({tasks.length})
              </FilterPill>
              {groupCounts.map((group) => {
                const active = groupFilter === group.key;
                return (
                  <FilterPill
                    key={group.key}
                    active={active}
                    onClick={() => setGroupFilter(active ? "" : group.key)}
                    className="max-sm:h-10"
                  >
                    {group.short} <span className="text-ink-low">· {group.count}</span>
                  </FilterPill>
                );
              })}
            </>
          )}
          {completedCount > 0 && (
            <>
              <span aria-hidden className="mx-1 h-4 w-px bg-line-2" />
              <FilterPill active={hideCompleted} onClick={() => setHideCompleted((on) => !on)} className="max-sm:h-10">
                Hide done ({completedCount})
              </FilterPill>
            </>
          )}
          {hasFilters && <FilterResetButton onClick={clearFilters} className="ml-auto max-sm:h-10 max-sm:px-3" />}
        </div>
      </div>

      {hasFilters && (
        <p className="text-xs text-ink-muted">
          Showing <strong className="font-semibold text-ink-strong">{plural(filtered.length, "build task")}</strong>
        </p>
      )}

      {filtered.length === 0 ? (
        <FilterEmptyState message="No Gunsmith tasks match these filters." onClear={clearFilters} />
      ) : (
        GROUPS.map((group) => {
          const list = filtered.filter((task) => task.group === group.key);
          if (list.length === 0) return null;
          return (
            <section key={group.key} aria-labelledby={`group-${group.key}`} className="flex flex-col gap-3">
              <h2 id={`group-${group.key}`} className={SECTION_HEADING}>
                {group.title} <span className="text-ink-dim">· {list.length}</span>
              </h2>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {list.map((task) => {
                  const done = Boolean(task.id && completedSet.has(task.id));
                  const thumb = task.weaponItems?.[0]?.gridImageLink ?? null;
                  return (
                    <li key={task.slug}>
                      <Link
                        href={`/gun-builder/gunsmith/${task.slug}`}
                        className={cn(
                          "group flex items-center gap-3 border bg-panel p-3 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent",
                          done ? "border-emerald-900/50 opacity-75 hover:opacity-100" : "border-line"
                        )}
                      >
                        <ItemIconTile src={thumb} width={64} height={40} className="h-10 w-16" imageClassName="max-h-9 p-0.5">
                          <span className="text-3xs font-bold uppercase tracking-widest text-ink-faint">
                            {task.part ? `Pt ${task.part}` : "Build"}
                          </span>
                        </ItemIconTile>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="line-clamp-2 text-sm font-semibold leading-snug text-ink-strong group-hover:text-ink-title">
                              {task.name}
                            </span>
                            {done && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 border border-emerald-900/60 bg-emerald-950/40 px-1.5 py-0.5 text-2xs font-bold sm:text-4xs uppercase tracking-wider text-emerald-300">
                                <Check className="h-2.5 w-2.5" aria-hidden />
                                Done
                              </span>
                            )}
                          </span>
                          <span className="line-clamp-2 text-xs text-ink-muted">
                            <strong className="font-medium text-ink-soft">{task.weapons.join(", ")}</strong>
                            {task.trader && ` · ${task.trader}`}
                            {task.minPlayerLevel > 0 && ` · Lvl ${task.minPlayerLevel}`}
                            {task.faction && ` · ${task.faction} only`}
                          </span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
