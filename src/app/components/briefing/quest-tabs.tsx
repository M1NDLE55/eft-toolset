"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface QuestTab {
  id: string;
  name: string;
  color: string;
  /** Marked complete: the name is struck through. */
  done?: boolean;
}

/**
 * A briefing's quest tabs, as many as fit on one line, then a "+N" menu with the rest. The open
 * quest always has a tab. `trailing` (the Items tab, adding a quest) follows the last tab and
 * always stays in view.
 */
export function QuestTabs({
  quests,
  selected,
  onSelect,
  tabClass,
  trailing,
}: {
  quests: QuestTab[];
  /** The quest whose tab shows as selected, if any. */
  selected: string | null;
  onSelect: (id: string) => void;
  tabClass: (selected: boolean) => string;
  trailing: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const after = useRef<HTMLDivElement>(null);
  // The ids with a tab, one per line, or null for all of them. A string, so measuring again to the
  // same answer doesn't render again.
  const [shownIds, setShownIds] = useState<string | null>(null);

  useLayoutEffect(() => {
    const strip = wrap.current;
    const sizes = measure.current;
    const end = after.current;
    if (!strip || !sizes || !end) return;
    const fit = () => {
      const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
      const widths = Array.from(sizes.children, (child) => (child as HTMLElement).offsetWidth);
      const more = widths.pop() ?? 0;
      const room = strip.clientWidth - end.offsetWidth - gap;
      const all = widths.reduce((sum, width) => sum + width + gap, 0) - gap;
      if (all <= room) {
        setShownIds(null);
        return;
      }
      // The open quest first, then the others in order while they fit beside the "+N" menu.
      const open = quests.findIndex((quest) => quest.id === selected);
      const keep: string[] = [];
      let used = more;
      const indexes = quests.map((_, index) => index);
      const order = open >= 0 ? [open, ...indexes.filter((index) => index !== open)] : indexes;
      for (const index of order) {
        const width = widths[index] + gap;
        if (keep.length > 0 && used + width > room) break;
        keep.push(quests[index].id);
        used += width;
      }
      setShownIds(keep.join("\n"));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(strip);
    observer.observe(sizes);
    observer.observe(end);
    return () => observer.disconnect();
  }, [quests, selected]);

  const shown = shownIds === null ? null : new Set(shownIds.split("\n"));
  const visible = shown ? quests.filter((quest) => shown.has(quest.id)) : quests;
  const hidden = shown ? quests.filter((quest) => !shown.has(quest.id)) : [];
  const label = (quest: QuestTab, isSelected: boolean) => (
    <>
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: quest.color }} aria-hidden />
      <span className={cn("min-w-0 truncate", isSelected ? "max-w-48" : "max-w-40", quest.done && "line-through opacity-60")}>{quest.name}</span>
      {quest.done && <span className="sr-only"> (complete)</span>}
    </>
  );

  return (
    <div ref={wrap} className="relative flex min-w-0 flex-1 items-end gap-1">
      {/* Every tab at full size, out of sight: what decides how many fit. Clipped to nothing, so the
          row doesn't widen the panel it's in (that gave the panel a sideways scrollbar). */}
      <div aria-hidden className="pointer-events-none invisible absolute top-0 left-0 size-0 overflow-hidden">
        <div ref={measure} className="absolute top-0 left-0 flex w-max gap-1">
          {quests.map((quest) => (
            <span key={quest.id} className={tabClass(quest.id === selected)}>
              {label(quest, quest.id === selected)}
            </span>
          ))}
          <span className={tabClass(false)}>
            <span className="flex -space-x-1 max-sm:hidden">
              {quests.slice(0, 3).map((quest) => (
                <span key={quest.id} className="size-2.5 rounded-full ring-2" />
              ))}
            </span>
            +{quests.length}
            <ChevronDown className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>

      {visible.map((quest) => {
        const isSelected = quest.id === selected;
        return (
          <button
            key={quest.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => onSelect(quest.id)}
            title={quest.name}
            // Only gives way on a strip too narrow for even one tab and the menu.
            className={cn(tabClass(isSelected), "min-w-16 shrink")}
          >
            {label(quest, isSelected)}
          </button>
        );
      })}

      {hidden.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" title={`${hidden.length} more quests`} className={cn(tabClass(false), "data-[state=open]:text-ink-title")}>
              {/* The dots give way on a phone, leaving the room to the open quest's name. */}
              <span className="flex -space-x-1 max-sm:hidden" aria-hidden>
                {hidden.slice(0, 3).map((quest) => (
                  <span key={quest.id} className="size-2.5 rounded-full ring-2 ring-base" style={{ background: quest.color }} />
                ))}
              </span>
              +{hidden.length}
              <span className="sr-only"> more quests</span>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="unscaled max-h-80 w-64 overflow-y-auto p-1">
            <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-3xs font-bold uppercase tracking-widest text-ink-low">More quests</DropdownMenuLabel>
            {hidden.map((quest) => (
              <DropdownMenuItem key={quest.id} onSelect={() => onSelect(quest.id)} className="gap-2.5 py-2 text-xs font-semibold text-ink-strong max-sm:min-h-11">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: quest.color }} aria-hidden />
                <span className={cn("min-w-0 flex-1 truncate", quest.done && "line-through opacity-60")}>{quest.name}</span>
                {quest.done && <span className="sr-only"> (complete)</span>}
                {quest.id === selected && <Check className="text-accent" aria-hidden />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <div ref={after} className="flex shrink-0 items-end gap-1">
        {trailing}
      </div>
    </div>
  );
}
