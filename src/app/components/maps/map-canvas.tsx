"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { MapConfig } from "@/app/lib/maps/types";
import type { MapDetails } from "@/app/lib/types/raidPlanner";
import { getMapBounds, getMapCRS, getScaledBounds } from "@/app/lib/maps/coords";
import {
  applyFloorDimming,
  buildLayer,
  getActiveExtents,
  type LayerEntry,
} from "@/app/lib/maps/layers";
import { applySvgFloor, fillMapSvg } from "@/app/lib/maps/map-svg";
import { createMapTileLayer } from "@/app/lib/maps/tiles";
import { cn } from "@/lib/utils";

const SVG_NS = "http://www.w3.org/2000/svg";
const BASE_SVG_CLASS = "rp-base-svg";
const OFF_LEVEL_CLASS = "rp-off-level";

interface MapCanvasProps {
  config: MapConfig;
  activeFloor: string | null;
  details: MapDetails | null;
  enabledLayers: string[];
  className?: string;
  /** Where the zoom buttons go: the bottom right unless the page has other things there. */
  zoomPosition?: L.ControlPosition;
  children?: (map: L.Map) => ReactNode;
}

interface BaseMap {
  map: L.Map;
  tiles?: L.TileLayer;
  svg?: SVGSVGElement;
  /** What it was made for: a change of either makes a new map and removes this one. */
  config: MapConfig;
  zoomPosition: L.ControlPosition;
}

interface LayerCache {
  map: L.Map;
  details: MapDetails | null;
  entries: Map<string, LayerEntry>;
}

