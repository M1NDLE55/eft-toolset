"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { PAGE_EYEBROW, PAGE_TEXT, PAGE_TITLE } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";

/**
 * PageHeader's eyebrow, title, actions and intro, drawn the same, except that a phone folds the
 * intro behind an "About" button beside the title, so the page's tool starts near the top of the
 * screen. From sm up the intro always shows and the button is hidden.
 */
export function AboutHeader({
  title,
  eyebrow,
  actions,
  label = "About",
  children,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  /** Buttons for the page, beside the title on wide screens. */
  actions?: ReactNode;
  /** The About button's accessible name. */
  label?: string;
  /** The intro paragraph's content. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <header className="flex flex-col gap-3">
      {eyebrow && <div className={PAGE_EYEBROW}>{eyebrow}</div>}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4 max-sm:w-full max-sm:justify-between">
          <h1 className={PAGE_TITLE}>{title}</h1>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            aria-label={label}
            onClick={() => setOpen((value) => !value)}
            className="-my-1 flex min-h-10 shrink-0 items-center gap-1 border border-line-2 px-2.5 text-2xs font-bold uppercase tracking-widest text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent sm:hidden"
          >
            About
            <ChevronDown aria-hidden className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </button>
        </div>
        {actions && <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-1">{actions}</div>}
      </div>
      <p id={id} className={cn(PAGE_TEXT, !open && "max-sm:hidden")}>
        {children}
      </p>
    </header>
  );
}
