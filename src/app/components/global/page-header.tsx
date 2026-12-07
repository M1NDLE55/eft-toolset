import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The shared frame of the site's pages, so they read as one site: the same width, the same space
 * around them, the same title, intro and section headings. Pages that are a tool filling the screen
 * (a map, a build or plan being edited) and the home screen keep their own layouts.
 */

/** The <main> of a page: centres its column, with the same space above and below on every page. */
export const PAGE_MAIN = "flex min-w-0 flex-1 justify-center px-4 pt-6 pb-12 sm:pt-10";

/** A page's column: one width for every page, set by Content width (appearance/width.css); long text inside keeps a readable measure. */
export const PAGE_COLUMN = "flex w-full max-w-(--page-width) flex-col gap-8";

/** A page's title. */
export const PAGE_TITLE = "text-2xl font-black uppercase tracking-widest text-ink-title";

/** The paragraph introducing a page, and any long text on it. */
export const PAGE_TEXT = "max-w-3xl text-sm leading-relaxed text-ink-mid";

/** A section's heading within a page. */
export const SECTION_HEADING = "text-xs font-bold uppercase tracking-widest text-accent";

/** A breadcrumb or back link above a title. */
export const PAGE_EYEBROW = "text-2xs uppercase tracking-widest text-ink-low";

export function PageHeader({
  title,
  eyebrow,
  media,
  meta,
  intro,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  /** A breadcrumb or back link above the title. */
  eyebrow?: ReactNode;
  /** A picture beside the title (a quest's or weapon's image). */
  media?: ReactNode;
  /** A short line under the title: trader, level, calibre and the like. */
  meta?: ReactNode;
  /** The paragraph introducing the page. */
  intro?: ReactNode;
  /** Buttons for the page, beside the title on wide screens. */
  actions?: ReactNode;
  /** Anything else under the intro (where the page's things are saved, a mode switch). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-col gap-3", className)}>
      {eyebrow && <div className={PAGE_EYEBROW}>{eyebrow}</div>}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          {media}
          <div className="flex min-w-0 flex-col gap-1.5">
            <h1 className={PAGE_TITLE}>{title}</h1>
            {meta && <div className="flex flex-col gap-1.5 text-sm text-ink-muted">{meta}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-1">{actions}</div>}
      </div>
      {intro && <p className={PAGE_TEXT}>{intro}</p>}
      {children}
    </header>
  );
}

/** The picture beside a title: a quest's banner or a weapon. */
export function PageMedia({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("flex h-16 w-28 shrink-0 items-center justify-center overflow-hidden bg-panel", className)}>{children}</span>;
}
