"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronDown, LoaderCircle, Plus, RussianRuble } from "lucide-react";
import type { BuildStats, MissingSlot } from "@/app/lib/builds/stats";
import type { PriceSources } from "@/app/lib/types/gunBuilder";
import { cn } from "@/lib/utils";
import { formatRub, formatRubCompact } from "./format";

function Delta({ value, better, digits = 0 }: { value: number; better: "up" | "down"; digits?: number }) {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  if (rounded === 0) return null;
  const good = better === "up" ? rounded > 0 : rounded < 0;
  return (
    <span className={cn("text-2xs font-bold tabular-nums", good ? "text-emerald-300" : "text-red-300")}>
      {rounded > 0 ? "+" : ""}
      {rounded.toFixed(digits)}
    </span>
  );
}

function Stat({
  label,
  shortLabel,
  value,
  delta,
  loading,
  className,
}: {
  label: string;
  shortLabel?: string;
  value: string;
  delta?: React.ReactNode;
  loading: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 bg-panel px-3 py-2 sm:py-2.5 lg:gap-0 lg:py-1.5", className)}>
      <dt className="truncate text-3xs font-bold uppercase tracking-widest text-ink-muted">
        {shortLabel ? (
          <>
            {/* Short on phones and in the sidebar. */}
            <span className="sm:hidden lg:inline">{shortLabel}</span>
            <span className="max-sm:hidden lg:hidden">{label}</span>
          </>
        ) : (
          label
        )}
      </dt>
      <dd className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        {loading ? (
          <span className="h-6 w-16 animate-shimmer lg:h-5" />
        ) : (
          <>
            <span className="truncate text-base font-black tabular-nums text-ink-title sm:text-lg lg:text-sm">{value}</span>
            {delta}
          </>
        )}
      </dd>
    </div>
  );
}

/** A price source the build's cost counts: a checkbox, so it reads as on or off at a glance. */
function SourceToggle({
  label,
  shortLabel,
  title,
  active,
  onClick,
}: {
  label: string;
  /** Shown instead of the label in the sidebar (lg). */
  shortLabel?: string;
  title: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={active}
      aria-label={label}
      title={title}
      onClick={onClick}
      className={cn(
        "flex h-8 items-center gap-2 border px-2.5 text-3xs font-bold uppercase tracking-widest transition-colors lg:h-7 lg:gap-1.5 lg:px-1.5 lg:tracking-wider focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        active ? "border-accent bg-accent-wash text-ink-title" : "border-line-2 text-ink-muted hover:border-line-3 hover:text-ink"
      )}
    >
      <span
        aria-hidden
        className={cn("flex h-3.5 w-3.5 shrink-0 items-center justify-center border", active ? "border-accent bg-accent text-on-accent" : "border-line-3")}
      >
        {active && <Check className="h-3 w-3" strokeWidth={3} />}
      </span>
      {shortLabel ? (
        <>
          <span className="lg:hidden">{label}</span>
          <span className="max-lg:hidden">{shortLabel}</span>
        </>
      ) : (
        label
      )}
    </button>
  );
}

export function missingKey(missing: MissingSlot) {
  return `${missing.parentPath.join("/")}/${missing.slot.id}`;
}

export function PriceSourcesControl({
  priceSources,
  onChange,
  stacked = false,
}: {
  priceSources: PriceSources;
  onChange: (sources: PriceSources) => void;
  /** In the sidebar (lg): the label above, one full-width chip per line. */
  stacked?: boolean;
}) {
  return (
    <div
      role="group"
      aria-labelledby="price-sources-label"
      className={cn("flex flex-wrap items-center gap-2", stacked && "lg:flex-col lg:items-stretch lg:gap-1.5")}
    >
      <span id="price-sources-label" className="text-3xs font-bold uppercase tracking-widest text-ink-dim">
        {stacked ? (
          <>
            <span className="lg:hidden">Buy parts from</span>
            <span className="max-lg:hidden">Buy from</span>
          </>
        ) : (
          "Buy parts from"
        )}
      </span>
      <div className={cn("flex gap-1.5", stacked && "lg:flex-col lg:gap-1")}>
        <SourceToggle
          label="Traders"
          title="Count trader prices in the build's cost"
          active={priceSources.traders}
          onClick={() => onChange({ ...priceSources, traders: !priceSources.traders })}
        />
        <SourceToggle
          label="Flea market"
          shortLabel={stacked ? "Flea" : undefined}
          title="Count flea market prices in the build's cost"
          active={priceSources.flea}
          onClick={() => onChange({ ...priceSources, flea: !priceSources.flea })}
        />
      </div>
    </div>
  );
}

