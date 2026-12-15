"use client";

import { useMemo, useState } from "react";
import type { KnightVisualMap, KnightVisualMapPin } from "@/app/lib/knight/api-types";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import type { MapConfig } from "@/app/lib/maps/types";
import { cn } from "@/lib/utils";
import { projectToWorld, staticTileLayer, worldBounds, type ProjectionConfig, type WorldRect } from "./map-projection";
import { OutLink, Pill, VisualCard, eyebrowClass, headerLinkClass, num } from "./shared";

/*
 * A map in a chat card, without Leaflet. Tile maps show a handful of real ground-floor tiles; SVG
 * maps (Streets, Interchange, Lighthouse, Shoreline, Terminal…) would mean fetching a multi-megabyte
 * SVG per card, so they get a dark tactical grid in the map's own bounds instead. Either way the
 * route and pins go through the same projection the interactive map uses, so they land where they
 * would there.
 */

const PIN_STYLE: Record<KnightVisualMapPin["kind"], { fill: string; stroke: string; label: string; plural: string; legend: string }> = {
  extract: { fill: "#34d399", stroke: "#064e3b", label: "Extract", plural: "Extracts", legend: "bg-emerald-400" },
  boss: { fill: "#ef4444", stroke: "#fbbf24", label: "Boss", plural: "Bosses", legend: "bg-red-500" },
  transit: { fill: "#38bdf8", stroke: "#0c4a6e", label: "Transit", plural: "Transits", legend: "bg-sky-400" },
  waypoint: { fill: "var(--color-accent-hi)", stroke: "var(--color-well)", label: "Waypoint", plural: "Waypoints", legend: "bg-accent-hi" },
};

/** Tallest the map may draw, in CSS pixels: a tall map narrows rather than filling the chat. */
const MAX_MAP_HEIGHT = 300;

function findConfig(key: string, name: string): MapConfig | undefined {
  const wanted = key.trim().toLowerCase();
  const label = name.trim().toLowerCase();
  return mapConfigs.find((config) => config.key === wanted) ?? mapConfigs.find((config) => config.name.toLowerCase() === label);
}

const IDENTITY: ProjectionConfig = { transform: [1, 0, 1, 0], coordinateRotation: 0 };

function pad(rect: WorldRect, share: number): WorldRect {
  const dx = rect.width * share;
  const dy = rect.height * share;
  return { x: rect.x - dx, y: rect.y - dy, width: rect.width + dx * 2, height: rect.height + dy * 2 };
}

function fitPoints(points: { x: number; y: number }[]): WorldRect {
  if (points.length === 0) return { x: -50, y: -50, width: 100, height: 100 };
  const minX = Math.min(...points.map((p) => p.x));
  const maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const maxY = Math.max(...points.map((p) => p.y));
  const size = Math.max(maxX - minX, maxY - minY, 50);
  return pad({ x: (minX + maxX - size) / 2, y: (minY + maxY - size) / 2, width: size, height: size }, 0.08);
}

function bossChance(chance: number) {
  return Math.round(chance <= 1 ? chance * 100 : chance);
}

function PinMark({ kind, x, y, r, active }: { kind: KnightVisualMapPin["kind"]; x: number; y: number; r: number; active: boolean }) {
  const style = PIN_STYLE[kind] ?? PIN_STYLE.waypoint;
  const size = active ? r * 1.35 : r;
  const common = { fill: style.fill, stroke: style.stroke, strokeWidth: active ? 2.5 : 1.5, vectorEffect: "non-scaling-stroke" as const };
  if (kind === "boss") {
    return <rect x={x - size} y={y - size} width={size * 2} height={size * 2} transform={`rotate(45 ${x} ${y})`} {...common} />;
  }
  if (kind === "transit") return <rect x={x - size} y={y - size} width={size * 2} height={size * 2} {...common} />;
  return <circle cx={x} cy={y} r={kind === "waypoint" ? size * 0.8 : size} {...common} />;
}

