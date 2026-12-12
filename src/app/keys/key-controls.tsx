"use client";

import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import type { SortState } from "@/app/components/reference/guide-primitives";
import { cn } from "@/lib/utils";

/*
 * The keys pages' search box and phone sort bar: the guide pages' (guide-primitives), sized for
 * touch on a phone. From sm up they look the same as the shared ones.
 */

/** A search box with a leading icon and, once something is typed, a 40px clear button inside it. */
export function KeySearchInput({
  value,
  onChange,
  label,
  placeholder,
  clearLabel = "Clear search",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Screen-reader label. */
  label: string;
  placeholder: string;
  clearLabel?: string;
}) {
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-dim" />
      <input
        type="search"
        value={value}
        enterKeyHint="search"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        // 16px text on a phone, so iOS Safari doesn't zoom in on focus; room on the right for the clear button.
        className="h-10 w-full border border-line-2 bg-base pl-9 pr-11 text-base text-ink-strong placeholder:text-ink-dim focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent sm:pr-8 sm:text-sm max-sm:[&::-webkit-search-cancel-button]:appearance-none"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={clearLabel}
          className="absolute right-0 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center text-ink-dim hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:right-2 sm:size-auto sm:p-1"
        >
          <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" aria-hidden />
        </button>
      )}
    </label>
  );
}

/** The sort buttons above a phone's stacked cards, 40px tall. */
export function KeySortBar<K extends string>({
  options,
  sort,
  onSort,
}: {
  options: { key: K; label: string }[];
  sort: SortState<K>;
  onSort: (key: K) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line bg-raised px-3 py-1.5">
      <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Sort</span>
      <div role="group" aria-label="Sort keys" className="flex items-center gap-1">
        {options.map((option) => {
          const active = sort.key === option.key;
          const Arrow = sort.descending ? ArrowDown : ArrowUp;
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={active}
              onClick={() => onSort(option.key)}
              className={cn(
                "inline-flex min-h-10 items-center gap-0.5 border px-2.5 text-2xs font-bold uppercase tracking-wider",
                active ? "border-accent bg-accent-wash text-accent-hi" : "border-line-2 text-ink-muted"
              )}
            >
              {option.label}
              {active && <Arrow className="h-3 w-3" aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
