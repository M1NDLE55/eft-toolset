"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { ChevronRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { AmmoRound, Caliber } from "@/app/lib/seo/ammo";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import type { GameMode } from "@/components/game-mode/mode";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import { Rubles } from "@/app/lib/currency";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";
import { AmmoRowsTable, ammoSourceText, formatAmmoDamage, penetrationTone, totalDamage } from "./ammo-table";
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
        "flex items-center gap-3 border p-3",
        accent ? "border-accent-line bg-accent-deep" : "border-line bg-panel"
      )}
    >
      <ItemIconTile src={round.gridImageLink} width={40} height={40} className="size-10" imageClassName="max-h-9" />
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
        <span className="truncate text-xs tabular-nums text-ink-mid">{detail}</span>
      </div>
    </div>
  );
}

/** Picks standout round names to label when a calibre has many rounds, preventing visual clutter. */
function standoutRoundNames(rounds: AmmoRound[]): Set<string> {
  if (rounds.length <= 8) return new Set(rounds.map((r) => r.name));
  const picks = new Set<string>();
  // Top 2 penetration
  for (const r of rounds.slice(0, 2)) picks.add(r.name);
  // Best buyable pen
  const buyable = rounds.find((r) => r.price !== null);
  if (buyable) picks.add(buyable.name);
  // Highest total damage
  const maxDmg = rounds.reduce((best, r) => (totalDamage(r) > totalDamage(best) ? r : best), rounds[0]);
  picks.add(maxDmg.name);
  // Mid-tier reference round
  picks.add(rounds[Math.floor(rounds.length / 2)].name);
  return picks;
}

/** A chart dot's colour, in step with the table's penetration tones. */
function penetrationDotFill(pen: number) {
  if (pen >= 50) return "#34d399";
  if (pen >= 40) return "#a3e635";
  if (pen >= 30) return "var(--color-accent-hi)";
  if (pen >= 20) return "#fbbf24";
  return "#f87171";
}

const MOBILE_QUERY = "(max-width: 639px)";

