import type { MapDetails } from "@/app/lib/types/raidPlanner";
import { mapConfigs } from "./maps-config";
import type { GamePoint, MapConfig } from "./types";

// Compass directions on a map. tarkov.dev gives each map coordinateToCardinalRotation, the turn
// from game coordinates to the compass: north = x·sin(r) + z·cos(r), east = x·cos(r) − z·sin(r).
// On Customs (180) game −z is north and −x is east, so Crossroads is east and ZB-1011 west, as the
// in-game compass has it. The map is drawn with config.coordinateRotation the same way, so the two
// differ only where the drawn map isn't north-up (Reserve).

export type Bearing = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";
export type Side = "north" | "north-east" | "east" | "south-east" | "south" | "south-west" | "west" | "north-west";
export type SpawnAxis = "north-south" | "east-west" | "northeast-southwest" | "northwest-southeast";

const BEARINGS: readonly Bearing[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const SIDES: readonly Side[] = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const BEARING_NAMES: Record<Bearing, string> = {
  N: "north",
  NE: "north-east",
  E: "east",
  SE: "south-east",
  S: "south",
  SW: "south-west",
  W: "west",
  NW: "north-west",
};

type Compassed = Pick<MapDetails, "key" | "coordinateToCardinalRotation">;

const configByKey = new Map(mapConfigs.map((config) => [config.key, config]));

function configOf(details: Compassed, config?: MapConfig) {
  return config ?? configByKey.get(details.key);
}

/** Degrees from game coordinates to the compass: tarkov.dev's value, else the drawn map's rotation. */
export function cardinalRotation(details: Compassed, config?: MapConfig): number {
  const rotation = details.coordinateToCardinalRotation;
  if (typeof rotation === "number" && Number.isFinite(rotation)) return rotation;
  return configOf(details, config)?.coordinateRotation ?? 180;
}

/** A point's position in metres east and north of the game origin. */
export function toCardinal(details: Compassed, point: GamePoint, config?: MapConfig): { east: number; north: number } {
  const radians = (cardinalRotation(details, config) * Math.PI) / 180;
  const sin = Math.sin(radians);
  const cos = Math.cos(radians);
  return { east: point.x * cos - point.z * sin, north: point.x * sin + point.z * cos };
}

/** The game x and z of a point given in metres east and north: the inverse of toCardinal. */
export function fromCardinal(details: Compassed, east: number, north: number, config?: MapConfig): GamePoint {
  const radians = (cardinalRotation(details, config) * Math.PI) / 180;
  const sin = Math.sin(radians);
  const cos = Math.cos(radians);
  return { x: east * cos + north * sin, z: north * cos - east * sin };
}

/** Degrees clockwise from north, 0 to 360, of the way from one point to another. */
export function bearingDegrees(details: Compassed, from: GamePoint, to: GamePoint, config?: MapConfig): number {
  const a = toCardinal(details, from, config);
  const b = toCardinal(details, to, config);
  const degrees = (Math.atan2(b.east - a.east, b.north - a.north) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

/** The 8-way compass bearing from one point to another, such as "NE". */
export function bearing(details: Compassed, from: GamePoint, to: GamePoint, config?: MapConfig): Bearing {
  return BEARINGS[Math.round(bearingDegrees(details, from, to, config) / 45) % 8];
}

export function bearingName(value: Bearing): string {
  return BEARING_NAMES[value];
}

/** The unit vector, in game x and z, that points towards a side of the map. */
export function sideVector(details: Compassed, side: Side, config?: MapConfig): GamePoint {
  const radians = (SIDES.indexOf(side) * 45 * Math.PI) / 180;
  return fromCardinal(details, Math.sin(radians), Math.cos(radians), config);
}

/** The middle of the drawn map, in game x and z. */
function mapCentre(details: Compassed, config?: MapConfig): GamePoint {
  const bounds = configOf(details, config)?.bounds;
  if (!bounds) return { x: 0, z: 0 };
  return { x: (bounds[0][0] + bounds[1][0]) / 2, z: (bounds[0][1] + bounds[1][1]) / 2 };
}

/**
 * Which part of the map a point is in, from the map's middle: "east side", "north-west", or
 * "centre" within a fifth of the way to the edge.
 */
export function sideOf(details: Compassed, point: GamePoint, config?: MapConfig): string {
  const resolved = configOf(details, config);
  const centre = toCardinal(details, mapCentre(details, resolved), resolved);
  const here = toCardinal(details, point, resolved);
  let halfEast = 500;
  let halfNorth = 500;
  if (resolved) {
    const corners = [
      toCardinal(details, { x: resolved.bounds[0][0], z: resolved.bounds[0][1] }, resolved),
      toCardinal(details, { x: resolved.bounds[1][0], z: resolved.bounds[1][1] }, resolved),
    ];
    halfEast = Math.max(1, Math.abs(corners[0].east - corners[1].east) / 2);
    halfNorth = Math.max(1, Math.abs(corners[0].north - corners[1].north) / 2);
  }
  const east = (here.east - centre.east) / halfEast;
  const north = (here.north - centre.north) / halfNorth;
  if (Math.abs(east) < 0.2 && Math.abs(north) < 0.2) return "centre";
  const eastWord = east > 0 ? "east" : "west";
  const northWord = north > 0 ? "north" : "south";
  if (Math.abs(east) >= 2 * Math.abs(north)) return `${eastWord} side`;
  if (Math.abs(north) >= 2 * Math.abs(east)) return `${northWord} side`;
  return `${northWord}-${eastWord}`;
}

/** Degrees clockwise from the top of the drawn map to true north: 0 when the map is drawn north-up. */
export function northOffsetDeg(details: Compassed, config?: MapConfig): number {
  const resolved = configOf(details, config);
  const drawn = resolved?.coordinateRotation ?? cardinalRotation(details, resolved);
  let offset = (cardinalRotation(details, resolved) - drawn) % 360;
  if (offset > 180) offset -= 360;
  if (offset <= -180) offset += 360;
  return Math.round(offset * 10) / 10;
}

export interface SpawnEnd {
  side: Side;
  /** A PMC spawn point at the heart of this end's spawns. */
  anchor: GamePoint;
  /** PMC spawn points counted at this end. */
  count: number;
}

export interface SpawnAxes {
  axis: SpawnAxis;
  /** The two ends PMCs spawn at, along the axis. */
  sides: [Side, Side];
  /** Degrees clockwise from north of the axis, 0 to 180. */
  angleDeg: number;
  /** How much longer the spread of spawns is along the axis than across it; 1 is round. */
  elongation: number;
  ends: [SpawnEnd, SpawnEnd];
}

const AXES: { axis: SpawnAxis; sides: [Side, Side]; degrees: number }[] = [
  { axis: "north-south", sides: ["north", "south"], degrees: 0 },
  { axis: "northeast-southwest", sides: ["north-east", "south-west"], degrees: 45 },
  { axis: "east-west", sides: ["east", "west"], degrees: 90 },
  { axis: "northwest-southeast", sides: ["north-west", "south-east"], degrees: 135 },
];

/** The share of the spread along the axis, from each end, whose spawns make up that end. */
const END_SHARE = 0.25;

/**
 * The line PMCs spawn along (east–west on Customs), from the principal axis of the PMC spawn
 * points, and a spawn point at each end. Null without two PMC spawns.
 */
export function spawnAxes(details: Pick<MapDetails, "key" | "coordinateToCardinalRotation" | "spawns">, config?: MapConfig): SpawnAxes | null {
  const spawns = details.spawns.filter((spawn) => spawn.kind === "pmc").map((spawn) => spawn.position);
  if (spawns.length < 2) return null;
  const points = spawns.map((point) => toCardinal(details, point, config));
  const meanEast = points.reduce((total, point) => total + point.east, 0) / points.length;
  const meanNorth = points.reduce((total, point) => total + point.north, 0) / points.length;
  let ee = 0;
  let nn = 0;
  let en = 0;
  for (const point of points) {
    const e = point.east - meanEast;
    const n = point.north - meanNorth;
    ee += e * e;
    nn += n * n;
    en += e * n;
  }
  // Principal axis of the 2×2 covariance, as an angle from east, then as degrees from north.
  const theta = 0.5 * Math.atan2(2 * en, ee - nn);
  const trace = ee + nn;
  const root = Math.sqrt(((ee - nn) / 2) ** 2 + en * en);
  const major = trace / 2 + root;
  const minor = Math.max(1e-9, trace / 2 - root);
  let angleDeg = 90 - (theta * 180) / Math.PI;
  angleDeg = ((angleDeg % 180) + 180) % 180;
  const nearest = AXES.slice().sort((a, b) => axisGap(a.degrees, angleDeg) - axisGap(b.degrees, angleDeg))[0];
  const ends = nearest.sides.map((side) => spawnEnd(details, spawns, side, config)) as [SpawnEnd, SpawnEnd];
  return {
    axis: nearest.axis,
    sides: nearest.sides,
    angleDeg: Math.round(angleDeg),
    elongation: Math.round(Math.sqrt(major / minor) * 10) / 10,
    ends,
  };
}

function axisGap(a: number, b: number) {
  const gap = Math.abs(a - b) % 180;
  return Math.min(gap, 180 - gap);
}

function spawnEnd(details: Compassed, spawns: GamePoint[], side: Side, config?: MapConfig): SpawnEnd {
  const direction = sideVector(details, side, config);
  const along = spawns.map((point) => point.x * direction.x + point.z * direction.z);
  const max = Math.max(...along);
  const min = Math.min(...along);
  const cut = max - (max - min) * END_SHARE;
  const group = spawns.filter((_, index) => along[index] >= cut);
  const centre = {
    x: group.reduce((total, point) => total + point.x, 0) / group.length,
    z: group.reduce((total, point) => total + point.z, 0) / group.length,
  };
  // A real spawn point, the one nearest the end's centre (ties go to the first in the data).
  let anchor = group[0];
  let best = Infinity;
  for (const point of group) {
    const distance = Math.hypot(point.x - centre.x, point.z - centre.z);
    if (distance < best - 1e-9) {
      best = distance;
      anchor = point;
    }
  }
  return { side, anchor: { x: anchor.x, z: anchor.z }, count: group.length };
}

/** How well a requested side lines up with a spawn end: 1 for the same direction, 0 across, −1 opposite. */
export function sideAlignment(details: Compassed, requested: Side, side: Side, config?: MapConfig): number {
  const a = sideVector(details, requested, config);
  const b = sideVector(details, side, config);
  return a.x * b.x + a.z * b.z;
}