export function MapMiniCard({ visual }: { visual: KnightVisualMap }) {
  const briefing = visual.planKind === "raid" || Boolean(visual.quests?.length);
  const primaryHref = visual.shareUrl ?? visual.url;
  const hasFooter = Boolean(visual.bosses?.length || visual.quests?.length || visual.extractCount || visual.routeDistance || (visual.shareUrl && visual.url));

  return (
    <VisualCard
      kind="map"
      eyebrow={`${briefing ? "Raid Briefing" : visual.planKind === "sketch" ? "Map sketch" : "Map"} · ${visual.mapName}`}
      title={visual.title || visual.mapName}
      actions={
        primaryHref ? (
          <OutLink href={primaryHref} className={headerLinkClass} arrow={false}>
            {briefing ? "Open Raid Briefing →" : visual.shareUrl ? "Open Plan →" : "Open Map →"}
          </OutLink>
        ) : undefined
      }
      bodyClassName="gap-2 px-0 pt-0 pb-2"
      footer={
        hasFooter && (
          <>
            {visual.bosses?.map((boss) => (
              <Pill key={boss.name} tone="bad" title={`${boss.name} spawns ${bossChance(boss.spawnChance)}% of raids`}>
                {boss.name} {bossChance(boss.spawnChance)}%
              </Pill>
            ))}
            {visual.quests?.map((quest) => (
              <Pill key={quest.id} tone="gold" title={quest.trader ? `${quest.trader} quest` : undefined} className="normal-case tracking-normal">
                {quest.name}
              </Pill>
            ))}
            <span className="ml-auto flex items-center gap-3 tabular-nums text-ink-muted">
              {typeof visual.extractCount === "number" && visual.extractCount > 0 && (
                <span>
                  <strong className="font-semibold text-ink-strong">{visual.extractCount}</strong> extracts
                </span>
              )}
              {typeof visual.routeDistance === "number" && visual.routeDistance > 0 && (
                <span>
                  Route <strong className="font-semibold text-ink-strong">{num(visual.routeDistance)} m</strong>
                </span>
              )}
              {visual.shareUrl && visual.url && (
                <OutLink
                  href={visual.url}
                  className="text-ink-soft underline-offset-2 hover:text-ink-title hover:underline max-sm:inline-flex max-sm:min-h-8 max-sm:items-center max-sm:py-1.5"
                  arrow={false}
                >
                  Map →
                </OutLink>
              )}
            </span>
          </>
        )
      }
    >
      {(!briefing || !!visual.route?.length || !!visual.pins?.length) && <MapPreview visual={visual} />}
    </VisualCard>
  );
}

