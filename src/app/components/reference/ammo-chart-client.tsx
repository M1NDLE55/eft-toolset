"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { Caliber } from "@/app/lib/seo/ammo";
import type { GameMode } from "@/components/game-mode/mode";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import { plural } from "@/app/lib/seo/format";
import { cn } from "@/lib/utils";
import { AMMO_MOBILE_SORTS, AmmoRowsTable, AmmoTable, totalDamage, type AmmoRowItem, type AmmoSortKey } from "./ammo-table";
import {
  FilterEmptyState,
  FilterPill,
  FilterResetButton,
  FilterSearchInput,
  liveModeNote,
  nextSort,
  type SortState,
} from "./guide-primitives";

const POPULAR_IDS = new Set([
  "545x39",
  "556x45NATO",
  "762x39",
  "762x51",
  "762x54R",
  "9x19PARA",
  "12g",
  "762x35",
  "1143x23ACP",
  "9x39",
]);

const ARMOR_TIERS: { value: number; label: string; title: string }[] = [
  { value: 0, label: "All pen", title: "Show rounds of any penetration" },
  { value: 30, label: "Class 3+", title: "Penetration 30 or higher" },
  { value: 40, label: "Class 4+", title: "Penetration 40 or higher" },
  { value: 50, label: "Class 5+", title: "Penetration 50 or higher" },
  { value: 60, label: "Class 6", title: "Penetration 60 or higher" },
];

/** How many rounds each calibre shows on a phone before "Show all": the best few by the chosen sort. */
const PHONE_PREVIEW = 4;

const PHONE_SORT_DESC: Record<AmmoSortKey, boolean> = {
  penetration: true,
  damage: true,
  armorDamage: true,
  fragmentation: true,
  speed: true,
  recoil: false,
  price: false,
  name: false,
};

/** This page's pills also lift their border on hover while off. */
const pillHover = (active: boolean) => (active ? undefined : "hover:border-line-3");

