"use client";

import { useRef, useState, type MouseEvent } from "react";
import { ExternalLink, Info, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FLOOR_PLAN_DISCLAIMER, floorPlanCredit, type FloorPlan } from "@/app/lib/maps/undrawn";
import { cn } from "@/lib/utils";

const link = "text-accent-hi underline underline-offset-2 hover:text-ink-title";
const toolButton =
  "inline-flex min-h-9 items-center gap-1.5 border border-line-2 bg-panel px-2.5 text-xs text-ink-strong hover:border-accent-hi focus-visible:outline-2 focus-visible:outline-accent-hi";

export function FloorPlanCredit({ plan, className }: { plan: FloorPlan; className?: string }) {
  const credit = floorPlanCredit(plan);
  return (
    <span className={cn("text-2xs text-ink-low", className)}>
      {credit.before}
      <a href={credit.link.href} target="_blank" rel="noopener noreferrer" className={link}>
        {credit.link.text}
      </a>
      {credit.after}
    </span>
  );
}

/** The stopgap note: the same words wherever a floor plan shows. */
export function FloorPlanDisclaimer({ detail, className }: { detail?: string; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 border border-dashed border-line-2 p-3 text-sm text-ink-mid", className)}>
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
      <span>
        {FLOOR_PLAN_DISCLAIMER}
        {detail && <span className="mt-1 block text-xs text-ink-muted">{detail}</span>}
      </span>
    </p>
  );
}

/**
 * The full-size picture in a window: fitted to the screen at first, and at its own size (every pixel,
 * so the room key reads) after a tap or the zoom button, scrolling around it. Zooming in from a tap
 * keeps the tapped spot under the finger.
 */
function FloorPlanViewer({ plan, mapName, open, onOpenChange }: { plan: FloorPlan; mapName: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [zoomed, setZoomed] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  function zoomAt(event: MouseEvent<HTMLImageElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const next = !zoomed;
    setZoomed(next);
    if (!next) return;
    requestAnimationFrame(() => {
      const view = scroller.current;
      if (!view) return;
      view.scrollLeft = x * view.scrollWidth - view.clientWidth / 2;
      view.scrollTop = y * view.scrollHeight - view.clientHeight / 2;
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setZoomed(false);
      }}
    >
      <DialogContent
        className="flex h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-6xl flex-col gap-2 border-line-2 bg-base p-2 pt-12 sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:p-3 sm:pt-12"
        closeClassName="right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full border border-ink-faint bg-line text-ink-bright opacity-100 hover:border-accent-hi hover:bg-line-2 focus:ring-accent-hi focus:ring-offset-base data-[state=open]:bg-line data-[state=open]:text-ink-bright [&_svg]:h-5 [&_svg]:w-5"
      >
        <DialogTitle className="absolute top-4 right-14 left-3 truncate text-sm font-semibold text-ink-strong">
          {mapName} floor plan
        </DialogTitle>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)} className={toolButton}>
            {zoomed ? <ZoomOut className="h-4 w-4" aria-hidden /> : <ZoomIn className="h-4 w-4" aria-hidden />}
            {zoomed ? "Fit to screen" : "Full size"}
          </button>
          <a href={plan.full.src} target="_blank" rel="noopener" className={toolButton}>
            Open image <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>
        <div
          ref={scroller}
          data-testid="floor-plan-scroller"
          className={cn("min-h-0 flex-1 overflow-auto bg-well", !zoomed && "flex items-center justify-center")}
        >
          <img
            src={plan.full.src}
            width={plan.full.width}
            height={plan.full.height}
            alt={plan.alt}
            decoding="async"
            onClick={zoomAt}
            className={cn(
              "block",
              zoomed ? "h-auto w-auto max-w-none cursor-zoom-out" : "h-auto max-h-full w-auto max-w-full cursor-zoom-in object-contain"
            )}
          />
        </div>
        <DialogDescription asChild>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-ink-body">{FLOOR_PLAN_DISCLAIMER}</span>
            <FloorPlanCredit plan={plan} />
          </div>
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A map's floor plan picture with its note and credit, opening full size. The picture is a link to
 * the full-size file, so it opens without scripts too; with them it opens the zoomable window.
 */
export function FloorPlanFigure({
  plan,
  mapName,
  detail,
  className,
}: {
  plan: FloorPlan;
  mapName: string;
  /** A line under the note, such as what can't be done without a drawn map. */
  detail?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <figure className={cn("flex flex-col gap-2", className)}>
      <FloorPlanDisclaimer detail={detail} />
      <a
        href={plan.full.src}
        aria-label={`Open ${mapName}'s floor plan full size`}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          setOpen(true);
        }}
        className="group relative mx-auto block w-full max-w-3xl cursor-zoom-in border border-line bg-well focus-visible:outline-2 focus-visible:outline-accent-hi"
      >
        <img
          src={plan.preview.src}
          width={plan.preview.width}
          height={plan.preview.height}
          alt={plan.alt}
          decoding="async"
          className="block h-auto w-full"
        />
        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 bg-black/70 px-2 py-1 text-xs text-ink-strong opacity-90 group-hover:opacity-100">
          <Maximize2 className="h-3.5 w-3.5" aria-hidden /> Full size
        </span>
      </a>
      <figcaption className="mx-auto flex w-full max-w-3xl flex-col gap-0.5">
        <span className="text-xs text-ink-body">
          {mapName}: {plan.title}, from the game.
        </span>
        <FloorPlanCredit plan={plan} />
      </figcaption>
      <FloorPlanViewer plan={plan} mapName={mapName} open={open} onOpenChange={setOpen} />
    </figure>
  );
}
