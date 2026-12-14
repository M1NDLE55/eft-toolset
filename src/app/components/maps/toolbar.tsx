"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  ChevronsDown,
  ChevronUp,
  EllipsisVertical,
  Eraser,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Redo2,
  Route,
  Ruler,
  StickyNote,
  Type,
  Undo2,
} from "lucide-react";
import type { PlanTool } from "@/app/lib/maps/types";
import { PLAN_COLORS } from "@/app/lib/maps/types";
import type { ToolbarPrefs, ToolbarSide } from "@/app/lib/maps/toolbar-store";
import { cn } from "@/lib/utils";
import { focusRing, overlayPanel } from "./ui";

export const TOOLS: { tool: PlanTool; label: string; shortcut: string; icon: typeof Pencil }[] = [
  { tool: "select", label: "Select and pan", shortcut: "V", icon: MousePointer2 },
  { tool: "route", label: "Route waypoints", shortcut: "R", icon: Route },
  { tool: "pen", label: "Freehand pen", shortcut: "P", icon: Pencil },
  { tool: "arrow", label: "Arrow", shortcut: "A", icon: MoveUpRight },
  { tool: "note", label: "Note pin", shortcut: "N", icon: StickyNote },
  { tool: "text", label: "Text", shortcut: "T", icon: Type },
  { tool: "eraser", label: "Eraser", shortcut: "E", icon: Eraser },
  { tool: "measure", label: "Measure distance", shortcut: "M", icon: Ruler },
];

const COLOR_TOOLS: PlanTool[] = ["pen", "arrow", "note", "text"];

const COLOR_NAMES: Record<(typeof PLAN_COLORS)[number], string> = {
  "#c8b384": "Sand",
  "#9bc878": "Green",
  "#e2a852": "Amber",
  "#d46b6b": "Red",
  "#78b6d2": "Blue",
  "#f0f0f0": "White",
};

// 40–45px on a phone, so the whole column fits a short screen (it scrolls when it doesn't).
const toolButton = cn(
  "flex size-10 shrink-0 items-center justify-center transition-colors disabled:pointer-events-none disabled:opacity-30",
  focusRing
);

const idleButton = "text-ink-mid hover:bg-line hover:text-ink-strong";

const optionButton = cn(
  "flex min-h-11 items-center gap-2 px-3 text-left text-3xs font-bold uppercase tracking-widest text-ink-body transition-colors hover:bg-raised-2 hover:text-ink-strong",
  focusRing
);

const SIDES: { side: ToolbarSide; label: string }[] = [
  { side: "left", label: "Left hand" },
  { side: "right", label: "Right hand" },
];

