"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Building2, ChevronsUpDown } from "lucide-react";
import type { MapConfig } from "@/app/lib/maps/types";
import { floorName, getFloorStack } from "@/app/lib/maps/floors";
import { cn } from "@/lib/utils";
import { focusRing, overlayPanel } from "./ui";

interface FloorSwitcherProps {
  config: MapConfig;
  activeFloor: string | null;
  onChange: (floor: string | null) => void;
  /**
   * Fold the levels into a button on every screen, styled like the Layers button, that opens them
   * above itself. Otherwise they fold only on a phone or when there are many.
   */
  collapsed?: boolean;
}

const COMPACT_AFTER = 6;

export function defaultFloor(config: MapConfig) {
  return config.floors.find((floor) => floor.show)?.id ?? null;
}

export function FloorSwitcher({ config, activeFloor, onChange, collapsed = false }: FloorSwitcherProps) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);

  // A click anywhere else closes the open list.
  useEffect(() => {
    if (!expanded) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [expanded]);

  if (config.floors.length === 0) return null;

  const options = getFloorStack(config);
  const activeName = floorName(config, activeFloor);
  const compact = collapsed || options.length > COMPACT_AFTER;

  return (
    <div
      ref={root}
      className="flex flex-col items-end gap-1"
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.stopPropagation();
          setExpanded(false);
        }
      }}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
        title={collapsed ? "Map level" : undefined}
        className={cn(
          overlayPanel,
          "flex h-10 items-center gap-2 px-3 text-3xs font-bold uppercase tracking-widest",
          collapsed
            ? cn("transition-colors hover:border-accent hover:text-ink-strong", expanded ? "border-accent text-ink-strong" : "text-ink-mid")
            : "text-accent-hi",
          !compact && "sm:hidden",
          focusRing
        )}
      >
        {collapsed && <Building2 className="h-4 w-4" aria-hidden />}
        <span className="sr-only">Map level: </span>
        {activeName}
        <ChevronsUpDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden />
      </button>
      <div
        id={listId}
        role="group"
        aria-label="Map level"
        className={cn(
          overlayPanel,
          "max-h-[min(45dvh,24rem)] flex-col overflow-y-auto overscroll-contain max-sm:order-first",
          compact && "order-first",
          expanded ? "flex" : compact ? "hidden" : "hidden sm:flex"
        )}
      >
        {options.map((option) => {
          const active = option.id === activeFloor;
          return (
            <button
              key={option.id ?? "ground"}
              type="button"
              onClick={() => {
                onChange(option.id);
                setExpanded(false);
              }}
              aria-pressed={active}
              className={cn(
                "min-h-10 px-3 text-right text-3xs font-bold uppercase tracking-widest transition-colors sm:min-h-8",
                focusRing,
                active ? "bg-accent text-on-accent" : "text-ink-mid hover:bg-line hover:text-ink-strong"
              )}
            >
              {option.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
