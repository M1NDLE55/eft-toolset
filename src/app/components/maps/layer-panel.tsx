"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { Check, Layers, LoaderCircle, X } from "lucide-react";
import type { LayerGroupOptions } from "@/app/lib/maps/layer-options";
import { cn } from "@/lib/utils";
import { LayerIcon } from "./layer-icon";
import { focusRing, iconButton, overlayPanel } from "./ui";

interface LayerPanelProps {
  groups: LayerGroupOptions[] | null;
  enabled: ReadonlySet<string>;
  onChange: (ids: string[], checked: boolean) => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  /** Start open on wide screens, where the panel leaves most of the map visible. */
  openOnWideScreens?: boolean;
}

const WIDE_QUERY = "(min-width: 1024px)";

function subscribeWide(listener: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function useWideScreen() {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false
  );
}

// Once someone closes the panel, later maps in the same visit start closed too.
let closedThisVisit = false;

export function LayerPanel({
  groups,
  enabled,
  onChange,
  loading,
  error,
  onRetry,
  openOnWideScreens = false,
}: LayerPanelProps) {
  const wide = useWideScreen();
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? (openOnWideScreens && wide && !closedThisVisit);
  const panelId = useId();

  function setOpen(next: boolean | ((value: boolean) => boolean)) {
    const value = typeof next === "function" ? next(open) : next;
    closedThisVisit = !value;
    setChoice(value);
  }

  return (
    <>
      {/* A phone's panel covers most of the map: a tap anywhere else closes it (and does nothing else). */}
      {open && (
        <div aria-hidden className="pointer-events-auto absolute inset-0 sm:hidden" onClick={() => setOpen(false)} />
      )}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        title="Map layers"
        className={cn(
          overlayPanel,
          "flex h-10 items-center gap-2 px-3 text-3xs font-bold uppercase tracking-widest transition-colors hover:border-accent hover:text-ink-strong max-sm:min-w-10 max-sm:justify-center max-sm:gap-1.5 max-sm:px-2.5",
          focusRing,
          open ? "border-accent text-ink-strong" : "text-ink-mid"
        )}
      >
        {loading ? (
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Layers className="h-4 w-4" aria-hidden />
        )}
        {/* A phone shows the icon (and count), leaving the title room to be read. */}
        <span className="max-sm:sr-only">Layers</span>
        {enabled.size > 0 && (
          <span className="bg-accent px-1.5 py-0.5 text-3xs font-bold leading-none text-on-accent">
            {enabled.size}
            <span className="sr-only"> enabled</span>
          </span>
        )}
      </button>

      {open && (
        <section
          id={panelId}
          aria-label="Map layers"
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
          className={cn(
            overlayPanel,
            // On a phone the map's top bar spans the map, so the panel takes the height under the bar,
            // short of a strip of map at the bottom to tap to close it.
            "pointer-events-auto absolute inset-x-2 z-10 flex flex-col bg-base/97 max-sm:top-14 max-sm:max-h-[calc(100%-(--spacing(16))-5rem)] sm:top-full sm:left-auto sm:right-3 sm:max-h-[min(70dvh,32rem)] sm:w-72"
          )}
        >
          <header className="flex items-center justify-between border-b border-line-2 pl-3">
            <h2 className="text-3xs font-bold uppercase tracking-widest text-accent">Map layers</h2>
            <div className="flex items-center">
              {enabled.size > 0 && (
                <button
                  type="button"
                  onClick={() => onChange(Array.from(enabled), false)}
                  className={cn(
                    "h-10 px-3 text-3xs font-bold uppercase tracking-widest text-ink-muted hover:text-ink-strong sm:h-9",
                    focusRing
                  )}
                >
                  Clear
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} className={iconButton}>
                <X className="h-4 w-4" aria-hidden />
                <span className="sr-only">Close layer panel</span>
              </button>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {error ? (
              <div className="flex flex-col items-start gap-2 p-2">
                <p className="text-xs text-red-300">Map data could not be loaded.</p>
                <button
                  type="button"
                  onClick={onRetry}
                  className={cn(
                    "h-9 border border-line-2 px-3 text-3xs font-bold uppercase tracking-widest text-ink-mid hover:border-accent hover:text-ink-strong",
                    focusRing
                  )}
                >
                  Retry
                </button>
              </div>
            ) : !groups ? (
              <div className="flex flex-col gap-1.5 p-1.5" aria-label="Loading map layers">
                {Array.from({ length: 8 }, (_, index) => (
                  <div key={index} className="h-7 animate-pulse bg-raised-2" />
                ))}
              </div>
            ) : groups.length === 0 ? (
              <p className="p-2 text-xs text-ink-muted">No layers are available for this map.</p>
            ) : (
              groups.map((group) => {
                const groupIds = group.options.map((option) => option.id);
                const allOn = groupIds.every((id) => enabled.has(id));
                return (
                  <div key={group.name} role="group" aria-label={group.name} className="mb-2 last:mb-0">
                    <div className="flex items-center justify-between px-1.5 pb-0.5 pt-1.5">
                      <h3 className="text-3xs font-bold uppercase tracking-widest text-ink-low">
                        {group.name}
                      </h3>
                      <button
                        type="button"
                        onClick={() => onChange(groupIds, !allOn)}
                        className={cn(
                          "min-h-10 px-1.5 text-3xs uppercase tracking-widest text-ink-low hover:text-accent sm:min-h-8",
                          focusRing
                        )}
                      >
                        {allOn ? "Hide all" : "Show all"}
                        <span className="sr-only"> {group.name}</span>
                      </button>
                    </div>
                    {group.options.map((option) => {
                      const checked = enabled.has(option.id);
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => onChange([option.id], !checked)}
                          className={cn(
                            "flex min-h-10 w-full items-center gap-2.5 px-1.5 text-left transition-colors hover:bg-raised-2 sm:min-h-8",
                            focusRing
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center border",
                              checked ? "border-accent bg-accent" : "border-line-3"
                            )}
                          >
                            {checked && <Check className="size-3 text-on-accent" strokeWidth={3} />}
                          </span>
                          <LayerIcon layerId={option.id} />
                          <span
                            className={cn("min-w-0 flex-1 truncate text-xs", checked ? "text-ink-strong" : "text-ink-mid")}
                          >
                            {option.label}
                          </span>
                          <span className="text-3xs tabular-nums text-ink-low">{option.count}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}
    </>
  );
}