interface ToolbarProps {
  tool: PlanTool;
  onToolChange: (tool: PlanTool) => void;
  color: string;
  onColorChange: (color: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  prefs: ToolbarPrefs;
  onPrefsChange: (changes: Partial<ToolbarPrefs>) => void;
  /**
   * A row (for across the top of the map, the colours below it) instead of a column down its side.
   * Phones keep their layout along the bottom either way.
   */
  row?: boolean;
}

// The row, from phone width up.
const ROW = {
  outer: "sm:items-center",
  tools: "sm:flex-row",
  divider: "sm:mx-0 sm:my-2 sm:h-auto sm:w-px",
  colors: "sm:grid-cols-6",
};

export function Toolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  prefs,
  onPrefsChange,
  row = false,
}: ToolbarProps) {
  const active = TOOLS.find((entry) => entry.tool === tool) ?? TOOLS[0];
  const ActiveIcon = active.icon;
  const collapsed = prefs.collapsed;
  const hiddenWhenCollapsed = collapsed ? "max-sm:hidden" : "";
  const [optionsOpen, setOptionsOpen] = useState(false);
  const toolsBox = useRef<HTMLDivElement>(null);
  const optionsTrigger = useRef<HTMLButtonElement>(null);
  const optionsId = useId();

  // A tap anywhere else closes the options.
  useEffect(() => {
    if (!optionsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!toolsBox.current?.contains(event.target as Node)) setOptionsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [optionsOpen]);

  function chooseOption(changes: Partial<ToolbarPrefs>) {
    onPrefsChange(changes);
    if (changes.collapsed) setOptionsOpen(false);
  }

  return (
    <div
      className={cn(
        // On a phone the column may be taller than the map: it keeps to the room it's given and scrolls.
        "flex items-end gap-2 max-sm:max-h-full max-sm:min-h-0 sm:flex-col sm:items-start",
        prefs.side === "right" ? "max-sm:flex-row-reverse" : "max-sm:flex-row",
        row && ROW.outer
      )}
    >
      <div
        ref={toolsBox}
        className="relative z-10 flex max-sm:max-h-full max-sm:min-h-0"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !optionsOpen) return;
          event.stopPropagation();
          setOptionsOpen(false);
          optionsTrigger.current?.focus();
        }}
      >
        <div
          role="toolbar"
          aria-label="Plan tools"
          aria-orientation="vertical"
          className={cn(
            overlayPanel,
            "flex flex-col max-sm:max-h-full max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:scrollbar-none",
            row && ROW.tools
          )}
        >
          {collapsed && (
            <button
              type="button"
              title={`Show all tools (current: ${active.label})`}
              onClick={() => onPrefsChange({ collapsed: false })}
              aria-expanded={false}
              className={cn(toolButton, "relative bg-accent text-on-accent sm:hidden")}
            >
              <ChevronUp className="absolute left-1/2 top-0.5 h-3 w-3 -translate-x-1/2 opacity-70" aria-hidden />
              <ActiveIcon className="mt-1.5 h-4 w-4" aria-hidden />
              <span className="sr-only">Show all tools. Current tool: {active.label}</span>
            </button>
          )}
          {TOOLS.map(({ tool: id, label, shortcut, icon: Icon }) => (
            <button
              key={id}
              type="button"
              title={`${label} (${shortcut})`}
              aria-keyshortcuts={shortcut}
              onClick={() => onToolChange(id)}
              aria-pressed={id === tool}
              className={cn(toolButton, hiddenWhenCollapsed, id === tool ? "bg-accent text-on-accent" : idleButton)}
            >
              <Icon className="h-4 w-4" aria-hidden />
              <span className="sr-only">{label}</span>
            </button>
          ))}
          <span aria-hidden className={cn("mx-2 my-0.5 h-px shrink-0 bg-line-2", row && ROW.divider)} />
          <button
            type="button"
            title="Undo (Ctrl+Z)"
            aria-keyshortcuts="Control+Z Meta+Z"
            onClick={onUndo}
            disabled={!canUndo}
            className={cn(toolButton, idleButton)}
          >
            <Undo2 className="h-4 w-4" aria-hidden />
            <span className="sr-only">Undo</span>
          </button>
          <button
            type="button"
            title="Redo (Ctrl+Shift+Z)"
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
            onClick={onRedo}
            disabled={!canRedo}
            className={cn(toolButton, idleButton)}
          >
            <Redo2 className="h-4 w-4" aria-hidden />
            <span className="sr-only">Redo</span>
          </button>
          <span aria-hidden className={cn("mx-2 my-0.5 h-px shrink-0 bg-line-2 sm:hidden", hiddenWhenCollapsed)} />
          <button
            ref={optionsTrigger}
            type="button"
            title="Toolbar options"
            aria-expanded={optionsOpen}
            aria-controls={optionsId}
            onClick={() => setOptionsOpen((value) => !value)}
            className={cn(toolButton, "sm:hidden", hiddenWhenCollapsed, optionsOpen ? "bg-line text-ink-title" : idleButton)}
          >
            <EllipsisVertical className="h-4 w-4" aria-hidden />
            <span className="sr-only">Toolbar options</span>
          </button>
        </div>
        {/* Outside the scrolling column so it isn't clipped, and raised clear of the floor button in the other corner. */}
        {optionsOpen && (
          <ToolbarOptions id={optionsId} prefs={prefs} onChoose={chooseOption} />
        )}
      </div>

      {COLOR_TOOLS.includes(tool) && (
        <div
          role="group"
          aria-label="Drawing color"
          className={cn(
            overlayPanel,
            "flex flex-col max-sm:max-h-full max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:scrollbar-none sm:grid sm:grid-cols-2",
            row && ROW.colors,
            hiddenWhenCollapsed
          )}
        >
          {PLAN_COLORS.map((swatch) => (
            <button
              key={swatch}
              type="button"
              title={COLOR_NAMES[swatch]}
              onClick={() => onColorChange(swatch)}
              aria-pressed={swatch === color}
              className={cn(toolButton, "sm:size-5")}
            >
              <span
                aria-hidden
                className={cn(
                  "block size-5 border-2 sm:size-full sm:border",
                  swatch === color ? "border-white" : "border-black/40"
                )}
                style={{ backgroundColor: swatch }}
              />
              <span className="sr-only">{COLOR_NAMES[swatch]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The phone toolbar's options: collapse it, or move it to the other hand. */
function ToolbarOptions({
  id,
  prefs,
  onChoose,
}: {
  id: string;
  prefs: ToolbarPrefs;
  onChoose: (changes: Partial<ToolbarPrefs>) => void;
}) {
  return (
    <div
      id={id}
      role="group"
      aria-label="Toolbar options"
      className={cn(
        overlayPanel,
        // Its bottom sits above the floor button's height, so the two never overlap.
        "absolute bottom-12 z-20 flex w-52 flex-col bg-base/97 p-1 sm:hidden",
        prefs.side === "right" ? "right-full mr-2" : "left-full ml-2"
      )}
    >
      <button type="button" onClick={() => onChoose({ collapsed: true })} className={optionButton}>
        <ChevronsDown className="h-4 w-4 text-accent" aria-hidden />
        Collapse toolbar
      </button>
      <span aria-hidden className="-mx-1 my-1 h-px bg-line" />
      <p className="px-3 pb-1 pt-1 text-3xs font-bold uppercase tracking-widest text-ink-low">Toolbar side</p>
      <div className="grid grid-cols-2 gap-1">
        {SIDES.map(({ side, label }) => (
          <button
            key={side}
            type="button"
            aria-pressed={prefs.side === side}
            onClick={() => onChoose({ side })}
            className={cn(
              "min-h-11 text-3xs font-bold uppercase tracking-widest transition-colors",
              focusRing,
              prefs.side === side ? "bg-accent text-on-accent" : "border border-line-2 text-ink-mid hover:text-ink-strong"
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
