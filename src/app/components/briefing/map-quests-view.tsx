"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { ArrowRight, Check, KeyRound } from "lucide-react";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { Badge, heading } from "@/app/components/quests/quest-bits";
import { useQuestProgress } from "@/app/lib/quests/progress-store";
import { useHydrated } from "@/app/lib/storage/use-store";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import type { GameMode } from "@/components/game-mode/mode";
import { briefingStartPath, type MapQuest, type MapQuestsData } from "@/app/lib/seo/map-quests";
import { plural } from "@/app/lib/seo/format";
import { cn } from "@/lib/utils";
import {
  FilterEmptyState,
  FilterPill,
  FilterResetButton,
  FilterSearchInput,
  ItemNameLink,
  liveModeNote,
} from "@/app/components/reference/guide-primitives";

function QuestRow({
  quest,
  mapKey,
  keyItems,
  done,
  canBrief,
}: {
  quest: MapQuest;
  mapKey: string;
  keyItems: MapQuestsData["keyItems"];
  done: boolean;
  canBrief: boolean;
}) {
  const keys = quest.keys.flatMap((id) => (keyItems[id] ? [{ id, ...keyItems[id] }] : []));
  return (
    <li
      className={cn(
        "flex items-start gap-3 px-3 py-2.5 transition-colors hover:bg-accent-deep sm:items-center sm:gap-4",
        done && "opacity-70 hover:opacity-100"
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {quest.slug ? (
            <Link
              href={`/quests/${quest.slug}`}
              className="text-sm font-semibold text-ink-strong underline-offset-2 hover:text-ink-title hover:underline max-sm:inline-flex max-sm:min-h-9 max-sm:items-center"
            >
              {quest.name}
            </Link>
          ) : (
            <span className="text-sm font-semibold text-ink-strong">{quest.name}</span>
          )}
          {quest.level > 1 && <span className="text-xs tabular-nums text-ink-muted">Lvl {quest.level}</span>}
          {done && (
            <span className="inline-flex shrink-0 items-center gap-0.5 border border-emerald-900/60 bg-emerald-950/40 px-1.5 py-0.5 text-4xs font-bold uppercase tracking-wider text-emerald-300">
              <Check className="h-2.5 w-2.5" aria-hidden />
              Done
            </span>
          )}
          {quest.kappa && <Badge>Kappa</Badge>}
          {quest.lightkeeper && <Badge tone="plain">Lightkeeper</Badge>}
          {quest.faction && <Badge tone="plain">{quest.faction} only</Badge>}
        </div>
        {keys.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
            <span className="text-3xs font-bold uppercase tracking-wider text-ink-low">Key</span>
            {keys.map((key, index) => (
              <span key={key.id} className="inline-flex items-center gap-1">
                {index > 0 && (
                  <span aria-hidden className="text-3xs text-ink-dim">
                    or
                  </span>
                )}
                <span className="inline-flex items-center gap-1 border border-line-2 bg-base px-1.5 py-0.5 max-sm:min-h-9">
                  {key.image && (
                    <Image src={key.image} alt="" width={18} height={18} className="size-4 object-contain" />
                  )}
                  <ItemNameLink name={key.name} slug={key.slug} className="text-xs text-ink-soft max-sm:py-2" />
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
      {canBrief && (
      <Link
        href={briefingStartPath(mapKey, quest.id)}
        rel="nofollow"
        title={`Plan a raid with ${quest.name}`}
        className="inline-flex shrink-0 items-center gap-1 px-2 py-1 text-3xs font-bold uppercase tracking-widest text-accent transition-colors hover:bg-accent-wash hover:text-accent-hi focus-visible:outline-2 focus-visible:outline-accent max-sm:-my-1 max-sm:min-h-10 max-sm:px-3"
      >
        <span className="hidden sm:inline">Plan raid</span>
        <span className="sm:hidden">Raid</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
      )}
    </li>
  );
}

export function MapQuestsView({
  gameMode,
  map,
  quests,
  keyItems,
  canBrief = true,
}: {
  gameMode: GameMode;
  map: MapQuestsData["map"];
  quests: MapQuest[];
  keyItems: MapQuestsData["keyItems"];
  /** False on a map with no drawing: a raid can't be briefed there, so rows don't offer one. */
  canBrief?: boolean;
}) {
  const { switching, current } = useServerModeSync(gameMode);
  const hydrated = useHydrated();
  const progress = useQuestProgress(gameMode);
  const completedSet = useMemo(
    () => (hydrated ? new Set(progress.completed) : new Set<string>()),
    [hydrated, progress.completed]
  );

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [selectedTrader, setSelectedTrader] = useState("");
  const [kappaOnly, setKappaOnly] = useState(false);
  const [keysOnly, setKeysOnly] = useState(false);
  const [lightkeeperOnly, setLightkeeperOnly] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  const [showAllKeys, setShowAllKeys] = useState(false);

  const traderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const quest of quests) {
      const trader = quest.trader ?? "Other";
      counts.set(trader, (counts.get(trader) ?? 0) + 1);
    }
    return Array.from(counts, ([name, count]) => ({ name, count }));
  }, [quests]);

  const allKeys = useMemo(
    () =>
      Object.entries(keyItems)
        .map(([id, item]) => ({ id, ...item }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [keyItems]
  );

  const doneCount = useMemo(
    () => (hydrated ? quests.filter((quest) => completedSet.has(quest.id)).length : 0),
    [hydrated, quests, completedSet]
  );
  const kappaCount = useMemo(() => quests.filter((quest) => quest.kappa).length, [quests]);
  const withKeyCount = useMemo(() => quests.filter((quest) => quest.keys.length > 0).length, [quests]);
  const anyLightkeeper = useMemo(() => quests.some((quest) => quest.lightkeeper), [quests]);

  const phrase = deferredQuery.trim().toLowerCase();
  const hasFilters = Boolean(phrase || selectedTrader || kappaOnly || keysOnly || lightkeeperOnly || hideDone);

  const filtered = useMemo(() => {
    return quests.filter((quest) => {
      if (selectedTrader && (quest.trader ?? "Other") !== selectedTrader) return false;
      if (kappaOnly && !quest.kappa) return false;
      if (keysOnly && quest.keys.length === 0) return false;
      if (lightkeeperOnly && !quest.lightkeeper) return false;
      if (hideDone && completedSet.has(quest.id)) return false;
      if (!phrase) return true;
      return (
        quest.name.toLowerCase().includes(phrase) ||
        (quest.trader?.toLowerCase().includes(phrase) ?? false) ||
        quest.keys.some((id) => keyItems[id]?.name.toLowerCase().includes(phrase))
      );
    });
  }, [quests, selectedTrader, kappaOnly, keysOnly, lightkeeperOnly, hideDone, completedSet, phrase, keyItems]);

  const grouped = useMemo(() => {
    const traders = new Map<string, MapQuest[]>();
    for (const quest of filtered) {
      const trader = quest.trader ?? "Other";
      const list = traders.get(trader);
      if (list) list.push(quest);
      else traders.set(trader, [quest]);
    }
    return Array.from(traders);
  }, [filtered]);

  function clearFilters() {
    setQuery("");
    setSelectedTrader("");
    setKappaOnly(false);
    setKeysOnly(false);
    setLightkeeperOnly(false);
    setHideDone(false);
  }

  return (
    <div className={cn("flex flex-col gap-6 transition-opacity", switching && "opacity-50")} aria-busy={switching}>
      {/* Quest keys quick reference strip */}
      {allKeys.length > 0 && (
        <section aria-labelledby="map-quest-keys" className="flex flex-col gap-2.5 border border-line bg-panel p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="map-quest-keys" className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-accent">
              <KeyRound className="h-3.5 w-3.5" aria-hidden />
              Quest keys needed on {map.name} · {allKeys.length}
            </h2>
            <Link
              href={`/keys/${map.key}`}
              className="inline-flex items-center gap-1 text-3xs font-bold uppercase tracking-widest text-accent-hi hover:underline underline-offset-2 max-sm:min-h-10"
            >
              All {map.name} keys &amp; prices <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {(showAllKeys ? allKeys : allKeys.slice(0, 6)).map((key) => (
              <li key={key.id}>
                <ItemNameLink
                  name={key.name}
                  slug={key.slug}
                  className="inline-flex items-center gap-1.5 border border-line-2 bg-base px-2 py-1 text-xs text-ink-soft max-sm:min-h-9"
                  linkClassName="transition-colors hover:border-accent hover:text-ink-title"
                >
                  {key.image && <Image src={key.image} alt="" width={18} height={18} className="size-4 object-contain" />}
                  <span>{key.name}</span>
                </ItemNameLink>
              </li>
            ))}
            {allKeys.length > 6 && (
              <li>
                <button
                  type="button"
                  onClick={() => setShowAllKeys((open) => !open)}
                  className="inline-flex h-full items-center border border-accent-line bg-accent-wash px-2.5 py-1 text-3xs font-bold uppercase tracking-widest text-accent-hi hover:border-accent max-sm:min-h-9"
                >
                  {showAllKeys ? "Show fewer" : `+${allKeys.length - 6} more`}
                </button>
              </li>
            )}
          </ul>
        </section>
      )}

      {/* Search & filter bar */}
      <div className="flex flex-col gap-3 border border-line bg-panel p-3 sm:p-4">
        <FilterSearchInput
          value={query}
          onChange={setQuery}
          label={`Search quests or keys on ${map.name}`}
          placeholder={`Search ${map.name} quests or keys…`}
        />

        {/* Trader pills */}
        {traderCounts.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterPill active={selectedTrader === ""} onClick={() => setSelectedTrader("")}>
              All traders
            </FilterPill>
            {traderCounts.map((trader) => {
              const active = selectedTrader === trader.name;
              return (
                <FilterPill key={trader.name} active={active} onClick={() => setSelectedTrader(active ? "" : trader.name)}>
                  {trader.name} <span className="text-ink-low">· {trader.count}</span>
                </FilterPill>
              );
            })}
          </div>
        )}

        {/* Flag toggles */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
          {kappaCount > 0 && (
            <FilterPill active={kappaOnly} onClick={() => setKappaOnly((on) => !on)}>
              Kappa · {kappaCount}
            </FilterPill>
          )}
          {withKeyCount > 0 && (
            <FilterPill active={keysOnly} onClick={() => setKeysOnly((on) => !on)}>
              Needs key · {withKeyCount}
            </FilterPill>
          )}
          {anyLightkeeper && (
            <FilterPill active={lightkeeperOnly} onClick={() => setLightkeeperOnly((on) => !on)}>
              Lightkeeper
            </FilterPill>
          )}
          {doneCount > 0 && (
            <FilterPill active={hideDone} onClick={() => setHideDone((on) => !on)}>
              Hide done · {doneCount}
            </FilterPill>
          )}
          {hasFilters && <FilterResetButton onClick={clearFilters} className="ml-auto" />}
        </div>
      </div>

      {/* Status line */}
      <p className="text-xs text-ink-muted">
        Showing <strong className="font-semibold text-ink-strong">{plural(filtered.length, "quest")}</strong>
        {" · "}sorted by level
        {" · "}
        {liveModeNote(switching, current, gameMode, { noun: "quests", live: false })}
        {doneCount > 0 && ` · ${doneCount} completed`}
      </p>

      {/* Quest groups */}
      {grouped.length === 0 ? (
        <FilterEmptyState message={`No ${map.name} quests match these filters.`} onClear={clearFilters} />
      ) : (
        <div className="flex flex-col gap-6">
          {grouped.map(([trader, list]) => (
            <section key={trader} aria-labelledby={`trader-${trader}`} className="flex flex-col gap-2.5">
              <h2 id={`trader-${trader}`} className={heading}>
                {trader} <span className="text-ink-dim">· {list.length}</span>
              </h2>
              <ul className="divide-y divide-raised-2 border border-line bg-panel">
                {list.map((quest) => (
                  <QuestRow
                    key={quest.id}
                    quest={quest}
                    mapKey={map.key}
                    keyItems={keyItems}
                    done={completedSet.has(quest.id)}
                    canBrief={canBrief}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