function MapPreview({ visual }: { visual: KnightVisualMap }) {
  const [active, setActive] = useState<number | null>(null);
  const config = useMemo(() => findConfig(visual.mapKey, visual.mapName), [visual.mapKey, visual.mapName]);
  const tiles = useMemo(() => (config ? staticTileLayer(config) : null), [config]);
  const projection = config ?? IDENTITY;

  const route = (visual.route ?? []).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z)).map((point) => projectToWorld(point, projection));
  const pins = (visual.pins ?? [])
    .filter((pin) => Number.isFinite(pin.x) && Number.isFinite(pin.z))
    .map((pin) => ({ pin, at: projectToWorld(pin, projection) }));

  const view: WorldRect = tiles ? tiles.view : config ? pad(worldBounds(config), 0.03) : fitPoints([...route, ...pins.map((entry) => entry.at)]);
  const unit = Math.max(view.width, view.height) / 100;
  const pinRadius = unit * 1.15;
  const ratio = view.width / view.height;
  const gridStep = Math.max(view.width, view.height) / 14;
  const gridLines = {
    x: Array.from({ length: Math.ceil(view.width / gridStep) + 1 }, (_, i) => view.x + i * gridStep),
    y: Array.from({ length: Math.ceil(view.height / gridStep) + 1 }, (_, i) => view.y + i * gridStep),
  };
  const bounds = config && !tiles ? worldBounds(config) : null;

  const activePin = active !== null ? pins[active]?.pin : undefined;
  const kinds = [...new Set(pins.map((entry) => entry.pin.kind))];
  return (
    <>
      <div
        className="relative mx-auto w-full overflow-hidden border-b border-line/60 bg-well"
        style={{ aspectRatio: `${view.width} / ${view.height}`, maxWidth: `${Math.round(MAX_MAP_HEIGHT * ratio)}px` }}
        data-map-mode={tiles ? "tiles" : "svg"}
      >
        {tiles?.tiles.map((tile) => (
          <img
            key={tile.key}
            src={tile.src}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="absolute max-w-none select-none"
            style={{
              left: `${tile.left * 100}%`,
              top: `${tile.top * 100}%`,
              // A hair over, so seams between tiles never show the background.
              width: `calc(${tile.width * 100}% + 0.5px)`,
              height: `calc(${tile.height * 100}% + 0.5px)`,
            }}
          />
        ))}
        <svg
          viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
          preserveAspectRatio="xMidYMid meet"
          className="absolute inset-0 size-full"
          role="img"
          aria-label={`${visual.mapName}: ${route.length > 1 ? "route and " : ""}${pins.length} marker${pins.length === 1 ? "" : "s"}`}
        >
          {!tiles && (
            <g aria-hidden>
              {gridLines.x.map((x) => (
                <line key={`gx${x}`} x1={x} x2={x} y1={view.y} y2={view.y + view.height} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ))}
              {gridLines.y.map((y) => (
                <line key={`gy${y}`} x1={view.x} x2={view.x + view.width} y1={y} y2={y} stroke="var(--color-line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ))}
              {bounds && (
                <rect
                  x={bounds.x}
                  y={bounds.y}
                  width={bounds.width}
                  height={bounds.height}
                  fill="var(--color-panel)"
                  fillOpacity={0.35}
                  stroke="var(--color-line-3)"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          )}
          {tiles && <rect x={view.x} y={view.y} width={view.width} height={view.height} fill="#000" fillOpacity={0.18} aria-hidden />}
          {route.length > 1 && (
            <g aria-hidden data-route>
              <polyline
                points={route.map((point) => `${point.x},${point.y}`).join(" ")}
                fill="none"
                stroke="#000"
                strokeOpacity={0.55}
                strokeWidth={4.5}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <polyline
                points={route.map((point) => `${point.x},${point.y}`).join(" ")}
                fill="none"
                stroke="var(--color-accent-hi)"
                strokeWidth={2}
                strokeDasharray="6 4"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              <circle cx={route[0].x} cy={route[0].y} r={pinRadius * 0.85} fill="var(--color-accent-hi)" stroke="var(--color-well)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              <rect
                x={route[route.length - 1].x - pinRadius * 0.85}
                y={route[route.length - 1].y - pinRadius * 0.85}
                width={pinRadius * 1.7}
                height={pinRadius * 1.7}
                fill="#34d399"
                stroke="var(--color-well)"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )}
          {pins.map(({ pin, at }, index) => (
            <g
              key={`${pin.kind}-${pin.label}-${index}`}
              data-pin={pin.kind}
              tabIndex={0}
              role="button"
              aria-label={`${PIN_STYLE[pin.kind]?.label ?? "Marker"}: ${pin.label}${pin.detail ? `, ${pin.detail}` : ""}`}
              onPointerEnter={() => setActive(index)}
              onPointerLeave={() => setActive((current) => (current === index ? null : current))}
              onFocus={() => setActive(index)}
              onBlur={() => setActive((current) => (current === index ? null : current))}
              onClick={() => setActive((current) => (current === index ? null : index))}
              className="cursor-pointer outline-none"
            >
              <circle cx={at.x} cy={at.y} r={pinRadius * 2.4} fill="transparent" />
              <PinMark kind={pin.kind} x={at.x} y={at.y} r={pinRadius} active={active === index} />
              <title>{`${pin.label}${pin.detail ? ` · ${pin.detail}` : ""}`}</title>
            </g>
          ))}
        </svg>
      </div>
      <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 px-2.5 sm:px-3">
        {activePin ? (
          <span className="flex min-w-0 items-center gap-1.5" role="status">
            <span className={cn("size-2 shrink-0", PIN_STYLE[activePin.kind]?.legend)} aria-hidden />
            <span className={eyebrowClass}>{PIN_STYLE[activePin.kind]?.label}</span>
            <strong className="truncate font-semibold text-ink-title">{activePin.label}</strong>
            {activePin.detail && <span className="truncate text-ink-muted">· {activePin.detail}</span>}
          </span>
        ) : (
          <>
            {route.length > 1 && (
              <span className="flex items-center gap-1.5 text-ink-muted">
                <span className="h-0 w-4 border-t-2 border-dashed border-accent-hi" aria-hidden />
                Route
              </span>
            )}
            {kinds.map((kind) => (
              <span key={kind} className="flex items-center gap-1.5 text-ink-muted">
                <span className={cn("size-2", PIN_STYLE[kind]?.legend, kind === "boss" && "rotate-45")} aria-hidden />
                {PIN_STYLE[kind]?.plural ?? kind}
              </span>
            ))}
            {pins.length > 0 && (
              <>
                <span className="ml-auto text-3xs text-ink-faint sm:hidden">Tap a marker for details</span>
                <span className="ml-auto hidden text-3xs text-ink-faint sm:inline">Hover a marker for its name</span>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