/** What the cost counts, as short points. */
function costNotes(stats: BuildStats, priceSources: PriceSources): string[] {
  if (!priceSources.traders && !priceSources.flea) return ["Pick a source for the cost"];
  const notes: string[] = [];
  const missing = stats.costMissingCount;
  if (missing > 0) notes.push(`*${missing} part${missing === 1 ? "" : "s"} unpriced`);
  notes.push("Cheapest source");
  const included = stats.purchase.asPreset ? stats.purchase.owned.size : 0;
  if (included > 0) notes.push(`Bought as preset (${included} part${included === 1 ? "" : "s"})`);
  notes.push("Recoil is estimated");
  return notes;
}

export function StatsPanel({
  stats,
  loading,
  priceSources,
  onPriceSourcesChange,
  onFillSlot,
  onFillCheapest,
  filling,
}: {
  stats: BuildStats;
  loading: boolean;
  priceSources: PriceSources;
  onPriceSourcesChange: (sources: PriceSources) => void;
  onFillSlot: (slot: MissingSlot) => void;
  onFillCheapest: (slot: MissingSlot | null) => void;
  filling: string | null;
}) {
  const base = stats.base;
  const noSources = !priceSources.traders && !priceSources.flea;
  const statsLoading = loading && !base;
  // Phones: where the cost comes from folds behind one line, so the parts start higher.
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sourcesSummary = noSources
    ? "No source"
    : [priceSources.traders && "Traders", priceSources.flea && "Flea"].filter(Boolean).join(" + ");

  return (
    <section aria-label="Build stats" className="flex flex-col gap-px border border-line bg-line">
      {/* Phones show these in the sticky MobileStatsBar instead. */}
      <dl className="grid grid-cols-6 gap-px max-sm:hidden lg:grid-cols-1">
        <Stat
          label="Ergonomics"
          shortLabel="Ergo"
          className="col-span-2 lg:col-span-1"
          loading={statsLoading}
          value={stats.ergonomics === null ? "-" : String(Math.round(stats.ergonomics))}
          delta={base && stats.ergonomics !== null && <Delta value={stats.ergonomics - base.ergonomics} better="up" />}
        />
        <Stat
          label="Vertical recoil"
          shortLabel="Recoil V"
          className="col-span-2 lg:col-span-1"
          loading={statsLoading}
          value={stats.recoilVertical === null ? "-" : String(Math.round(stats.recoilVertical))}
          delta={
            base?.recoilVertical != null &&
            stats.recoilVertical !== null && <Delta value={stats.recoilVertical - base.recoilVertical} better="down" />
          }
        />
        <Stat
          label="Horizontal recoil"
          shortLabel="Recoil H"
          className="col-span-2 lg:col-span-1"
          loading={statsLoading}
          value={stats.recoilHorizontal === null ? "-" : String(Math.round(stats.recoilHorizontal))}
          delta={
            base?.recoilHorizontal != null &&
            stats.recoilHorizontal !== null && <Delta value={stats.recoilHorizontal - base.recoilHorizontal} better="down" />
          }
        />
        <Stat
          label="Weight"
          className="col-span-3 lg:col-span-1"
          loading={statsLoading}
          value={stats.ergonomics === null ? "-" : `${stats.weight.toFixed(2)} kg`}
          delta={base && <Delta value={stats.weight - base.weight} better="down" digits={2} />}
        />
        <Stat
          label={stats.costMissingCount > 0 && !noSources ? "Cost*" : "Cost"}
          loading={statsLoading}
          value={noSources ? "-" : formatRub(stats.costRUB)}
          className="col-span-3 lg:col-span-1"
        />
      </dl>

      <button
        type="button"
        aria-expanded={sourcesOpen}
        aria-controls="build-cost-sources"
        onClick={() => setSourcesOpen((open) => !open)}
        className="flex h-10 items-center justify-between gap-2 bg-panel px-3 text-left text-3xs font-bold uppercase tracking-widest text-ink-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:hidden"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="text-ink-dim">Buy from</span>
          <span className={cn("truncate", noSources ? "text-amber-300" : "text-ink-title")}>{sourcesSummary}</span>
          {stats.costMissingCount > 0 && !noSources && (
            <span className="shrink-0 normal-case tracking-normal text-ink-low">· {stats.costMissingCount} unpriced</span>
          )}
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", sourcesOpen && "rotate-180")} aria-hidden />
      </button>
      <div
        id="build-cost-sources"
        className={cn(
          "flex flex-wrap items-center gap-x-4 gap-y-2 bg-panel px-3 py-2 lg:flex-col lg:items-stretch lg:gap-y-1.5",
          !sourcesOpen && "max-sm:hidden"
        )}
      >
        <PriceSourcesControl priceSources={priceSources} onChange={onPriceSourcesChange} stacked />
        <ul aria-label="About the cost" className="flex list-disc flex-col gap-0.5 pl-4 text-xs text-ink-low marker:text-ink-dim lg:pl-3 lg:text-3xs">
          {costNotes(stats, priceSources).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>

      {stats.missingRequired.length > 0 && (
        <div className="flex flex-col gap-2 bg-accent-deep px-3 py-2 sm:flex-row sm:items-start lg:flex-col lg:items-stretch">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-bold text-accent-hi">
              <AlertTriangle className="h-3.5 w-3.5" />
              {stats.missingRequired.length} required slot{stats.missingRequired.length === 1 ? "" : "s"} empty
            </span>
            {stats.missingRequired.map((missing) => {
              const key = missingKey(missing);
              const busy = filling === key || filling === "all";
              return (
                <span key={key} className="flex h-8 max-w-full items-stretch border border-dashed border-accent-dim">
                  <button
                    type="button"
                    onClick={() => onFillSlot(missing)}
                    title={`Choose a part for ${missing.label}`}
                    className="flex min-w-0 items-center gap-1 px-2 text-3xs font-bold uppercase tracking-widest text-accent-hi transition-colors hover:bg-accent-wash hover:text-ink-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink-title"
                  >
                    <Plus className="h-3 w-3 shrink-0" />
                    <span className="truncate">{missing.slot.name}</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(filling) || noSources}
                    onClick={() => onFillCheapest(missing)}
                    aria-label={`Fill ${missing.label} with the cheapest compatible part`}
                    title="Fill with the cheapest compatible part"
                    className="flex w-8 shrink-0 items-center justify-center border-l border-dashed border-accent-dim text-accent transition-colors hover:bg-accent-wash hover:text-ink-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink-title disabled:opacity-40"
                  >
                    {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RussianRuble className="h-3.5 w-3.5" />}
                  </button>
                </span>
              );
            })}
          </div>
          <button
            type="button"
            disabled={Boolean(filling) || noSources}
            onClick={() => onFillCheapest(null)}
            title={noSources ? "Select a price source first" : "Fill every empty required slot with the cheapest compatible part"}
            className="flex h-8 shrink-0 items-center justify-center gap-1.5 border border-accent px-3 text-3xs font-bold uppercase tracking-widest text-ink-title lg:h-auto lg:min-h-8 lg:px-2 lg:py-1.5 lg:tracking-wider transition-colors hover:bg-accent hover:text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-title disabled:pointer-events-none disabled:opacity-40"
          >
            {filling === "all" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <RussianRuble className="h-3.5 w-3.5" />}
            Fill all cheapest
          </button>
        </div>
      )}
    </section>
  );
}

