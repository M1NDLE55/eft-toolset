"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GROUP_PAGE_SIZES, isGroupPageSize, type GroupPageSize } from "@/app/lib/item-groups/page-size";

/** Under a group's table: which items are showing, the page size, and previous / next. */
export function GroupPagination({
  count,
  size,
  page,
  pages,
  start,
  end,
  onPage,
  onSize,
}: {
  count: number;
  size: GroupPageSize;
  page: number;
  pages: number;
  start: number;
  end: number;
  onPage: (page: number) => void;
  onSize: (size: GroupPageSize) => void;
}) {
  return (
    // One row on a phone: the label goes, the page count shortens to "2/5".
    <nav aria-label="Group pages" className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-mid sm:gap-3">
      <p aria-live="polite" className="tabular-nums">
        {count === 0 ? "No items" : `${start + 1}–${end} of ${count}`}
      </p>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <label className="flex items-center gap-2">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted max-sm:sr-only">Per page</span>
          <select
            value={size}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (isGroupPageSize(next)) onSize(next);
            }}
            className="h-10 border border-line-2 bg-panel px-2 text-base sm:h-9 sm:text-sm text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            {GROUP_PAGE_SIZES.map((option) => (
              <option key={option} value={option}>
                {option === 0 ? "All" : option}
              </option>
            ))}
          </select>
        </label>
        {pages > 1 && (
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
              <ChevronLeft />
            </Button>
            <span className="min-w-10 text-center tabular-nums sm:min-w-20">
              <span className="sm:hidden" aria-hidden>
                {page}/{pages}
              </span>
              <span className="max-sm:sr-only">
                Page {page} of {pages}
              </span>
            </span>
            <Button variant="outline" size="icon" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
    </nav>
  );
}
