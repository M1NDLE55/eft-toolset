"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Rubles } from "@/app/lib/currency";
import { bestSell } from "@/app/lib/item-price";
import { itemHref } from "@/app/lib/item-links";
import { customEncodeURI } from "@/app/lib/URIEncoding";
import { useItemsInGroup, useMarketBoard } from "@/app/lib/cache/hooks";
import type { MarketRow } from "@/app/lib/cache/types";
import { changeSinceLastVisit, usePriceHistories, type PricePoint } from "@/app/lib/price-history";
import { ChangeBadge } from "@/app/components/item/price-trend";
import { useGroups } from "@/app/lib/item-groups/store";
import type { Group } from "@/app/lib/item-groups/validation";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { useGameMode } from "@/components/game-mode/context";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import { plural } from "@/app/lib/seo/format";

const focus = "focus-visible:outline-2 focus-visible:outline-accent";
const eyebrow = "text-3xs font-bold uppercase tracking-widest";
const noItems: string[] = [];

export function ItemIcon({ src, size = 28 }: { src: string | null | undefined; size?: number }) {
  const style = { width: size, height: size };
  return src ? (
    <Image src={src} alt="" width={size} height={size} style={style} className="shrink-0 bg-raised object-contain" />
  ) : (
    <span style={style} className="shrink-0 bg-raised-2" />
  );
}

function Percent({ value, title }: { value: number; title?: string }) {
  const up = value > 0;
  return (
    <span title={title} className={cn("text-3xs font-semibold tabular-nums", up ? "text-emerald-400" : "text-red-400")}>
      {up ? "▲" : "▼"} {Math.abs(value).toFixed(1)}%
    </span>
  );
}

/** The change since the viewer last saw the price, or the 48-hour flea change when there is none. */
export function PriceChange({
  points,
  price,
  percent48h,
  now,
}: {
  points: readonly PricePoint[];
  price: number | null;
  percent48h: number | null | undefined;
  now: number;
}) {
  const seen = price !== null ? changeSinceLastVisit(points, price, now) : null;
  if (seen && Math.abs(seen.ratio) >= 0.005) return <ChangeBadge points={points} price={price} now={now} />;
  if (percent48h && Math.abs(percent48h) >= 0.5) return <Percent value={percent48h} title="Flea price over the last 48 hours" />;
  return null;
}

