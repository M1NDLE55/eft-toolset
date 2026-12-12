import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { Rubles } from "@/app/lib/currency";
import { safeHref } from "@/app/lib/knight/markdown";
import { cn } from "@/lib/utils";

/*
 * Pieces every Knight visual card shares: the frame, out-links, thumbnails, stat bars, money and
 * the "Snapshot" tag that keeps an old price card from reading as live. Cards sit on the raw page
 * background and on Smoked Glass alike, so surfaces stay translucent and borders hairline.
 */

export const eyebrowClass = "text-4xs font-bold uppercase tracking-widest text-ink-faint";

/** "₽236 840", or the fallback when there is no number. */
export function rub(value: number | null | undefined, fallback = "-") {
  return typeof value === "number" && Number.isFinite(value) ? Rubles.format(value) : fallback;
}

export function num(value: number | null | undefined, digits = 0) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 })
    : "-";
}

export const has = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** A link Knight's card may carry (https, a path here, or the dev server), else null. */
export function cardHref(url: string | null | undefined): string | null {
  return url ? safeHref(url) : null;
}

/** An outbound link, opened in a new tab so the chat stays put. Plain text when the URL isn't allowed. */
export function OutLink({
  href,
  children,
  className,
  title,
  arrow = true,
}: {
  href: string | null | undefined;
  children: ReactNode;
  className?: string;
  title?: string;
  arrow?: boolean;
}) {
  const safe = cardHref(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" title={title} className={className}>
      {children}
      {arrow && <ArrowUpRight className="ml-0.5 inline size-3 shrink-0 align-[-0.1em]" aria-hidden />}
    </a>
  );
}

// A phone gets a 32px-tall target.
export const headerLinkClass =
  "inline-flex shrink-0 items-center border border-line-2 bg-base/40 px-2 py-1 max-sm:min-h-8 text-3xs font-bold uppercase tracking-widest text-ink-soft transition-colors hover:border-accent hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent";

export const nameLinkClass = "text-ink-title underline-offset-2 hover:text-accent-hi hover:underline focus-visible:outline-2 focus-visible:outline-accent";

/** An item or weapon picture in its bordered well. Shows `fallback` (or nothing) without a usable image. */
export function Thumb({ src, className, imgClassName, fallback }: { src?: string | null; className?: string; imgClassName?: string; fallback?: ReactNode }) {
  const safe = src ? safeHref(src) : null;
  return (
    <span className={cn("flex shrink-0 items-center justify-center overflow-hidden border border-line/60 bg-base/70", className)}>
      {safe ? <img src={safe} alt="" loading="lazy" decoding="async" className={cn("max-h-full max-w-full object-contain", imgClassName)} /> : fallback}
    </span>
  );
}

/** The local calendar day of a timestamp, or "" when unreadable. */
function dayKey(time: number) {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? "" : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "Dec 9" (with the year when it isn't this year) when `createdAt` falls on an earlier day than `now`; else null. */
export function snapshotDate(createdAt: number | undefined, now = new Date()): string | null {
  if (createdAt === undefined) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || dayKey(createdAt) === dayKey(now.getTime()) || date.getTime() > now.getTime()) return null;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Marks prices read on an earlier day, so an old card never passes for live ones. */
export function SnapshotTag({ date }: { date: string | null | undefined }) {
  if (!date) return null;
  return (
    <span
      title={`Prices as they were on ${date}, not live`}
      className="shrink-0 border border-line-2 bg-base/40 px-1.5 py-0.5 text-4xs font-semibold uppercase tracking-wider text-ink-dim"
    >
      Snapshot · {date}
    </span>
  );
}

/** A Knight visual's frame: a slim header (eyebrow, title, optional subtitle and actions) over the body. */
export function VisualCard({
  kind,
  eyebrow,
  title,
  subtitle,
  actions,
  leading,
  children,
  footer,
  className,
  bodyClassName,
}: {
  kind: string;
  eyebrow: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      data-knight-visual={kind}
      className={cn("group/visual flex min-w-0 flex-col border border-line/70 bg-panel/60 text-xs text-ink-body transition-colors hover:border-line-2", className)}
    >
      {/* On a phone the title keeps at least half the row and wraps to two lines; actions too wide to
          fit beside it drop to their own row, on the right. */}
      <header className="flex min-w-0 items-center gap-2 border-b border-line/60 px-2.5 py-1.5 max-sm:flex-wrap max-sm:gap-y-1.5 sm:gap-2.5 sm:px-3 sm:py-2">
        {leading}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-sm:min-w-[55%]">
          <span className={eyebrowClass}>{eyebrow}</span>
          <h3 className="text-sm font-semibold leading-tight text-ink-title [overflow-wrap:anywhere] max-sm:line-clamp-2 sm:truncate">{title}</h3>
          {subtitle && <span className="truncate text-2xs text-ink-muted">{subtitle}</span>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-sm:ml-auto">{actions}</div>}
      </header>
      {children !== undefined && children !== null && children !== false && <div className={cn("flex flex-col gap-2 px-2.5 py-2 sm:gap-2.5 sm:px-3 sm:py-2.5", bodyClassName)}>{children}</div>}
      {footer && <footer className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-line/60 bg-base/25 px-2.5 py-1.5 sm:gap-x-3 sm:gap-y-1.5 sm:px-3 sm:py-2">{footer}</footer>}
    </section>
  );
}

/** One stat as a label, a thin bar and the number: the same row the best-builds page draws. */
export function StatBar({
  label,
  value,
  share,
  tone = "accent",
}: {
  label: string;
  value: string;
  share: number;
  tone?: "accent" | "good";
}) {
  const width = Math.max(0.04, Math.min(1, Number.isFinite(share) ? share : 0)) * 100;
  return (
    <div className="flex items-center gap-2 text-xs" data-stat={label}>
      <span className="w-24 shrink-0 text-ink-muted">{label}</span>
      <span className="h-[4px] flex-1 overflow-hidden bg-line" aria-hidden>
        <span className={cn("block h-full", tone === "good" ? "bg-emerald-400" : "bg-accent")} style={{ width: `${width}%` }} />
      </span>
      <span className={cn("w-14 shrink-0 text-right font-semibold tabular-nums", tone === "good" ? "text-emerald-300" : "text-ink-strong")}>{value}</span>
    </div>
  );
}

/** A small square-cornered pill. */
export function Pill({ children, tone = "plain", title, className }: { children: ReactNode; tone?: "plain" | "gold" | "good" | "bad" | "info"; title?: string; className?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 border px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wider tabular-nums",
        tone === "plain" && "border-line-2 text-ink-mid",
        tone === "gold" && "border-accent-line bg-accent-wash text-accent-hi",
        tone === "good" && "border-emerald-900/60 bg-emerald-950/30 text-emerald-300",
        tone === "bad" && "border-red-900/60 bg-red-950/30 text-red-300",
        tone === "info" && "border-sky-900/60 bg-sky-950/30 text-sky-300",
        className
      )}
    >
      {children}
    </span>
  );
}

/** "+4.2%" / "−3.1%" over 48 hours, coloured by direction. */
export function ChangePill({ percent }: { percent: number | null | undefined }) {
  if (!has(percent)) return null;
  const rounded = Math.round(percent * 10) / 10;
  const tone = rounded > 0 ? "good" : rounded < 0 ? "bad" : "plain";
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "±";
  return (
    <Pill tone={tone} title="Flea price change over the last 48 hours">
      {sign}
      {Math.abs(rounded)}% 48h
    </Pill>
  );
}
