"use client";

import { useState, type PointerEvent } from "react";
import { formatMoney, Rubles } from "@/app/lib/currency";
import type { FleaCurrency } from "@/app/lib/prices/flea-currency";
import { changeSinceLastVisit, type PricePoint } from "@/app/lib/price-history";
import { marketPointsIn, marketSeries, type MarketPoint } from "@/app/lib/prices/market-history";
import { cn } from "@/lib/utils";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function ago(timestamp: number, now: number) {
  const minutes = Math.round((timestamp - now) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}

export function ChangeBadge({ points, price, now }: { points: readonly PricePoint[]; price: number | null; now: number }) {
  const change = price !== null ? changeSinceLastVisit(points, price, now) : null;
  if (!change || Math.abs(change.ratio) < 0.005) return null;
  const up = change.ratio > 0;
  return (
    <span
      title={`Was ${Rubles.format(change.previous)} ${ago(change.since, now)}`}
      className={cn("text-3xs font-semibold tabular-nums", up ? "text-emerald-400" : "text-red-400")}
    >
      {up ? "▲" : "▼"} {Math.abs(change.ratio * 100).toFixed(1)}%
    </span>
  );
}

const DAY_MS = 24 * 60 * 60_000;
export const CHART_RANGES = [
  { id: "24h", label: "24h", ms: DAY_MS },
  { id: "7d", label: "7d", ms: 7 * DAY_MS },
  { id: "30d", label: "30d", ms: 30 * DAY_MS },
] as const;
export type ChartRange = (typeof CHART_RANGES)[number]["id"];

/** The page's current prices, to end the line at: the flea's in the item's flea currency, the trader's in roubles. */
export interface LiveMarketPrice {
  flea: number | null;
  trader: number | null;
}

const pointTime = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const startDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/**
 * The line a chart draws for a range: the recorded points within it, ending at the live price when
 * the page has one newer than the last recording.
 */
export function marketChartSeries(
  points: readonly MarketPoint[],
  rangeMs: number,
  now: number,
  live: LiveMarketPrice | null,
  currency: FleaCurrency = "RUB"
) {
  const { basis, points: line } = marketSeries(marketPointsIn(points, currency));
  const series = line.filter((point) => now - point.t <= rangeMs);
  const current = live ? (basis === "flea" ? live.flea : live.trader) : null;
  if (current !== null && current > 0 && (series.length === 0 || now - series[series.length - 1].t > 5 * 60_000)) series.push({ t: now, p: current });
  return { basis, series };
}

/** An item's market history: the lowest flea listing (or best trader sell) over the last day, week or month. */
export function MarketHistoryChart({
  points,
  currency = "RUB",
  live,
  now,
}: {
  points: readonly MarketPoint[];
  /** The item's flea currency now: flea points in another are left out, and the flea line is drawn in it. */
  currency?: FleaCurrency;
  live: LiveMarketPrice | null;
  now: number;
}) {
  const [range, setRange] = useState<ChartRange>("7d");
  const [hover, setHover] = useState<number | null>(null);
  const rangeMs = CHART_RANGES.find((entry) => entry.id === range)!.ms;
  const { basis, series } = marketChartSeries(points, rangeMs, now, live, currency);
  // The trader line is roubles; the flea line is in the flea's currency.
  const money = (amount: number) => (basis === "flea" ? formatMoney(amount, currency) : Rubles.format(amount));
  const label = basis === "flea" ? "Lowest flea listing" : "Best trader sell";

  const controls = (
    <div className="flex gap-1" role="group" aria-label="Time range">
      {CHART_RANGES.map((entry) => (
        <button
          key={entry.id}
          type="button"
          aria-pressed={range === entry.id}
          onClick={() => {
            setRange(entry.id);
            setHover(null);
          }}
          className={cn(
            "h-10 min-w-11 border px-2 text-3xs sm:h-7 sm:min-w-0 font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent",
            range === entry.id ? "border-accent bg-accent-wash text-ink-title" : "border-line-2 text-ink-muted hover:text-ink"
          )}
        >
          {entry.label}
        </button>
      ))}
    </div>
  );

  if (series.length < 2) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-ink-muted">{label}</p>
          {controls}
        </div>
        <p className="py-3 text-sm text-ink-muted">Not enough recorded prices in this range yet.</p>
      </div>
    );
  }

  const values = series.map((point) => point.p);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const start = series[0].t;
  const end = series[series.length - 1].t;
  const span = Math.max(1, end - start);
  const spread = max - min;
  const x = (t: number) => ((t - start) / span) * 100;
  // A price that never moved is drawn across the middle.
  const y = (p: number) => (spread > 0 ? 36 - ((p - min) / spread) * 32 : 20);
  const path = series.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.t).toFixed(2)},${y(point.p).toFixed(2)}`).join(" ");
  const first = series[0].p;
  const last = series[series.length - 1].p;
  const ratio = first > 0 ? (last - first) / first : 0;
  const hovered = hover !== null ? series[hover] : null;

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = start + ((event.clientX - box.left) / Math.max(1, box.width)) * span;
    let nearest = 0;
    for (let index = 1; index < series.length; index += 1) {
      if (Math.abs(series[index].t - t) < Math.abs(series[nearest].t - t)) nearest = index;
    }
    setHover(nearest);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          {label}
          {Math.abs(ratio) >= 0.0005 && (
            <>
              {" "}
              <span className={cn("font-semibold tabular-nums", ratio > 0 ? "text-emerald-400" : "text-red-400")}>
                {ratio > 0 ? "▲ +" : "▼ "}
                {(ratio * 100).toFixed(1)}%
              </span>
            </>
          )}
        </p>
        {controls}
      </div>
      {/* Taller on phones, where a tap (or a sideways drag) reads a point; the read-out stays after the
          finger lifts, and vertical drags still scroll the page. */}
      <div
        className="relative h-28 w-full touch-pan-y sm:h-14 sm:touch-none"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerMove}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setHover(null);
        }}
      >
        <svg
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          role="img"
          aria-label={`${label} from ${money(first)} to ${money(last)} since ${startDate.format(start)}, between ${money(min)} and ${money(max)}`}
        >
          <path d={path} fill="none" stroke="var(--color-accent-hi)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {hovered && (
          <>
            <div className="pointer-events-none absolute inset-y-0 w-px bg-line-3" style={{ left: `${x(hovered.t)}%` }} />
            <div
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel bg-accent-hi"
              style={{ left: `${x(hovered.t)}%`, top: `${(y(hovered.p) / 40) * 100}%` }}
            />
            <div
              role="status"
              className={cn(
                "pointer-events-none absolute -top-1 z-10 -translate-y-full whitespace-nowrap border border-line-2 bg-raised px-2 py-1 text-3xs shadow-lg",
                x(hovered.t) > 60 ? "-translate-x-full" : ""
              )}
              style={{ left: `${x(hovered.t)}%` }}
            >
              <span className="font-semibold tabular-nums text-ink-strong">{money(hovered.p)}</span>{" "}
              <span className="text-ink-muted">{hover === series.length - 1 && hovered.t === now ? "now" : pointTime.format(hovered.t)}</span>
            </div>
          </>
        )}
      </div>
      <div className="flex justify-between text-3xs tabular-nums text-ink-low">
        <span>Since {startDate.format(start)}</span>
        <span>
          {money(min)} – {money(max)}
        </span>
      </div>
    </div>
  );
}