export function MapCanvas({
  config,
  activeFloor,
  details,
  enabledLayers,
  className,
  zoomPosition = "bottomright",
  children,
}: MapCanvasProps) {
  const [made, setMade] = useState<BaseMap | null>(null);
  // The map is made in the container's ref, and a new config (or zoom position) removes it there
  // before the new one reaches this state: in that commit the state still holds the removed map,
  // which has no panes left, so anything added to it throws. Until the new map arrives there is none.
  const base = made && made.config === config && made.zoomPosition === zoomPosition ? made : null;
  const [baseReady, setBaseReady] = useState(false);
  const [baseError, setBaseError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const layerCache = useRef<LayerCache | null>(null);

  const containerRef = useCallback(
    (container: HTMLDivElement | null) => {
      if (!container) return;
      const bounds = getMapBounds(config.bounds);
      const maxZoom = Math.max(7, config.maxZoom);
      const map = L.map(container, {
        crs: getMapCRS(config),
        attributionControl: false,
        zoomControl: false,
        zoomSnap: 0.1,
        wheelPxPerZoomLevel: 120,
        minZoom: config.minZoom,
        maxZoom,
        maxBounds: getScaledBounds(config.bounds, 1.5),
        maxBoundsViscosity: 0.8,
      });
      L.control.zoom({ position: zoomPosition }).addTo(map);
      map.fitBounds(bounds, { paddingTopLeft: [16, 56], paddingBottomRight: [16, 16] });

      let cancelled = false;
      const next: BaseMap = { map, config, zoomPosition };
      if (config.strategy === "tile" && config.tilePath) {
        next.tiles = createMapTileLayer(config, config.tilePath, { keepBuffer: 4 }).addTo(map);
        watchTiles(next.tiles, () => setBaseReady(true), () => setBaseError("The map tiles could not be loaded."));
      } else if (config.svgPath) {
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("data-rp-map", "");
        next.svg = svg;
        L.svgOverlay(svg, config.svgBounds ? getMapBounds(config.svgBounds) : bounds, {
          className: BASE_SVG_CLASS,
        }).addTo(map);
        fillMapSvg(svg, config.svgPath).then(
          () => {
            if (!cancelled) setBaseReady(true);
          },
          (reason: unknown) => {
            if (!cancelled) setBaseError(errorMessage(reason));
          }
        );
      }

      // The stage can change size without the window doing so (a side panel opening beside it).
      const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => map.invalidateSize({ pan: false }));
      resize?.observe(container);

      setMade(next);
      return () => {
        cancelled = true;
        resize?.disconnect();
        layerCache.current = null;
        map.remove();
        setMade(null);
        setBaseReady(false);
        setBaseError("");
      };
    },
    [config, zoomPosition]
  );

  useEffect(() => {
    if (!base) return;
    if (base.svg) {
      if (baseReady) applySvgFloor(base.svg, config, activeFloor);
      return;
    }
    const floor = config.floors.find((candidate) => candidate.id === activeFloor);
    const baseContainer = base.tiles?.getContainer();
    if (!floor?.tilePath) return;
    const overlay = createMapTileLayer(config, floor.tilePath).addTo(base.map);
    watchTiles(overlay, () => undefined, () => setBaseError("The floor tiles could not be loaded."));
    baseContainer?.classList.add(OFF_LEVEL_CLASS);
    return () => {
      overlay.remove();
      baseContainer?.classList.remove(OFF_LEVEL_CLASS);
    };
  }, [base, baseReady, config, activeFloor, retryCount]);

  useEffect(() => {
    if (!base) return;
    const { map } = base;
    let cache = layerCache.current;
    if (!cache || cache.map !== map) {
      cache = { map, details, entries: new Map() };
      layerCache.current = cache;
    } else if (cache.details !== details) {
      cache.entries.forEach((entry) => entry.group.remove());
      cache.entries.clear();
      cache.details = details;
    }
    const enabled = new Set(enabledLayers);
    cache.entries.forEach((entry, id) => {
      if (!enabled.has(id)) entry.group.remove();
    });
    const extents = getActiveExtents(config, activeFloor);
    for (const id of enabled) {
      let entry = cache.entries.get(id);
      if (!entry) {
        const built = buildLayer(id, { config, details });
        if (!built) continue;
        cache.entries.set(id, built);
        entry = built;
      }
      if (!map.hasLayer(entry.group)) entry.group.addTo(map);
      applyFloorDimming(entry, extents);
    }
  }, [base, config, details, enabledLayers, activeFloor]);

  function retry() {
    if (!base) return;
    setBaseError("");
    setRetryCount((count) => count + 1);
    if (base.tiles) {
      base.tiles.redraw();
    } else if (base.svg && config.svgPath) {
      fillMapSvg(base.svg, config.svgPath).then(
        () => setBaseReady(true),
        (reason: unknown) => setBaseError(errorMessage(reason))
      );
    }
  }

  return (
    <div className={cn("relative h-full w-full bg-well", className)}>
      <div
        ref={containerRef}
        className="rp-map h-full w-full"
        role="region"
        aria-label={`${config.name} interactive map`}
        aria-busy={!baseReady}
      />
      {!baseReady && !baseError && (
        <div className="pointer-events-none absolute inset-0 z-500 flex items-center justify-center">
          <span className="animate-pulse text-3xs font-bold uppercase tracking-widest text-ink-dim">
            Loading {config.name}
          </span>
        </div>
      )}
      {baseError && (
        <div
          role="alert"
          className="absolute bottom-20 left-1/2 z-1001 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-3 border border-red-900/60 bg-base/95 py-1 pl-3 pr-1 text-xs text-red-200 sm:bottom-3"
        >
          <span className="min-w-0">{baseError}</span>
          <button
            type="button"
            className="h-9 shrink-0 px-3 text-3xs font-bold uppercase tracking-widest text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            onClick={retry}
          >
            Retry
          </button>
        </div>
      )}
      {base && children?.(base.map)}
    </div>
  );
}

function watchTiles(layer: L.TileLayer, onReady: () => void, onFail: () => void) {
  let loaded = 0;
  layer.on("tileload", () => {
    loaded += 1;
  });
  layer.on("load", () => {
    onReady();
    if (loaded === 0) onFail();
  });
}

function errorMessage(reason: unknown) {
  return reason instanceof Error ? reason.message : "The map image could not be loaded.";
}
