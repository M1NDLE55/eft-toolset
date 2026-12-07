"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { Maximize2, Minimize2, Scan, ZoomIn, ZoomOut } from "lucide-react";
import type { FlowLayout, PositionedNode } from "@/app/lib/builds/tree-layout";
import type { ItemLookup } from "@/app/lib/builds/stats";
import { cn } from "@/lib/utils";
import { BuilderNode, type MissingStatus } from "./build-node";

function missingStatus(node: PositionedNode, loading: boolean, unavailable: ReadonlySet<string>): MissingStatus {
  if (node.itemId && unavailable.has(node.itemId)) return "unavailable";
  return loading ? "loading" : "failed";
}

interface BuildCanvasProps {
  /** The bar above the parts (the heading and its options); on the canvas, the zoom controls share it. */
  header?: React.ReactNode;
  flow: FlowLayout;
  items: ItemLookup;
  loading: boolean;
  unavailable: ReadonlySet<string>;
  weaponFallback?: { shortName: string; gridImageLink: string | null };
  onOpen: (node: PositionedNode) => void;
  onRemove: (node: PositionedNode) => void;
  onIntent: (node: PositionedNode) => void;
}

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.6;
const DESKTOP_QUERY = "(min-width: 640px)";

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function subscribeMedia(listener: () => void) {
  const media = window.matchMedia(DESKTOP_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function subscribeFullscreen(listener: () => void) {
  document.addEventListener("fullscreenchange", listener);
  return () => document.removeEventListener("fullscreenchange", listener);
}

/** Focuses a part; `reveal` brings it into view (the canvas pans to it; the list scrolls). */
function focusTarget(container: HTMLElement | null, id: string, reveal: (element: HTMLElement) => void) {
  const element = container?.querySelector<HTMLElement>(`[data-nav-id="${CSS.escape(id)}"]`);
  if (!element || (element instanceof HTMLButtonElement && element.disabled)) return false;
  element.focus({ preventScroll: true });
  reveal(element);
  return true;
}

function scrollIntoReach(element: HTMLElement) {
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function handleTreeKeys(event: React.KeyboardEvent<HTMLElement>, nodes: PositionedNode[], reveal: (element: HTMLElement) => void = scrollIntoReach) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const origin = (event.target as HTMLElement).closest<HTMLElement>("[data-builder-node]");
  const current = origin?.dataset.navId ?? origin?.querySelector<HTMLElement>("[data-nav-id]")?.dataset.navId;
  const index = nodes.findIndex((node) => node.id === current);
  if (index === -1) return;
  const node = nodes[index];
  const pathKey = node.path.join("/");
  let order: PositionedNode[] = [];
  switch (event.key) {
    case "ArrowDown":
      order = nodes.slice(index + 1);
      break;
    case "ArrowUp":
      order = nodes.slice(0, index).reverse();
      break;
    case "ArrowRight":
      order = nodes.filter((entry) => entry.parentPath.join("/") === pathKey && entry.path.length === node.path.length + 1);
      break;
    case "ArrowLeft":
      order = node.path.length === 0 ? [] : nodes.filter((entry) => entry.path.join("/") === node.parentPath.join("/"));
      break;
    case "Home":
      order = nodes;
      break;
    case "End":
      order = nodes.slice().reverse();
      break;
    default:
      return;
  }
  event.preventDefault();
  for (const entry of order) {
    if (focusTarget(event.currentTarget, entry.id, reveal)) return;
  }
}

export function BuildCanvas(props: BuildCanvasProps) {
  const desktop = useSyncExternalStore(
    subscribeMedia,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true
  );
  return (
    <>
      <p id="build-tree-keys" className="sr-only">
        Use the arrow keys to move between parts. Right opens a part&apos;s slots, left returns to its parent.
      </p>
      {desktop ? (
        <TreeCanvas {...props} />
      ) : (
        <div className="flex flex-col gap-2">
          {props.header}
          <TreeList {...props} />
        </div>
      )}
    </>
  );
}

/** How far a press must move before it pans instead of clicking. */
const DRAG_THRESHOLD = 4;
/** At least this much of the tree stays inside the canvas, so it can't be dragged out of reach. */
const KEEP_VISIBLE = 64;
/** Space kept around a part brought into view, and around the tree when fitted. */
const REVEAL_MARGIN = 24;

interface View {
  x: number;
  y: number;
  scale: number;
}

/**
 * The parts tree as a canvas: a fixed-size viewport, no scrollbars. Dragging anywhere (a part too,
 * once the press moves) pans it freely; Ctrl or ⌘ with the wheel (or a trackpad pinch) zooms around the
 * pointer. The plain wheel isn't the canvas's: the page scrolls past it.
 */
function TreeCanvas({
  header,
  flow,
  items,
  loading,
  unavailable,
  weaponFallback,
  onOpen,
  onRemove,
  onIntent,
}: BuildCanvasProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const [panning, setPanning] = useState(false);
  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    () => document.fullscreenElement !== null,
    () => false
  );

  /** Keeps part of the tree inside the viewport, however far it is dragged. */
  function bounded(next: View): View {
    const viewport = viewportRef.current;
    if (!viewport) return next;
    const width = flow.width * next.scale;
    const height = flow.height * next.scale;
    const keepX = Math.min(KEEP_VISIBLE, width);
    const keepY = Math.min(KEEP_VISIBLE, height);
    return {
      scale: next.scale,
      x: Math.min(viewport.clientWidth - keepX, Math.max(keepX - width, next.x)),
      y: Math.min(viewport.clientHeight - keepY, Math.max(keepY - height, next.y)),
    };
  }

  function zoomTo(next: number, anchorX?: number, anchorY?: number) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    setView((current) => {
      const scale = clampZoom(next);
      if (scale === current.scale) return current;
      const x = anchorX ?? viewport.clientWidth / 2;
      const y = anchorY ?? viewport.clientHeight / 2;
      // The point under the anchor stays under it.
      const graphX = (x - current.x) / current.scale;
      const graphY = (y - current.y) / current.scale;
      return bounded({ scale, x: x - graphX * scale, y: y - graphY * scale });
    });
  }

  const zoomWithWheel = useEffectEvent((factor: number, x: number, y: number) => {
    zoomTo(view.scale * factor, x, y);
  });

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      zoomWithWheel(Math.exp(-event.deltaY * 0.002), event.clientX - rect.left, event.clientY - rect.top);
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, []);

  /** Pans just enough to show an element (a part focused by keyboard or Tab). */
  function reveal(element: HTMLElement) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const box = element.getBoundingClientRect();
    const area = viewport.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (box.left < area.left + REVEAL_MARGIN) dx = area.left + REVEAL_MARGIN - box.left;
    else if (box.right > area.right - REVEAL_MARGIN) dx = Math.max(area.right - REVEAL_MARGIN - box.right, area.left + REVEAL_MARGIN - box.left);
    if (box.top < area.top + REVEAL_MARGIN) dy = area.top + REVEAL_MARGIN - box.top;
    else if (box.bottom > area.bottom - REVEAL_MARGIN) dy = Math.max(area.bottom - REVEAL_MARGIN - box.bottom, area.top + REVEAL_MARGIN - box.top);
    if (dx !== 0 || dy !== 0) setView((current) => bounded({ ...current, x: current.x + dx, y: current.y + dy }));
  }

  // The viewport clips its content, but the browser can still scroll it (to show a focused part).
  // Any such scroll becomes a pan instead, so the view and the controls stay in step.
  function absorbScroll() {
    const viewport = viewportRef.current;
    if (!viewport || (viewport.scrollLeft === 0 && viewport.scrollTop === 0)) return;
    const { scrollLeft, scrollTop } = viewport;
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    setView((current) => bounded({ ...current, x: current.x - scrollLeft, y: current.y - scrollTop }));
  }

  function fit() {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scale = clampZoom(
      Math.min(1, (viewport.clientWidth - REVEAL_MARGIN * 2) / flow.width, (viewport.clientHeight - REVEAL_MARGIN * 2) / flow.height)
    );
    setView({
      scale,
      x: Math.max(REVEAL_MARGIN, (viewport.clientWidth - flow.width * scale) / 2),
      y: Math.max(REVEAL_MARGIN, (viewport.clientHeight - flow.height * scale) / 2),
    });
  }

  async function toggleFullscreen() {
    const shell = shellRef.current;
    if (!shell) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await shell.requestFullscreen();
    } catch {
    }
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onPart = (event.target as HTMLElement).closest("[data-builder-node]") !== null;
    // On the background a press pans at once; on a part it stays a click unless it moves.
    if (!onPart) event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, view };
    let dragging = !onPart;
    if (dragging) setPanning(true);
    // Once a press on a part becomes a drag, the click it ends with isn't one.
    const swallowClick = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };

    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      const dx = move.clientX - start.x;
      const dy = move.clientY - start.y;
      if (!dragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        dragging = true;
        setPanning(true);
        if (onPart) viewport.addEventListener("click", swallowClick, { capture: true });
      }
      setView(bounded({ ...start.view, x: start.view.x + dx, y: start.view.y + dy }));
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== event.pointerId) return;
      setPanning(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      // The click (if any) follows this event in the same turn; a drag that ended outside the canvas has none.
      if (dragging && onPart) setTimeout(() => viewport.removeEventListener("click", swallowClick, { capture: true }), 0);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  const toolButton =
    "flex h-8 w-8 items-center justify-center text-ink-muted transition-colors hover:bg-raised-2 hover:text-ink-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40";

  return (
    <div
      ref={shellRef}
      className={cn(
        "relative border border-line bg-base",
        isFullscreen && "flex h-screen w-screen flex-col"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line bg-panel py-1 pl-3 pr-1">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">{header}</div>
        <div className="flex items-center border border-line bg-base">
          <button type="button" className={toolButton} onClick={() => zoomTo(view.scale / 1.2)} disabled={view.scale <= MIN_ZOOM} aria-label="Zoom out">
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="h-8 min-w-12 px-1 text-3xs font-bold tabular-nums tracking-widest text-ink-muted hover:text-ink-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
            onClick={() => zoomTo(1)}
            aria-label="Reset zoom to 100%"
          >
            {Math.round(view.scale * 100)}%
          </button>
          <button type="button" className={toolButton} onClick={() => zoomTo(view.scale * 1.2)} disabled={view.scale >= MAX_ZOOM} aria-label="Zoom in">
            <ZoomIn className="h-4 w-4" />
          </button>
          <button type="button" className={cn(toolButton, "border-l border-line")} onClick={fit} aria-label="Fit tree in view">
            <Scan className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={cn(toolButton, "border-l border-line")}
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <div
        ref={viewportRef}
        data-build-canvas=""
        data-panning={panning ? "" : undefined}
        onPointerDown={handlePointerDown}
        onScroll={absorbScroll}
        onFocus={(event) => {
          if (event.target !== event.currentTarget) reveal(event.target as HTMLElement);
        }}
        // Links and images would start a native drag (and cancel the pan) instead.
        onDragStart={(event) => event.preventDefault()}
        className={cn(
          "relative touch-none select-none overflow-hidden cursor-grab data-[panning]:cursor-grabbing",
          isFullscreen ? "flex-1" : "h-[min(78vh,max(var(--canvas-height),--spacing(96)))] min-h-60"
        )}
        style={{ "--canvas-height": `${flow.height + REVEAL_MARGIN * 2}px` } as React.CSSProperties}
      >
        <div
          className="unscaled absolute left-0 top-0 origin-top-left"
          style={{ width: flow.width, height: flow.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          <svg className="pointer-events-none absolute inset-0" width={flow.width} height={flow.height} aria-hidden="true">
            {flow.edges.map((edge) => {
              const mid = edge.x1 + (edge.x2 - edge.x1) / 2;
              return (
                <path
                  key={edge.id}
                  d={`M ${edge.x1} ${edge.y1} H ${mid} V ${edge.y2} H ${edge.x2}`}
                  fill="none"
                  stroke={edge.empty ? "var(--color-line-3)" : "var(--color-accent)"}
                  strokeOpacity={edge.empty ? 1 : 0.6}
                  strokeWidth="1"
                />
              );
            })}
          </svg>
          <ul aria-label="Build parts" aria-describedby="build-tree-keys" onKeyDown={(event) => handleTreeKeys(event, flow.nodes, reveal)}>
            {flow.nodes.map((node) => (
              <li key={node.id}>
                <BuilderNode
                  node={node}
                  item={node.itemId ? items.get(node.itemId) : undefined}
                  status={missingStatus(node, loading, unavailable)}
                  fallback={weaponFallback}
                  onOpen={() => onOpen(node)}
                  onRemove={() => onRemove(node)}
                  onIntent={() => onIntent(node)}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function TreeList({
  flow,
  items,
  loading,
  unavailable,
  weaponFallback,
  onOpen,
  onRemove,
  onIntent,
}: BuildCanvasProps) {
  return (
    <ul
      aria-label="Build parts"
      aria-describedby="build-tree-keys"
      onKeyDown={(event) => handleTreeKeys(event, flow.nodes)}
      className="flex flex-col border border-line bg-base p-2"
    >
      {flow.nodes.map((node) => (
        <li key={node.id} className="flex items-stretch">
          {node.ancestorGuides.map((hasSibling, index) => (
            <span key={index} className="relative w-3 shrink-0" aria-hidden>
              {hasSibling && <span className="absolute inset-y-0 left-1/2 w-px bg-accent/40" />}
            </span>
          ))}
          {node.path.length > 0 && (
            <span className="relative w-3 shrink-0" aria-hidden>
              <span className="absolute left-1/2 top-0 h-1/2 w-px bg-accent/40" />
              <span className="absolute left-1/2 right-0 top-1/2 h-px bg-accent/40" />
              {!node.isLastChild && <span className="absolute bottom-0 left-1/2 top-1/2 w-px bg-accent/40" />}
            </span>
          )}
          <div className="flex min-w-0 flex-1 py-0.5">
            <BuilderNode
              node={node}
              item={node.itemId ? items.get(node.itemId) : undefined}
              status={missingStatus(node, loading, unavailable)}
              fallback={weaponFallback}
              onOpen={() => onOpen(node)}
              onRemove={() => onRemove(node)}
              onIntent={() => onIntent(node)}
              compact
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
