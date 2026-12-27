"use client";

import { useDeferredValue, useMemo, useState } from "react";
import Link from "@/app/lib/navigation/link";
import type { MapKeyRow, MapKeys } from "@/app/lib/reference/keys";
import type { GameMode } from "@/components/game-mode/mode";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import { formatMoney, Rubles } from "@/app/lib/currency";
import { plural } from "@/app/lib/seo/format";
import { cn } from "@/lib/utils";
import {
  FilterSearchInput,
  MobileSortBar,
  FilterEmptyState,
  FilterPill,
  FilterResetButton,
  ItemIconTile,
  ItemNameLink,
  SortHeader,
  liveModeNote,
  nextSort,
  type SortState,
} from "./guide-primitives";

/** A key's buy price as the page shows it: a flea price in its own currency, else roubles. */
const buyText = (key: Pick<MapKeyRow, "buyPrice" | "buyForeign">) =>
  key.buyPrice === null ? "-" : key.buyForeign ? formatMoney(key.buyForeign.amount, key.buyForeign.currency) : Rubles.format(key.buyPrice);

type KeySortKey = "buy" | "sell" | "locks" | "tasks" | "name";

const DEFAULT_DESC: Record<KeySortKey, boolean> = {
  buy: true,
  sell: true,
  locks: true,
  tasks: true,
  name: false,
};

const MOBILE_SORTS: { key: KeySortKey; label: string }[] = [
  { key: "buy", label: "Buy" },
  { key: "sell", label: "Sell" },
  { key: "locks", label: "Locks" },
  { key: "name", label: "Name" },
];

const COLUMNS: { key: KeySortKey; label: string; align?: "left"; className?: string }[] = [
  { key: "name", label: "Key", align: "left", className: "pl-3" },
  { key: "locks", label: "Locks" },
  { key: "buy", label: "Buy" },
  { key: "sell", label: "Sells for" },
  { key: "tasks", label: "Needed for", align: "left", className: "pr-3" },
];

const sourceLabel = (source: string | null) => (source === "Flea Market" ? "Flea" : (source ?? "Loot only"));

function compareKeys(a: MapKeyRow, b: MapKeyRow, key: KeySortKey, descending: boolean) {
  const dir = descending ? -1 : 1;
  if (key === "name") return a.name.localeCompare(b.name) * dir;
  const read = (row: MapKeyRow): number | null => {
    switch (key) {
      case "buy":
        return row.buyPrice;
      case "sell":
        return row.sellPrice;
      case "locks":
        return row.locks;
      case "tasks":
        return row.tasks.length;
    }
  };
  const left = read(a);
  const right = read(b);
  if (left === null) return right === null ? a.name.localeCompare(b.name) : 1;
  if (right === null) return -1;
  return (left - right) * dir || (b.buyPrice ?? b.sellPrice ?? 0) - (a.buyPrice ?? a.sellPrice ?? 0) || a.name.localeCompare(b.name);
}

function QuestBadges({ tasks, questSlugs, className }: { tasks: string[]; questSlugs: Record<string, string | null>; className?: string }) {
  if (tasks.length === 0) return <span className="text-xs text-ink-faint">-</span>;
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {tasks.map((task) => {
        const slug = questSlugs[task];
        return slug ? (
          <Link
            key={task}
            href={`/quests/${slug}`}
            className="inline-block border border-accent-line bg-accent-wash px-1.5 py-0.5 text-2xs text-accent-hi transition-colors hover:border-accent hover:text-ink-title max-sm:inline-flex max-sm:min-h-8 max-sm:items-center max-sm:px-2 max-sm:text-xs"
          >
            {task}
          </Link>
        ) : (
          <span
            key={task}
            className="inline-block border border-line-2 bg-base px-1.5 py-0.5 text-2xs text-ink-mid"
          >
            {task}
          </span>
        );
      })}
    </div>
  );
}