/** Remembers a stat's last value and reports how far it moved, for a couple of seconds after it changes. */
function useStatChange(value: number | null, settled: boolean) {
  const [previous, setPrevious] = useState(value);
  const [change, setChange] = useState<{ delta: number; id: number } | null>(null);
  if (value !== previous) {
    setPrevious(value);
    // Not while parts are still loading in: the numbers settle on their own then.
    if (settled && value !== null && previous !== null) setChange({ delta: value - previous, id: (change?.id ?? 0) + 1 });
  }
  useEffect(() => {
    if (!change) return;
    const timer = window.setTimeout(() => setChange(null), 2200);
    return () => window.clearTimeout(timer);
  }, [change]);
  return change;
}

function BarStat({
  label,
  value,
  format,
  formatDelta,
  better,
  settled,
}: {
  label: string;
  value: number | null;
  format: (value: number) => string;
  formatDelta: (value: number) => string;
  better: "up" | "down";
  settled: boolean;
}) {
  const change = useStatChange(value, settled);
  const shownDelta = change ? formatDelta(Math.abs(change.delta)) : "";
  const visible = change && shownDelta !== formatDelta(0);
  const good = change ? (better === "up" ? change.delta > 0 : change.delta < 0) : false;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col items-center justify-center px-1 py-1 transition-colors duration-700",
        visible ? (good ? "bg-emerald-950/60" : "bg-red-950/50") : "bg-transparent"
      )}
    >
      <dt className="truncate text-3xs font-bold uppercase tracking-wider text-ink-muted">{label}</dt>
      <dd className="flex min-w-0 max-w-full flex-col items-center leading-tight">
        <span className="truncate text-sm font-black tabular-nums text-ink-title">{value === null ? "-" : format(value)}</span>
        <span
          aria-hidden={!visible}
          className={cn(
            "h-3.5 text-2xs font-bold tabular-nums leading-3.5",
            visible ? (good ? "text-emerald-300" : "text-red-300") : "text-transparent"
          )}
        >
          {visible ? `${change!.delta > 0 ? "+" : "−"}${shownDelta}` : "·"}
        </span>
      </dd>
    </div>
  );
}

