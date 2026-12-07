"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { writeRaidPanelWidth } from "@/app/lib/briefing/layout-store";
import { cn } from "@/lib/utils";

/** The panel's custom property the workspace sizes it with. */
export const PANEL_WIDTH_VAR = "--panel-w";
const MIN_PANEL = 288;
const MIN_MAP = 320;
const KEY_STEP = 32;

/**
 * The split view's divider: drag it to any width (no snapping), arrow keys nudge it, and a double
 * click puts the default back. While dragging it sets the panel's width directly, so nothing but
 * the panel and the map re-lays out; the width is saved when the drag ends.
 */
export function PanelResizer({ panel, row }: { panel: RefObject<HTMLElement | null>; row: RefObject<HTMLElement | null> }) {
  const drag = useRef<{ x: number; width: number; pointer: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const clamp = (width: number) => {
    const max = (row.current?.clientWidth ?? Infinity) - MIN_MAP;
    return Math.round(Math.max(MIN_PANEL, Math.min(width, max)));
  };
  const current = () => panel.current?.getBoundingClientRect().width ?? MIN_PANEL;
  const set = (width: number) => panel.current?.style.setProperty(PANEL_WIDTH_VAR, `${width}px`);
  const save = (width: number | null) => {
    try {
      writeRaidPanelWidth(width);
    } catch {
      // Storage full or blocked: the panel keeps this width until the page reloads.
    }
  };

  function end(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || drag.current.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    document.body.style.removeProperty("user-select");
    document.body.style.removeProperty("cursor");
    save(clamp(current()));
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the quest panel"
      aria-valuemin={MIN_PANEL}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width: current(), pointer: event.pointerId };
        setDragging(true);
        // The whole page, so the cursor holds and nothing gets selected when it outruns the handle.
        document.body.style.userSelect = "none";
        document.body.style.cursor = "col-resize";
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointer !== event.pointerId) return;
        set(clamp(start.width + start.x - event.clientX));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => {
        panel.current?.style.removeProperty(PANEL_WIDTH_VAR);
        save(null);
      }}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        const step = event.key === "ArrowLeft" ? KEY_STEP : event.key === "ArrowRight" ? -KEY_STEP : 0;
        if (!step) return;
        event.preventDefault();
        const next = clamp(current() + step);
        set(next);
        save(next);
      }}
      className="group relative z-20 hidden w-0 shrink-0 touch-none outline-none lg:block"
    >
      {/* A wide target over the panel's border; the line lights up on hover, focus and drag. */}
      <span className="absolute inset-y-0 -left-1.5 w-3 cursor-col-resize" aria-hidden />
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 -left-px w-0.5 transition-colors",
          dragging ? "bg-accent" : "bg-transparent group-hover:bg-accent/60 group-focus-visible:bg-accent"
        )}
      />
    </div>
  );
}