export function MapKeysView({
  gameMode,
  map,
  questSlugs,
}: {
  gameMode: GameMode;
  map: MapKeys;
  questSlugs: Record<string, string | null>;
}) {
  const { switching, current } = useServerModeSync(gameMode);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [questOnly, setQuestOnly] = useState(false);
  const [buyableOnly, setBuyableOnly] = useState(false);
  const [multiLockOnly, setMultiLockOnly] = useState(false);
  const [sort, setSort] = useState<SortState<KeySortKey>>({ key: "buy", descending: true });

  const questKeyCount = useMemo(() => map.keys.filter((key) => key.tasks.length > 0).length, [map.keys]);
  const totalLocks = useMemo(() => map.keys.reduce((sum, key) => sum + key.locks, 0), [map.keys]);
  const topKey = useMemo(() => map.keys.find((key) => key.buyPrice !== null) ?? map.keys[0] ?? null, [map.keys]);

  const phrase = deferredQuery.trim().toLowerCase();
  const hasFilters = Boolean(phrase || questOnly || buyableOnly || multiLockOnly);

  const visible = useMemo(() => {
    return map.keys
      .filter((key) => {
        if (questOnly && key.tasks.length === 0) return false;
        if (buyableOnly && key.buyPrice === null) return false;
        if (multiLockOnly && key.locks < 2) return false;
        if (!phrase) return true;
        return (
          key.name.toLowerCase().includes(phrase) ||
          key.tasks.some((task) => task.toLowerCase().includes(phrase)) ||
          (key.buySource?.toLowerCase().includes(phrase) ?? false)
        );
      })
      .sort((a, b) => compareKeys(a, b, sort.key, sort.descending));
  }, [map.keys, questOnly, buyableOnly, multiLockOnly, phrase, sort.key, sort.descending]);

  const toggleSort = (column: KeySortKey) => setSort((prev) => nextSort(prev, column, DEFAULT_DESC));

  function clearFilters() {
    setQuery("");
    setQuestOnly(false);
    setBuyableOnly(false);
    setMultiLockOnly(false);
  }

  return (
    <div className={cn("flex flex-col gap-6 transition-opacity max-sm:gap-4", switching && "opacity-50")} aria-busy={switching}>
      {/* A phone's summary: one strip, so the keys start near the top. Quest keys filter from the toolbar. */}
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border border-line bg-panel px-3 py-2 text-xs text-ink-muted sm:hidden">
        <span>
          <strong className="font-semibold tabular-nums text-ink-title">{map.keys.length}</strong> keys
        </span>
        <span>
          <strong className="font-semibold tabular-nums text-ink-strong">{totalLocks}</strong> locked doors
        </span>
        <span>
          <strong className="font-semibold tabular-nums text-accent-hi">{questKeyCount}</strong> for quests
        </span>
        {topKey?.buyPrice != null && (
          <span className="min-w-0 basis-full truncate">
            Priciest: <span className="text-ink-strong">{topKey.name}</span>{" "}
            <span className="tabular-nums text-ink-soft">{buyText(topKey)}</span>
          </span>
        )}
      </p>

      {/* KPI summary cards */}
      <div className="grid grid-cols-2 gap-2 max-sm:hidden lg:grid-cols-4">
        <div className="flex flex-col gap-0.5 border border-line bg-panel p-3">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Total keys</span>
          <span className="text-lg font-semibold tabular-nums text-ink-title">{map.keys.length}</span>
          <span className="text-xs text-ink-muted">{plural(totalLocks, "locked door")}</span>
        </div>
        <button
          type="button"
          onClick={() => setQuestOnly((on) => !on)}
          aria-pressed={questOnly}
          className={cn(
            "flex flex-col gap-0.5 border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent",
            questOnly ? "border-accent bg-accent-wash" : "border-line bg-panel hover:border-accent"
          )}
        >
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Quest keys</span>
          <span className="text-lg font-semibold tabular-nums text-accent-hi">{questKeyCount}</span>
          <span className="text-xs text-ink-muted">{questOnly ? "Showing quest keys" : "Filter by quest keys"}</span>
        </button>
        {topKey && (
          <div className="col-span-2 flex items-center gap-3 border border-accent-line bg-accent-deep p-3">
            <ItemIconTile src={topKey.gridImageLink} width={40} height={40} className="size-10" imageClassName="max-h-9" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Most expensive</span>
              <ItemNameLink
                name={topKey.name}
                slug={topKey.slug}
                className="truncate text-sm font-semibold text-ink-title"
                linkClassName="underline-offset-2 hover:underline"
              />
              <span className="text-xs tabular-nums text-ink-muted">
                {buyText(topKey)}
                {topKey.buySource ? ` · ${topKey.buySource === "Flea Market" ? "Flea" : topKey.buySource}` : ""}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Search & filter toolbar */}
      <div className="flex flex-col gap-3 border border-line bg-panel p-3 sm:p-4">
        <FilterSearchInput size="touch" value={query} onChange={setQuery} label={`Search ${map.name} keys or quests`} placeholder="Search keys or quests" />
        {/* One row on a phone, scrolling sideways if it must. */}
        <div className="flex flex-wrap items-center gap-1.5 max-sm:-mx-3 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-3 max-sm:scrollbar-none">
          <FilterPill active={questOnly} onClick={() => setQuestOnly((on) => !on)} className="max-sm:h-10">
            Quest keys · {questKeyCount}
          </FilterPill>
          <FilterPill active={buyableOnly} onClick={() => setBuyableOnly((on) => !on)} className="max-sm:h-10">
            Buyable only
          </FilterPill>
          <FilterPill active={multiLockOnly} onClick={() => setMultiLockOnly((on) => !on)} className="max-sm:h-10">
            2+ locks
          </FilterPill>
          {hasFilters && <FilterResetButton onClick={clearFilters} className="ml-auto max-sm:h-10" />}
        </div>
      </div>

      <p className="text-xs text-ink-muted">
        Showing <strong className="font-semibold text-ink-strong">{plural(visible.length, "key")}</strong>
        {" · "}
        {liveModeNote(switching, current, gameMode)}
      </p>

      {/* Results: stacked cards on mobile, full-fit table on sm+ */}
      {visible.length === 0 ? (
        <FilterEmptyState message={`No ${map.name} keys match these filters.`} onClear={clearFilters} />
      ) : (
        <div className="border border-line bg-panel">
          {/* Mobile zero-scroll stacked cards */}
          <div className="sm:hidden">
            <MobileSortBar label="Sort keys" size="touch" options={MOBILE_SORTS} sort={sort} onSort={toggleSort} />
            <ul className="divide-y divide-raised-2">
              {visible.map((key) => (
                // The whole card opens the key (its name's link stretches over it); quest links sit above.
                <li key={key.name} className="relative flex flex-col gap-2 px-3 py-2.5 has-[a:active]:bg-raised">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <ItemIconTile src={key.gridImageLink} />
                      <div className="min-w-0 flex-1">
                        <ItemNameLink
                          name={key.name}
                          slug={key.slug}
                          className="line-clamp-2 text-sm font-medium leading-snug text-ink-strong"
                          linkClassName="hover:text-ink-title hover:underline after:absolute after:inset-0"
                        />
                        <span className="block text-xs text-ink-muted">{plural(key.locks, "lock")}</span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <span className="block text-sm font-semibold text-ink-strong">
                        {buyText(key)}
                      </span>
                      <span className="block text-xs text-ink-muted">{sourceLabel(key.buySource)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="tabular-nums text-ink-muted">
                      Sells {key.sellPrice === null ? "-" : <strong className="font-medium text-ink-soft">{Rubles.format(key.sellPrice)}</strong>}
                    </span>
                    {key.tasks.length > 0 && <QuestBadges tasks={key.tasks} questSlugs={questSlugs} className="relative z-10" />}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Tablet & desktop full-fit table (zero horizontal scroll at 768px+) */}
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-raised text-3xs uppercase tracking-widest text-ink-muted">
                <tr>
                  {COLUMNS.map((column) => (
                    <SortHeader
                      key={column.key}
                      label={column.label}
                      column={column.key}
                      align={column.align}
                      sort={sort}
                      className={column.className}
                      onSort={toggleSort}
                    />
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-raised-2">
                {visible.map((key) => (
                  <tr key={key.name} className="hover:bg-accent-deep">
                    <th scope="row" className="px-3 py-2 text-left align-top font-normal">
                      <span className="flex items-center gap-2.5">
                        <ItemIconTile src={key.gridImageLink} />
                        <ItemNameLink name={key.name} slug={key.slug} className="font-medium leading-snug text-ink-strong" />
                      </span>
                    </th>
                    <td className="px-2 py-2 text-right align-top tabular-nums text-ink-soft whitespace-nowrap">{key.locks}</td>
                    <td className="px-2 py-2 text-right align-top whitespace-nowrap">
                      <span className="block font-medium tabular-nums text-ink-strong">
                        {buyText(key)}
                      </span>
                      <span className="block text-3xs text-ink-muted">{sourceLabel(key.buySource)}</span>
                    </td>
                    <td className="px-2 py-2 text-right align-top tabular-nums text-ink-soft whitespace-nowrap">
                      {key.sellPrice === null ? "-" : Rubles.format(key.sellPrice)}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <QuestBadges tasks={key.tasks} questSlugs={questSlugs} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