export function AmmoChartClient({ gameMode, calibers }: { gameMode: GameMode; calibers: Caliber[] }) {
  const { switching, current } = useServerModeSync(gameMode);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [selectedCaliber, setSelectedCaliber] = useState<string>("");
  const [minPen, setMinPen] = useState<number>(0);
  const [buyableOnly, setBuyableOnly] = useState(false);
  const [highFlesh, setHighFlesh] = useState(false);
  const [view, setView] = useState<"grouped" | "compare">("grouped");
  const [compareSort, setCompareSort] = useState<SortState<AmmoSortKey>>({ key: "penetration", descending: true });
  // Phones: one sort for every calibre's cards, in the sticky bar, instead of a sort strip per calibre.
  const [groupedPhoneSort, setGroupedPhoneSort] = useState<SortState<AmmoSortKey>>({ key: "penetration", descending: true });
  const [filtersOpen, setFiltersOpen] = useState(false);

  const popular = useMemo(
    () => calibers.filter((caliber) => POPULAR_IDS.has(caliber.id)),
    [calibers]
  );

  const phrase = deferredQuery.trim().toLowerCase();
  const hasFilters = Boolean(phrase || selectedCaliber || minPen > 0 || buyableOnly || highFlesh);

  const filteredCalibers = useMemo(() => {
    return calibers
      .filter((caliber) => !selectedCaliber || caliber.slug === selectedCaliber)
      .map((caliber) => {
        const caliberMatches = !phrase || caliber.name.toLowerCase().includes(phrase);
        const rounds = caliber.rounds.filter((round) => {
          if (minPen > 0 && round.penetration < minPen) return false;
          if (buyableOnly && round.price === null) return false;
          if (highFlesh && totalDamage(round) < 70) return false;
          if (phrase && !caliberMatches) {
            return (
              round.name.toLowerCase().includes(phrase) ||
              round.shortName.toLowerCase().includes(phrase) ||
              (round.source?.toLowerCase().includes(phrase) ?? false)
            );
          }
          return true;
        });
        return { ...caliber, rounds };
      })
      .filter((caliber) => caliber.rounds.length > 0);
  }, [calibers, selectedCaliber, minPen, buyableOnly, highFlesh, phrase]);

  const flatRows = useMemo<AmmoRowItem[]>(
    () =>
      filteredCalibers.flatMap((caliber) =>
        caliber.rounds.map((round) => ({
          round,
          caliberName: caliber.name,
          caliberSlug: caliber.slug,
        }))
      ),
    [filteredCalibers]
  );

  const activeCaliberObj = selectedCaliber ? calibers.find((c) => c.slug === selectedCaliber) : null;

  const secondaryFilterCount = (selectedCaliber ? 1 : 0) + (minPen > 0 ? 1 : 0) + (buyableOnly ? 1 : 0) + (highFlesh ? 1 : 0);
  const phoneSort = view === "compare" ? compareSort : groupedPhoneSort;

  function sortPhones(key: AmmoSortKey) {
    if (view === "compare") setCompareSort(nextSort(compareSort, key, PHONE_SORT_DESC));
    else setGroupedPhoneSort(nextSort(groupedPhoneSort, key, PHONE_SORT_DESC));
  }

  function jumpToCaliber(slug: string) {
    if (!slug) return;
    document.getElementById(`ammo-${slug}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function clearFilters() {
    setQuery("");
    setSelectedCaliber("");
    setMinPen(0);
    setBuyableOnly(false);
    setHighFlesh(false);
  }

  return (
    <div className={cn("flex flex-col gap-4 transition-opacity sm:gap-6", switching && "opacity-50")} aria-busy={switching}>
      {/* Search and filter toolbar: on phones the secondary filters fold behind a "Filters" button */}
      <div className="flex flex-col gap-2.5 border border-line bg-panel p-2.5 sm:gap-3 sm:p-4">
        {/* Row 1: full-width search input so placeholder never truncates */}
        <FilterSearchInput
          value={query}
          onChange={setQuery}
          label="Search ammo rounds or calibres"
          placeholder="Search rounds or calibres (e.g. M855A1, BP, Flechette)"
        />

        {/* Row 2: calibre selector + view toggle (stacks cleanly on mobile) */}
        <div className="flex flex-wrap gap-2 sm:flex-row sm:flex-nowrap sm:items-center">
          <select
            aria-label="Filter by calibre"
            value={selectedCaliber}
            onChange={(event) => setSelectedCaliber(event.target.value)}
            className={cn(
              "h-10 w-full min-w-0 border border-line-2 bg-base px-2.5 text-sm text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent max-sm:order-last sm:flex-1",
              !filtersOpen && "max-sm:hidden"
            )}
          >
            <option value="">All calibres ({calibers.length})</option>
            {calibers.map((caliber) => (
              <option key={caliber.id} value={caliber.slug}>
                {caliber.name} ({caliber.rounds.length})
              </option>
            ))}
          </select>
          <div role="group" aria-label="View mode" className="grid min-w-0 flex-1 grid-cols-2 border border-line-2 sm:flex sm:flex-none sm:shrink-0">
            <button
              type="button"
              aria-pressed={view === "grouped"}
              onClick={() => setView("grouped")}
              className={cn(
                "h-10 px-3 text-3xs font-bold uppercase tracking-widest transition-colors",
                view === "grouped" ? "bg-accent-hi text-on-accent" : "text-ink-muted hover:bg-raised hover:text-ink"
              )}
            >
              By calibre
            </button>
            <button
              type="button"
              aria-pressed={view === "compare"}
              onClick={() => setView("compare")}
              className={cn(
                "h-10 px-3 text-3xs font-bold uppercase tracking-widest transition-colors",
                view === "compare" ? "bg-accent-hi text-on-accent" : "text-ink-muted hover:bg-raised hover:text-ink"
              )}
            >
              Compare all
            </button>
          </div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="ammo-more-filters"
            onClick={() => setFiltersOpen((open) => !open)}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-1.5 border px-3 text-3xs font-bold uppercase tracking-widest transition-colors sm:hidden",
              filtersOpen || secondaryFilterCount > 0
                ? "border-accent bg-accent-wash text-ink-title"
                : "border-line-2 text-ink-muted"
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
            Filters{secondaryFilterCount > 0 ? ` · ${secondaryFilterCount}` : ""}
          </button>
        </div>

        {/* Row 3: armor penetration tiers + buyable / flesh toggles in clean separate groups */}
        <div id="ammo-more-filters" className={cn("flex flex-wrap items-center justify-between gap-2", !filtersOpen && "max-sm:hidden")}>
          <div className="flex flex-wrap items-center gap-1.5">
            {ARMOR_TIERS.map((tier) => (
              <FilterPill
                key={tier.value}
                title={tier.title}
                active={minPen === tier.value}
                onClick={() => setMinPen(tier.value)}
                className={pillHover(minPen === tier.value)}
              >
                {tier.label}
              </FilterPill>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterPill
              active={buyableOnly}
              onClick={() => setBuyableOnly((on) => !on)}
              title="Hide loot-only rounds that cannot be bought from traders or the flea market"
              className={pillHover(buyableOnly)}
            >
              Buyable only
            </FilterPill>
            <FilterPill
              active={highFlesh}
              onClick={() => setHighFlesh((on) => !on)}
              title="Rounds dealing 70 or more total flesh damage"
              className={pillHover(highFlesh)}
            >
              High flesh (70+)
            </FilterPill>
            {hasFilters && <FilterResetButton onClick={clearFilters} />}
          </div>
        </div>

        {/* Popular calibres quick-filter strip */}
        {popular.length > 0 && (
          <div className={cn("flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5", !filtersOpen && "max-sm:hidden")}>
            <span className="mr-1 text-3xs font-bold uppercase tracking-widest text-ink-muted">Popular</span>
            {popular.map((caliber) => {
              const active = selectedCaliber === caliber.slug;
              return (
                <button
                  key={caliber.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedCaliber(active ? "" : caliber.slug)}
                  className={cn(
                    "border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-accent max-sm:min-h-9",
                    active
                      ? "border-accent bg-accent-wash text-ink-title"
                      : "border-line bg-base text-ink-soft hover:border-accent hover:text-ink-title"
                  )}
                >
                  {caliber.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Status bar + legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <p>
          Showing <strong className="font-semibold text-ink-strong">{plural(flatRows.length, "round")}</strong> across{" "}
          {plural(filteredCalibers.length, "calibre")}
          {" · "}
          {liveModeNote(switching, current, gameMode)}
        </p>
        <div className="flex flex-wrap items-center gap-3 text-3xs uppercase tracking-widest text-ink-muted">
          <span className="inline-flex items-center gap-1 max-sm:hidden">
            <span className="inline-block size-2.5 border border-emerald-500/50 bg-emerald-950/70" aria-hidden />
            Reliable pen
          </span>
          <span className="inline-flex items-center gap-1 max-sm:hidden">
            <span className="inline-block size-2.5 border border-amber-500/45 bg-amber-950/60" aria-hidden />
            Partial pen
          </span>
          {activeCaliberObj && (
            <Link
              href={`/ammo/${activeCaliberObj.slug}`}
              className="inline-flex items-center gap-1 font-bold text-accent-hi hover:underline underline-offset-2"
            >
              Open {activeCaliberObj.name} page <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          )}
        </div>
      </div>

      {/* Phones: one sticky bar to jump between calibres and sort every list, instead of a sort strip per calibre */}
      {flatRows.length > 0 && (
        <div className="sticky top-0 z-20 -mx-4 flex items-center gap-2 border-b border-line bg-base/95 px-4 py-2 backdrop-blur supports-backdrop-filter:bg-base/85 sm:hidden">
          {view === "grouped" && filteredCalibers.length > 1 && (
            <select
              aria-label="Jump to calibre"
              value=""
              onChange={(event) => jumpToCaliber(event.target.value)}
              className="h-9 min-w-0 flex-1 border border-line-2 bg-panel px-2 text-xs text-ink-strong focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="">Calibre…</option>
              {filteredCalibers.map((caliber) => (
                <option key={caliber.id} value={caliber.slug}>
                  {caliber.name} ({caliber.rounds.length})
                </option>
              ))}
            </select>
          )}
          <div role="group" aria-label="Sort rounds" className="ml-auto flex shrink-0 items-center gap-1">
            {AMMO_MOBILE_SORTS.map((option) => {
              const active = phoneSort.key === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => sortPhones(option.key)}
                  className={cn(
                    "inline-flex h-9 items-center gap-0.5 border px-2 text-3xs font-bold uppercase tracking-wider",
                    active ? "border-accent bg-accent-wash text-accent-hi" : "border-line-2 text-ink-muted"
                  )}
                >
                  {option.label}
                  {active && <span aria-hidden>{phoneSort.descending ? "↓" : "↑"}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Results */}
      {flatRows.length === 0 ? (
        <FilterEmptyState
          message="No rounds match these filters."
          hint="Try lowering the armor class filter or clearing your search."
          onClear={clearFilters}
        />
      ) : view === "compare" ? (
        <AmmoRowsTable rows={flatRows} showCaliber sort={compareSort} onSortChange={setCompareSort} mobileSort={compareSort} />
      ) : (
        <div className="flex flex-col gap-5 sm:gap-7">
          {filteredCalibers.map((caliber) => (
            <AmmoTable
              key={caliber.id}
              caliber={caliber}
              headingLevel={3}
              mobileSort={groupedPhoneSort}
              // A single picked calibre shows in full; across many, each starts with its best few.
              mobilePreview={filteredCalibers.length > 1 ? PHONE_PREVIEW : undefined}
            />
          ))}
        </div>
      )}

      {/* All calibres index for quick navigation & crawlability */}
      <nav aria-label="All calibres" className="flex flex-col gap-2 border-t border-line pt-6">
        <h2 className="text-xs font-bold uppercase tracking-widest text-accent">Jump to calibre page</h2>
        <ul className="flex flex-wrap gap-1.5">
          {calibers.map((caliber) => (
            <li key={caliber.id}>
              <Link
                href={`/ammo/${caliber.slug}`}
                className="inline-flex items-center gap-1.5 border border-line-2 bg-panel px-2.5 py-1.5 text-xs text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
              >
                <span>{caliber.name}</span>
                <span className="text-3xs tabular-nums text-ink-muted">{caliber.rounds.length}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