export function Panel({ title, href, hint, children }: { title: string; href: string; hint: string; children: ReactNode }) {
  const id = `home-${href.slice(1)}`;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 border border-line bg-panel p-4">
      {/* The hint drops below the title rather than cut it short. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={id} className="min-w-0">
          <Link
            href={href}
            className={cn(
              "group flex items-center gap-1 text-xs font-bold uppercase tracking-widest text-ink-strong hover:text-ink-title max-sm:-my-3 max-sm:min-h-10",
              focus
            )}
          >
            <span className="truncate">{title}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </h2>
        <span className={cn(eyebrow, "text-accent")}>{hint}</span>
      </div>
      {children}
    </section>
  );
}

export function Rows({ count }: { count: number }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-9 w-full" />
      ))}
    </div>
  );
}

export const rowClass = cn(
  "group -mx-2 flex min-w-0 items-center gap-2.5 px-2 py-1.5 transition-colors hover:bg-raised",
  focus
);

export function GroupTile({ group, now, children }: { group: Group; now: number; children?: ReactNode }) {
  const { gameMode } = useGameMode();
  // Large libraries can have dozens of groups. Fetch only those near the viewport.
  const target = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (visible || !target.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true);
    }, { rootMargin: "240px" });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [visible]);
  const { items, loading, error } = useItemsInGroup(visible ? group.items : noItems);
  const history = usePriceHistories(gameMode, group.items, visible);
  let total = 0;
  let current = 0;
  let previous = 0;
  for (const item of items) {
    const best = bestSell(item);
    if (!best) continue;
    total += best.price;
    const seen = changeSinceLastVisit(history(item.name), best.price, now);
    if (seen) {
      current += best.price;
      previous += seen.previous;
    }
  }
  const change = previous > 0 ? ((current - previous) / previous) * 100 : 0;

  return (
    <Link
      href={`/item-groups/${customEncodeURI(group.name)}`}
      className={cn(
        "group flex min-w-0 flex-col gap-1 border border-line bg-base p-3 transition-colors hover:border-accent",
        focus
      )}
    >
      <span className="truncate text-sm font-semibold text-ink-strong group-hover:text-ink-title">{group.name}</span>
      {children}
      <span ref={target} className="flex flex-wrap items-baseline gap-x-2">
        {group.items.length === 0 ? (
          <span className="text-sm text-ink-low">Empty</span>
        ) : error && !items.length ? (
          <span className="text-xs text-ink-muted">Prices unavailable</span>
        ) : !visible || loading ? (
          <Skeleton className="h-6 w-28" />
        ) : (
          <span className="text-lg font-semibold tabular-nums text-ink-strong">{Rubles.format(total)}</span>
        )}
        {Math.abs(change) >= 0.5 && <Percent value={change} title="Since your last visit" />}
      </span>
      <span className="text-2xs text-ink-low">{plural(group.items.length, "item")}</span>
    </Link>
  );
}

export function GroupsPanel({ offerSetup = false }: { offerSetup?: boolean }) {
  const groups = useGroups();
  const [now] = useState(() => Date.now());
  if (!groups.length) {
    return offerSetup ? (
      <Link href="/item-groups" className={cn("inline-flex min-h-9 items-center self-start text-sm text-accent-hi hover:underline", focus)}>
        Create a watchlist from an item group →
      </Link>
    ) : null;
  }

  return (
    <Panel title="Watchlists" href="/item-groups" hint="Best sell totals">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2">
        {groups.slice(0, 3).map((group) => (
          <GroupTile key={group.name} group={group} now={now} />
        ))}
      </div>
    </Panel>
  );
}

function MoverList({
  title,
  rows,
  limit,
  mode,
  traderOnly = false,
}: {
  title: string;
  rows: MarketRow[] | null;
  limit?: number;
  mode: "change" | "slot";
  /** The mode's flea trades in another currency, so per-slot rows are trader prices only. */
  traderOnly?: boolean;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 bg-panel p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <h3 className="text-xs font-bold uppercase tracking-widest text-ink-strong">{title}</h3>
        <span className="text-2xs text-ink-muted">{mode === "slot" ? (traderOnly ? "Trader offer" : "Best offer") : "Flea · 48h"}</span>
      </div>
      {!rows ? (
        <Rows count={limit ?? 6} />
      ) : rows.length === 0 ? (
        <p className="py-4 text-sm text-ink-low">Nothing to show right now.</p>
      ) : (
        <ul className="flex flex-col">
          {rows.slice(0, limit).map((row) => (
            <li key={row.name}>
              <Link href={itemHref(row)} title={row.name} className={rowClass}>
                <ItemIcon src={row.gridImageLink} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-baseline justify-between gap-1">
                    <span className="truncate text-sm text-ink-body group-hover:text-ink-title">{row.shortName || row.name}</span>
                    {mode === "change" && row.changeLast48hPercent !== null && <Percent value={row.changeLast48hPercent} title="Flea price over the last 48 hours" />}
                    {mode === "slot" && <span className="shrink-0 text-2xs text-ink-mid">{row.vendor}</span>}
                  </span>
                  <span className="flex flex-wrap justify-between gap-x-2 text-2xs tabular-nums text-ink-muted">
                    {(mode === "change" || row.price !== row.perSlot) && <span>{Rubles.format(row.price)}</span>}
                    {mode === "slot" && <strong className="text-ink-strong">{Rubles.format(row.perSlot)} / slot</strong>}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MarketBoardPanels({ highlights = false }: { highlights?: boolean }) {
  const { board, error, retry, updatedAt } = useMarketBoard();
  const { gameMode } = useGameMode();
  const limit = highlights ? 3 : undefined;
  const checked = updatedAt ? new Date(updatedAt) : null;
  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 border border-red-900/60 bg-panel p-4 text-sm text-red-200">
        The market board could not be loaded.
        <button type="button" onClick={retry} className={cn("underline underline-offset-2 hover:text-ink-title", focus)}>
          Retry
        </button>
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-widest text-ink-title">{highlights ? "Market highlights" : "Market board"}</h2>
        <span className="text-xs text-ink-muted">
          {MODE_LABEL[gameMode]}
          {checked && <time dateTime={checked.toISOString()}> · Checked {checked.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-px border border-line bg-line md:grid-cols-3">
        <MoverList title="Risers" rows={board?.risers ?? null} mode="change" limit={limit} />
        <MoverList title="Fallers" rows={board?.fallers ?? null} mode="change" limit={limit} />
        <MoverList title="Best per slot" rows={board?.perSlot ?? null} mode="slot" limit={limit} traderOnly={Boolean(board?.foreignFlea)} />
      </div>
    </section>
  );
}
