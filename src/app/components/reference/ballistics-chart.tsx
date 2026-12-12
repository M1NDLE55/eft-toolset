"use client";

import { useMemo, useRef, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { AmmoRound } from "@/app/lib/seo/ammo";
import { Rubles } from "@/app/lib/currency";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";
import { ArmorEffectiveness, formatAmmoDamage, penetrationTone, totalDamage } from "./ammo-table";

/** What the chart needs from a round: the calibre pages pass full rounds, Knight's cards a slimmer copy. */
export type BallisticsRound = Pick<AmmoRound, "name" | "shortName" | "damage" | "projectiles" | "penetration" | "price">;

/**
 * Picks standout round names to label when a calibre has many rounds, preventing visual clutter.
 * Expects the rounds most penetration first, as the calibre pages list them.
 */
export function standoutRoundNames(rounds: readonly BallisticsRound[]): Set<string> {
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
export function penetrationDotFill(pen: number) {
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

/** How far from a tap, in screen pixels, a point still counts as tapped: dense clusters stay pickable. */
const TAP_RADIUS_PX = 28;

/**
 * Responsive SVG Penetration vs Damage ballistics scatter chart for a calibre.
 * `compact` drops the heading, the readout and the panel around the plot, for a host (Knight's chat
 * card) that shows its own.
 */
export function BallisticsChart<R extends BallisticsRound>({
  rounds,
  activeName,
  onHover,
  compact = false,
}: {
  rounds: readonly R[];
  activeName: string | null;
  onHover: (name: string | null) => void;
  compact?: boolean;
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

  const svgRef = useRef<SVGSVGElement>(null);
  // The kind of pointer that started the current tap or click: a touch toggles, a mouse (already hovering) keeps.
  const pointerKind = useRef<string>("mouse");

  // Compact 1:1-scaled viewBox on phones so text stays ~11-12px instead of shrinking to 5px; a taller
  // plot on the calibre pages spreads dense clusters apart for fingers.
  const width = narrow ? 340 : 560;
  const height = narrow ? (compact ? 240 : 310) : 270;
  const pad = narrow
    ? { top: 16, right: 16, bottom: 42, left: 60 }
    : { top: 18, right: 24, bottom: 44, left: 74 };
  const axisFont = narrow ? "11.5" : "10.5";
  const labelFont = narrow ? "11.5" : "10.5";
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
      const collides = placed.some((other) => Math.abs(other.x - lx) < 56 && Math.abs(other.y - ly) < (narrow ? 14 : 13));
      if (!collides) break;
      const step = Math.ceil((attempt + 1) / 2) * (narrow ? 14 : 13);
      ly = attempt % 2 === 0 ? Math.max(pad.top + 8, cy + 4 - step) : Math.min(pad.top + plotH - 4, cy + 4 + step);
    }
    placed.push({ x: lx, y: ly });
    labelLayout.set(round.name, { x: lx, y: ly, anchor: onLeft ? "end" : "start" });
  }

  /** The plotted round nearest a tap, within a generous radius, or null when the tap hit empty plot. */
  function nearestRound(event: MouseEvent<SVGSVGElement>): R | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const scaleX = width / rect.width;
    const scaleY = height / rect.height;
    const x = (event.clientX - rect.left) * scaleX;
    const y = (event.clientY - rect.top) * scaleY;
    const radius = TAP_RADIUS_PX * Math.max(scaleX, scaleY);
    let best: R | null = null;
    let bestDistance = radius * radius;
    for (const round of rounds) {
      const dx = xPos(totalDamage(round)) - x;
      const dy = yPos(round.penetration) - y;
      const distance = dx * dx + dy * dy;
      if (distance <= bestDistance) {
        best = round;
        bestDistance = distance;
      }
    }
    return best;
  }

  // One click handler for the whole plot picks the nearest point, so overlapping touch targets in a
  // cluster (M855 over MK 318, M995 over SSA AP) never swallow the round actually tapped.
  function handlePlotClick(event: MouseEvent<SVGSVGElement>) {
    // Keyboard "clicks" on a focused point carry no position: the point's own handler covers them.
    if (event.detail === 0) return;
    const round = nearestRound(event);
    if (!round) {
      onHover(null);
      return;
    }
    const touch = pointerKind.current !== "mouse";
    onHover(touch && round.name === activeName ? null : round.name);
  }

  function handlePointKey(event: KeyboardEvent<SVGGElement>, name: string) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onHover(name === activeName ? null : name);
  }

  // Hover follows the mouse only: on touch, pointerenter fires right before the click and would
  // select the round only for the click to toggle it straight back off.
  const onlyMouse = (event: PointerEvent, run: () => void) => {
    if (event.pointerType !== "mouse") return;
    run();
  };

  const chart = (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} ${height}`}
      className={cn("block h-auto w-full touch-manipulation select-none", narrow && !compact && "min-h-[260px]")}
      role="img"
      aria-label="Scatter plot of penetration against total damage"
      onPointerDown={(event) => {
        pointerKind.current = event.pointerType;
      }}
      onClick={handlePlotClick}
    >
      {/* Horizontal armor class grid lines */}
      {yTicks.map((tier) => {
        const y = yPos(tier);
        const label = tier >= 10 && tier <= 60 ? `C${tier / 10} (${tier})` : String(tier);
        return (
          <g key={tier}>
            <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="var(--color-line-2)" strokeDasharray={tier === 0 ? undefined : "3 3"} />
            <text x={pad.left - 8} y={y + 3.5} textAnchor="end" fill="var(--color-ink-muted)" fontSize={axisFont}>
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
            <text x={x} y={pad.top + plotH + 16} textAnchor="middle" fill="var(--color-ink-muted)" fontSize={axisFont}>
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
            onKeyDown={(event) => handlePointKey(event, round.name)}
            onPointerEnter={(event) => onlyMouse(event, () => onHover(round.name))}
            onPointerLeave={(event) => onlyMouse(event, () => onHover(null))}
            onFocus={() => onHover(round.name)}
            onBlur={() => onHover(null)}
            className="cursor-pointer outline-none"
          >
            {/* Invisible generous touch target */}
            <circle cx={cx} cy={cy} r={narrow ? 12 : 14} fill="transparent" />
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
                fontSize={active ? (narrow ? "12.5" : "11.5") : labelFont}
                fontWeight={active ? "700" : "500"}
              >
                {round.shortName}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );

  if (compact) return chart;

  return (
    <section aria-labelledby="ballistics-chart" className="flex flex-col gap-2">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
        <h2 id="ballistics-chart" className={SECTION_HEADING}>
          Penetration vs damage
        </h2>
        <span className="hidden text-xs tabular-nums text-ink-muted sm:block sm:min-h-[1lh] sm:text-right">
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
      <div className="border border-line bg-panel p-1.5 sm:p-3">
        {chart}
        {/* Phones: the readout sits right under the plot, so a tapped round reads out without scrolling. */}
        <div
          aria-live="polite"
          className="flex min-h-14 flex-col justify-center gap-1 border-t border-line px-1.5 pt-2 pb-0.5 text-xs tabular-nums text-ink-muted sm:hidden"
        >
          {activeRound ? (
            <>
              <strong className="truncate text-sm font-semibold text-ink-title">{activeRound.name}</strong>
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex flex-wrap items-center gap-x-2.5">
                  <span>
                    Pen <span className={cn("font-bold", penetrationTone(activeRound.penetration))}>{activeRound.penetration}</span>
                  </span>
                  <span>
                    Dmg <span className="font-semibold text-ink-strong">{formatAmmoDamage(activeRound)}</span>
                  </span>
                  <span className="font-semibold text-ink-strong">
                    {activeRound.price !== null ? Rubles.format(activeRound.price) : "Loot only"}
                  </span>
                </span>
                <ArmorEffectiveness penetration={activeRound.penetration} />
              </span>
            </>
          ) : (
            <span>Tap a point to read out that round and highlight it in the table.</span>
          )}
        </div>
      </div>
    </section>
  );
}