/**
 * Phones (below sm): the build's headline stats in a bar that sticks to the top while the parts list
 * scrolls under it, so picking a part shows its effect straight away. Each stat flashes its change.
 */
export function MobileStatsBar({
  stats,
  loading,
  priceSources,
}: {
  stats: BuildStats;
  loading: boolean;
  priceSources: PriceSources;
}) {
  const noSources = !priceSources.traders && !priceSources.flea;
  const settled = !loading;
  const round = (value: number) => String(Math.round(value));
  return (
    <section
      aria-label="Build stats at a glance"
      className="sticky top-0 z-20 -mx-4 border-b border-line bg-base/95 px-2 backdrop-blur supports-backdrop-filter:bg-base/85 sm:hidden"
    >
      <dl className="grid grid-cols-5 divide-x divide-line">
        <BarStat label="Ergo" value={stats.ergonomics} format={round} formatDelta={round} better="up" settled={settled} />
        <BarStat label="Rec V" value={stats.recoilVertical} format={round} formatDelta={round} better="down" settled={settled} />
        <BarStat label="Rec H" value={stats.recoilHorizontal} format={round} formatDelta={round} better="down" settled={settled} />
        <BarStat
          label="Weight"
          value={stats.ergonomics === null ? null : stats.weight}
          format={(value) => `${value.toFixed(2)}kg`}
          formatDelta={(value) => value.toFixed(2)}
          better="down"
          settled={settled}
        />
        <BarStat
          label={stats.costMissingCount > 0 && !noSources ? "Cost*" : "Cost"}
          value={noSources ? null : stats.costRUB}
          format={(value) => formatRubCompact(value)}
          formatDelta={(value) => formatRubCompact(value)}
          better="down"
          settled={settled}
        />
      </dl>
    </section>
  );
}
