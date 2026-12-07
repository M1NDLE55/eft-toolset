"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

/** Small square controls in the site's style, for the sharing dialogs. */

const focus = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** An on/off switch with its label beside it. */
export function Toggle({ checked, onChange, disabled, children }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("group flex items-center gap-2.5 py-1 text-sm text-ink transition-colors hover:text-ink-title disabled:opacity-50", focus)}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-5 w-9 shrink-0 items-center border p-0.5 transition-colors",
          checked ? "justify-end border-accent bg-accent/20" : "justify-start border-line-3 group-hover:border-ink-low"
        )}
      >
        <span className={cn("size-3.5 transition-colors", checked ? "bg-accent-hi" : "bg-ink-low")} />
      </span>
      {children}
    </button>
  );
}

/** A row of choices, one selected (a radio group; arrow keys move along it). */
export function Segmented<T extends string | number | null>({
  label,
  value,
  options,
  onChange,
  fill = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; title?: string }[];
  onChange: (next: T) => void;
  /** Stretch across the row, the choices sharing it equally; otherwise each is as wide as its label. */
  fill?: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  function onKeyDown(event: KeyboardEvent) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = options.findIndex((option) => option.value === value);
    const next = (index + step + options.length) % options.length;
    onChange(options[next].value);
    group.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
  }
  return (
    <div ref={group} role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cn("flex border border-line-2 bg-base", fill ? "w-full" : "w-fit")}>
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-9 min-w-11 px-3 text-3xs font-bold uppercase tracking-widest transition-colors",
              fill && "min-w-0 flex-1 truncate",
              index > 0 && "border-l border-line-2",
              active ? "bg-accent/15 text-accent-hi shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-ink-muted hover:bg-raised hover:text-ink",
              focus
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A whole number between `min` and `max`, with − and + either side. */
export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (next: number) => void }) {
  const clamp = (next: number) => Math.max(min, Math.min(max, next));
  const side = cn("flex h-9 w-8 items-center justify-center text-ink-muted transition-colors hover:bg-raised hover:text-ink disabled:pointer-events-none disabled:opacity-30", focus);
  return (
    <div className="flex border border-line-2 bg-base">
      <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(clamp(value - 1))} className={side}>
        <Minus className="size-3.5" aria-hidden />
      </button>
      <input
        aria-label={label}
        inputMode="numeric"
        value={value}
        onChange={(event) => onChange(clamp(Number(event.target.value.replace(/\D/g, "")) || min))}
        onFocus={(event) => event.currentTarget.select()}
        className={cn("h-9 w-9 border-x border-line-2 bg-transparent text-center text-sm font-semibold tabular-nums text-ink-strong", focus)}
      />
      <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(clamp(value + 1))} className={side}>
        <Plus className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