function subscribeMobile(listener: () => void) {
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** Responsive SVG Penetration vs Damage ballistics scatter chart for a calibre. */
function BallisticsChart({
  rounds,
  activeName,
  onHover,
}: {
  rounds: AmmoRound[];
  activeName: string | null;
  onHover: (name: string | null) => void;
}) {
  const narrow = useSyncExternalStore(
    subscribeMobile,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false
  );
  const maxDmg = Math.max(60, ...rounds.map((r) => totalDamage(r)));
  const maxPen = Math.max(15, ...rounds.map((r) => r.penetration));
  const xMax = Math.ceil((maxDmg * 1.08) / 20) * 20;
  const yMax = Math.max(20, Math.ceil((maxPen + 6) / 10) * 10);

  // Compact 1:1-scaled viewBox on phones so text stays ~10-11px instead of shrinking to 5px.
  const width = narrow ? 340 : 560;
  const height = narrow ? 240 : 270;
  const pad = narrow
    ? { top: 16, right: 16, bottom: 42, left: 66 }
    : { top: 18, right: 24, bottom: 44, left: 74 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xPos = (dmg: number) => pad.left + (dmg / xMax) * plotW;
  const yPos = (pen: number) => pad.top + plotH - (pen / yMax) * plotH;

  const activeRound = activeName ? rounds.find((r) => r.name === activeName) : null;
  const yTicks: number[] = [];
  for (let t = 0; t <= yMax; t += 10) yTicks.push(t);
  const xStep = xMax > 300 ? 100 : xMax > 140 ? 40 : narrow ? 40 : 20;
  const xTicks: number[] = [];
  for (let v = 0; v <= xMax; v += xStep) xTicks.push(v);

  const labeledNames = useMemo(() => standoutRoundNames(rounds), [rounds]);

  // Label positions with simple deterministic collision avoidance: a few dozen points at most, so no memo.
  const labelLayout = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  const placed: { x: number; y: number }[] = [];
  for (const round of rounds) {
    if (!labeledNames.has(round.name) && round.name !== activeName) continue;
    const cx = xPos(totalDamage(round));
    const cy = yPos(round.penetration);
    const onLeft = cx > width - (narrow ? 88 : 115);
    const lx = cx + (onLeft ? -9 : 9);
    let ly = cy + 4;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const collides = placed.some((other) => Math.abs(other.x - lx) < 56 && Math.abs(other.y - ly) < 13);
      if (!collides) break;
      const step = Math.ceil((attempt + 1) / 2) * 13;
      ly = attempt % 2 === 0 ? Math.max(pad.top + 8, cy + 4 - step) : Math.min(pad.top + plotH - 4, cy + 4 + step);
    }
    placed.push({ x: lx, y: ly });
    labelLayout.set(round.name, { x: lx, y: ly, anchor: onLeft ? "end" : "start" });
  }

  return (
    <section aria-labelledby="ballistics-chart" className="flex flex-col gap-2">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
        <h2 id="ballistics-chart" className={SECTION_HEADING}>
          Penetration vs damage
        </h2>
        <span className="min-h-[2lh] text-xs tabular-nums text-ink-muted sm:min-h-[1lh] sm:text-right">
          {activeRound ? (
            <>
              <strong className="font-semibold text-ink-title">{activeRound.name}</strong>
              {" · "}Pen <span className={cn("font-semibold", penetrationTone(activeRound.penetration))}>{activeRound.penetration}</span>
              {" · "}Dmg {formatAmmoDamage(activeRound)}
              {activeRound.price !== null ? ` · ${Rubles.format(activeRound.price)}` : " · Loot only"}
            </>
          ) : (
            "Tap, hover or focus a point to highlight that round in the table"
          )}
        </span>
      </div>
      <div className="border border-line bg-panel p-2.5 sm:p-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block h-auto w-full"
          role="img"
          aria-label="Scatter plot of penetration against total damage"
        >
          {/* Horizontal armor class grid lines */}
          {yTicks.map((tier) => {
            const y = yPos(tier);
            const label = tier >= 10 && tier <= 60 ? `C${tier / 10} (${tier})` : String(tier);
            return (
              <g key={tier}>
                <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="var(--color-line-2)" strokeDasharray={tier === 0 ? undefined : "3 3"} />
                <text x={pad.left - 8} y={y + 3.5} textAnchor="end" fill="var(--color-ink-muted)" fontSize="10.5">
                  {narrow ? (tier >= 10 && tier <= 60 ? `C${tier / 10}` : String(tier)) : label}
                </text>
              </g>
            );
          })}
          {/* X axis ticks */}
          {xTicks.map((dmg) => {
            const x = xPos(dmg);
            return (
              <g key={dmg}>
                <line x1={x} x2={x} y1={pad.top} y2={pad.top + plotH} stroke="var(--color-line)" />
                <text x={x} y={pad.top + plotH + 16} textAnchor="middle" fill="var(--color-ink-muted)" fontSize="10.5">
                  {dmg}
                </text>
              </g>
            );
          })}
          {/* Axis borders & titles */}
          <line x1={pad.left} x2={width - pad.right} y1={pad.top + plotH} y2={pad.top + plotH} stroke="var(--color-line-3)" />
          <line x1={pad.left} x2={pad.left} y1={pad.top} y2={pad.top + plotH} stroke="var(--color-line-3)" />
          <text
            x={pad.left + plotW / 2}
            y={height - 6}
            textAnchor="middle"
            fill="var(--color-ink-soft)"
            fontSize="10"
            fontWeight="700"
            letterSpacing="1.2"
          >
            TOTAL DAMAGE
          </text>
          <text
            x={12}
            y={pad.top + plotH / 2}
            textAnchor="middle"
            fill="var(--color-ink-soft)"
            fontSize="10"
            fontWeight="700"
            letterSpacing="1.2"
            transform={`rotate(-90 12 ${pad.top + plotH / 2})`}
          >
            PENETRATION
          </text>

          {/* Points */}
          {rounds.map((round) => {
            const cx = xPos(totalDamage(round));
            const cy = yPos(round.penetration);
            const active = activeName === round.name;
            const pos = labelLayout.get(round.name);
            return (
              <g
                key={round.name}
                tabIndex={0}
                role="button"
                aria-label={`${round.name}: penetration ${round.penetration}, damage ${formatAmmoDamage(round)}`}
                onClick={() => onHover(active ? null : round.name)}
                onPointerEnter={() => onHover(round.name)}
                onPointerLeave={() => onHover(null)}
                onFocus={() => onHover(round.name)}
                onBlur={() => onHover(null)}
                className="cursor-pointer outline-none"
              >
                {/* Invisible generous touch target */}
                <circle cx={cx} cy={cy} r={14} fill="transparent" />
                {active && (
                  <circle cx={cx} cy={cy} r={10} fill="none" stroke="var(--color-accent-hi)" strokeWidth={1.5} strokeOpacity={0.8} />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={active ? 6.5 : 5}
                  fill={penetrationDotFill(round.penetration)}
                  stroke={active ? "var(--color-ink-bright)" : "var(--color-well)"}
                  strokeWidth={active ? 2 : 1.5}
                />
                {pos && (
                  <text
                    x={pos.x}
                    y={pos.y}
                    textAnchor={pos.anchor}
                    fill={active ? "var(--color-ink-bright)" : "var(--color-ink-soft)"}
                    fontSize={active ? "11.5" : "10.5"}
                    fontWeight={active ? "700" : "500"}
                  >
                    {round.shortName}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </section>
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
    <div className={cn("flex flex-col gap-6 transition-opacity", switching && "opacity-50")} aria-busy={switching}>
      {/* KPI summary cards: 2x2 grid so labels and details never cramp */}
      {topPen && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
          <span className="text-xs text-ink-muted">
            {liveModeNote(switching, current, gameMode)}
          </span>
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
