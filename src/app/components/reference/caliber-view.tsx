"use client";

import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { AmmoRound, Caliber } from "@/app/lib/seo/ammo";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import type { GameMode } from "@/components/game-mode/mode";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import { Rubles } from "@/app/lib/currency";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";
import { AmmoRowsTable, ammoSourceText, formatAmmoDamage, totalDamage } from "./ammo-table";
import { BallisticsChart } from "./ballistics-chart";
import { FilterPill, FilterSearchInput, ItemIconTile, ItemNameLink, liveModeNote } from "./guide-primitives";

function HighlightCard({
  label,
  round,
  detail,
  accent = false,
}: {
  label: string;
  round: AmmoRound;
  detail: string;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 border p-2.5 sm:p-3",
        accent ? "border-accent-line bg-accent-deep" : "border-line bg-panel"
      )}
    >
      <ItemIconTile src={round.gridImageLink} width={40} height={40} className="size-10 max-sm:hidden" imageClassName="max-h-9" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">{label}</span>
        <ItemNameLink
          name={round.name}
          slug={round.slug}
          className="truncate text-sm font-semibold text-ink-title"
          linkClassName="underline-offset-2 hover:underline"
        >
          {round.shortName || round.name}
        </ItemNameLink>
        <span className="text-xs tabular-nums text-ink-mid max-sm:line-clamp-2 sm:truncate">{detail}</span>
      </div>
    </div>
  );
}

export function CaliberView({
  gameMode,
  caliber,
  weapons,
  otherCalibers,
}: {
  gameMode: GameMode;
  caliber: Caliber;
  weapons: BestBuildWeapon[];
  otherCalibers: { name: string; slug: string; count: number }[];
}) {
  const { switching, current } = useServerModeSync(gameMode);
  const [query, setQuery] = useState("");
  const [buyableOnly, setBuyableOnly] = useState(false);
  const [hoveredName, setHoveredName] = useState<string | null>(null);

  const rounds = caliber.rounds;
  const topPen = rounds[0];
  const bestBuyable = rounds.find((round) => round.price !== null) ?? null;
  const topDamage = rounds.reduce<AmmoRound | null>(
    (best, round) => (!best || totalDamage(round) > totalDamage(best) ? round : best),
    null
  );
  const cheapest = rounds.reduce<AmmoRound | null>(
    (best, round) => (round.price !== null && (!best || round.price < best.price!) ? round : best),
    null
  );

  const phrase = query.trim().toLowerCase();
  const filteredRows = useMemo(
    () =>
      rounds
        .filter((round) => {
          if (buyableOnly && round.price === null) return false;
          if (!phrase) return true;
          return (
            round.name.toLowerCase().includes(phrase) ||
            round.shortName.toLowerCase().includes(phrase) ||
            (round.source?.toLowerCase().includes(phrase) ?? false)
          );
        })
        .map((round) => ({ round })),
    [rounds, buyableOnly, phrase]
  );

  return (
    <div className={cn("flex flex-col gap-5 transition-opacity sm:gap-6", switching && "opacity-50")} aria-busy={switching}>
      {/* KPI summary cards: 2x2 grid (without pictures on phones) so the chart starts on the first screen */}
      {topPen && (
        <div className="grid grid-cols-2 gap-2">
          <HighlightCard
            label="Best vs armor"
            round={topPen}
            detail={`Pen ${topPen.penetration} · Dmg ${formatAmmoDamage(topPen)}`}
            accent
          />
          {bestBuyable && bestBuyable.name !== topPen.name && (
            <HighlightCard
              label="Best buyable pen"
              round={bestBuyable}
              detail={`Pen ${bestBuyable.penetration} · ${Rubles.format(bestBuyable.price!)} (${ammoSourceText(bestBuyable)})`}
            />
          )}
          {topDamage && (
            <HighlightCard
              label="Highest damage"
              round={topDamage}
              detail={`Dmg ${formatAmmoDamage(topDamage)}${topDamage.projectiles > 1 ? ` (${totalDamage(topDamage)})` : ""} · Pen ${topDamage.penetration}`}
            />
          )}
          {cheapest && (
            <HighlightCard
              label="Cheapest round"
              round={cheapest}
              detail={`${Rubles.format(cheapest.price!)} (${ammoSourceText(cheapest)}) · Pen ${cheapest.penetration}`}
            />
          )}
        </div>
      )}

      {/* Interactive Penetration vs Damage chart */}
      {rounds.length >= 2 && (
        <BallisticsChart rounds={rounds} activeName={hoveredName} onHover={setHoveredName} />
      )}

      {/* Filter bar + sortable table */}
      <section aria-labelledby="caliber-table" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="caliber-table" className={SECTION_HEADING}>
            All {rounds.length} {caliber.name} rounds
          </h2>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3">
            <span className="text-xs text-ink-muted">
              {liveModeNote(switching, current, gameMode)}
            </span>
            <AskKnightLink
              prompt={`What ${caliber.name} ammo should I run?`}
              send
              label={`Ask Knight about ${caliber.name}`}
              variant="subtle"
              className="min-w-0"
            />
          </div>
        </div>
        {rounds.length > 3 && (
          <div className="flex flex-wrap items-center gap-2">
            <FilterSearchInput
              value={query}
              onChange={setQuery}
              label={`Filter ${caliber.name} rounds`}
              placeholder={`Filter ${caliber.name} rounds…`}
              clearLabel="Clear filter"
              className="min-w-48 flex-1"
              inputClassName="h-9 bg-panel"
            />
            <FilterPill active={buyableOnly} onClick={() => setBuyableOnly((on) => !on)} className="h-9 px-3">
              Buyable only
            </FilterPill>
          </div>
        )}
        {filteredRows.length === 0 ? (
          <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
            No {caliber.name} rounds match this filter.
          </p>
        ) : (
          <AmmoRowsTable rows={filteredRows} highlightedName={hoveredName} onHoverRow={setHoveredName} />
        )}
      </section>

      {/* Weapons firing this calibre: 2 columns so weapon names read in full */}
      {weapons.length > 0 && (
        <section aria-labelledby="caliber-weapons" className="flex flex-col gap-3">
          <h2 id="caliber-weapons" className={SECTION_HEADING}>
            {caliber.name} weapon builds · {weapons.length}
          </h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {weapons.map((weapon) => (
              <li key={weapon.id}>
                <Link
                  href={`/gun-builder/best/${weapon.slug}`}
                  className="group flex items-center gap-3 border border-line bg-panel p-2.5 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <ItemIconTile
                    src={weapon.gridImageLink}
                    width={72}
                    height={40}
                    className="h-10 w-18"
                    imageClassName="max-h-9 p-0.5"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="relative truncate text-sm font-semibold text-ink-strong group-hover:text-ink-title">
                      <span className="sr-only">Best </span>
                      {weapon.shortName}
                      <span className="sr-only"> build</span>
                    </span>
                    <span className="truncate text-xs text-ink-muted">{weapon.weaponClass.replace(/s$/, "")}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Other calibres */}
      {otherCalibers.length > 0 && (
        <nav aria-label="Other calibres" className="flex flex-col gap-2">
          <h2 className={SECTION_HEADING}>Other calibres</h2>
          <ul className="flex flex-wrap gap-1.5">
            {otherCalibers.map((entry) => (
              <li key={entry.slug}>
                <Link
                  href={`/ammo/${entry.slug}`}
                  className="inline-flex items-center gap-1.5 border border-line-2 bg-panel px-2.5 py-1.5 text-xs text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
                >
                  <span>{entry.name}</span>
                  <span className="text-3xs tabular-nums text-ink-muted">{entry.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
