import type { MapConfig } from "@/app/lib/maps/types";

/*
 * Where a game point lands on a map's tiles, without Leaflet. The interactive map draws through a
 * CRS.Simple whose projection rotates the point by `coordinateRotation` and whose transformation is
 * (scaleX, marginX, -scaleY, marginY) (src/app/lib/maps/coords.ts). At zoom 0 that puts the whole
 * tile pyramid in one 256-unit square, so "world" units here are zoom-0 pixels: tile (x, y) at zoom z
 * spans [x, x + 1] × [y, y + 1] times 256 / 2^z.
 */

export type ProjectionConfig = Pick<MapConfig, "transform" | "coordinateRotation">;

export interface WorldPoint {
  x: number;
  y: number;
}

export interface WorldRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const TILE_WORLD = 256;

/** A game point (x, z) in zoom-0 pixels, exactly as the Leaflet CRS places it. */
export function projectToWorld(point: { x: number; z: number }, config: ProjectionConfig): WorldPoint {
  const angle = (config.coordinateRotation * Math.PI) / 180;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const [scaleX, marginX, scaleY, marginY] = config.transform;
  const px = point.x * cos - point.z * sin;
  const py = point.x * sin + point.z * cos;
  return { x: scaleX * px + marginX, y: -scaleY * py + marginY };
}

/** The box a map's game bounds cover, in zoom-0 pixels. */
export function worldBounds(config: ProjectionConfig & Pick<MapConfig, "bounds">): WorldRect {
  const [[x1, z1], [x2, z2]] = config.bounds;
  const corners = [
    projectToWorld({ x: x1, z: z1 }, config),
    projectToWorld({ x: x1, z: z2 }, config),
    projectToWorld({ x: x2, z: z1 }, config),
    projectToWorld({ x: x2, z: z2 }, config),
  ];
  const minX = Math.min(...corners.map((corner) => corner.x));
  const maxX = Math.max(...corners.map((corner) => corner.x));
  const minY = Math.min(...corners.map((corner) => corner.y));
  const maxY = Math.max(...corners.map((corner) => corner.y));
  return { x: minX, y: minY, width: Math.max(maxX - minX, 1e-6), height: Math.max(maxY - minY, 1e-6) };
}

export interface StaticTile {
  key: string;
  src: string;
  /** Placement inside the view, as fractions of its width and height. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StaticTileLayer {
  zoom: number;
  view: WorldRect;
  tiles: StaticTile[];
}

/** Most tiles a chat card fetches: 16 small PNGs is a 4×4 grid, the whole of Customs at zoom 2. */
export const MAX_CARD_TILES = 16;
/** Past this many on-screen pixels across, a sharper zoom isn't worth more tiles. */
const ENOUGH_PIXELS = 640;

function tileRange(view: WorldRect, zoom: number, grid: [number, number] | undefined) {
  const size = TILE_WORLD / 2 ** zoom;
  let x0 = Math.floor(view.x / size);
  let x1 = Math.ceil((view.x + view.width) / size) - 1;
  let y0 = Math.floor(view.y / size);
  let y1 = Math.ceil((view.y + view.height) / size) - 1;
  if (grid) {
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(grid[0] - 1, x1);
    y1 = Math.min(grid[1] - 1, y1);
  }
  return { size, x0, x1, y0, y1, count: Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1) };
}

/**
 * The few tiles that show a tile map's ground floor inside its bounds, at the sharpest zoom that
 * stays within MAX_CARD_TILES. Null for a map without tiles.
 */
export function staticTileLayer(config: MapConfig): StaticTileLayer | null {
  if (!config.tilePath) return null;
  let view = worldBounds(config);
  const grid = config.tileGrid;
  const gridZooms = grid ? Object.keys(grid).map(Number).filter(Number.isFinite).sort((a, b) => a - b) : [];
  // Clip the view to the pyramid the tiles actually cover, so no empty margin shows.
  if (gridZooms.length > 0) {
    const zoom = gridZooms[0];
    const size = TILE_WORLD / 2 ** zoom;
    const [cols, rows] = grid![String(zoom)];
    const right = Math.min(view.x + view.width, cols * size);
    const bottom = Math.min(view.y + view.height, rows * size);
    const left = Math.max(view.x, 0);
    const top = Math.max(view.y, 0);
    if (right > left && bottom > top) view = { x: left, y: top, width: right - left, height: bottom - top };
  }
  const zooms = gridZooms.length > 0 ? gridZooms : Array.from({ length: Math.max(1, config.maxZoom - config.minZoom + 1) }, (_, i) => config.minZoom + i);
  let zoom = zooms[0];
  for (const candidate of zooms.slice(1)) {
    if (view.width * 2 ** zoom >= ENOUGH_PIXELS) break;
    if (tileRange(view, candidate, grid?.[String(candidate)]).count > MAX_CARD_TILES) break;
    zoom = candidate;
  }
  const range = tileRange(view, zoom, grid?.[String(zoom)]);
  const tiles: StaticTile[] = [];
  for (let ty = range.y0; ty <= range.y1; ty += 1) {
    for (let tx = range.x0; tx <= range.x1; tx += 1) {
      if (tiles.length >= MAX_CARD_TILES) break;
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        src: config.tilePath.replace("{z}", String(zoom)).replace("{x}", String(tx)).replace("{y}", String(ty)),
        left: (tx * range.size - view.x) / view.width,
        top: (ty * range.size - view.y) / view.height,
        width: range.size / view.width,
        height: range.size / view.height,
      });
    }
  }
  return { zoom, view, tiles };
}
