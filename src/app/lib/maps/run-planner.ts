import type { MapDetails, MapExtract } from "@/app/lib/types/raidPlanner";
import { InputError } from "@/app/lib/input-error";
import { findLandmark, landmarkNames, landmarkPlaces } from "@/app/lib/glossary/glossary";
import { nameWords } from "@/app/lib/search/name-match";
import {
  bearing,
  northOffsetDeg,
  sideAlignment,
  sideOf,
  sideVector,
  spawnAxes,
  type Bearing,
  type Side,
  type SpawnAxes,
} from "./compass";
import { describeAvailability, extractAvailability, type ExtractAvailability } from "./extract-rules";
import { floorAt } from "./floors";
import { clusterNote, lootClusters, resolveLootTypes, type Landmark, type LootCluster } from "./loot-classes";
import { mapConfigs } from "./maps-config";
import { lockAreas, matchPlace, placesOf, type Place } from "./resolve";
import type { GamePoint, MapConfig } from "./types";

// Plans a run across a map: from a spawn side (or a place) to the best extract that is always open
// on the far side, picking up loot clusters, quest objectives and places on the way. Everything is
// deterministic: the same map data and options always give the same route.
//
// Stops are chosen by prize-collecting cheapest insertion (value / (added metres + 20)), then the
// order is improved by 2-opt and Or-opt. Leg costs add a gentle penalty for walking back against
// the start→extract direction, and a steep one for passing through an avoided place, so routes
// sweep across the map instead of zig-zagging.

export type StartSide = "north" | "south" | "east" | "west";

export interface RunStart {
  side?: StartSide;
  place?: string;
  x?: number;
  z?: number;
}

export type RunEnd = "best_guaranteed" | { place: string };

export interface RunPoint {
  x: number;
  z: number;
  level?: string;
}

export interface RunQuestTarget {
  name: string;
  points: RunPoint[];
  /** True when any one of the points will do (a quest item's possible spots); otherwise each is visited. */
  anyOf?: boolean;
}

export interface RunOptions {
  start?: RunStart;
  end?: RunEnd;
  targets?: { loot?: string[]; quests?: RunQuestTarget[]; places?: string[] };
  avoid?: string[];
  maxDistanceMeters?: number;
  maxStops?: number;
  bothSides?: boolean;
  /** Metres within which loot containers join a cluster. */
  clusterRadiusMeters?: number;
}

export type WaypointKind = "start" | "loot" | "quest" | "place" | "extract";

export type RunWaypoint = {
  x: number;
  z: number;
  label: string;
  level: string;
  kind: WaypointKind;
  clusterId?: string;
  note?: string;
};

export type RunLeg = {
  from: string;
  to: string;
  distanceMeters: number;
  bearing: Bearing;
};

export type RunNote = {
  at: { x: number; z: number };
  title: string;
  body: string;
};

export type RunExtract = {
  name: string;
  x: number;
  z: number;
  faction: string;
  availability: ExtractAvailability["availability"];
  requires?: ExtractAvailability["requires"];
  note?: string;
  source: ExtractAvailability["source"];
  side: string;
};

export type RunPlan = {
  /** "east → west". */
  direction: string;
  fromSide: Side | null;
  toSide: Side | null;
  start: { label: string; x: number; z: number; side: string };
  extract: RunExtract;
  waypoints: RunWaypoint[];
  legs: RunLeg[];
  /** Length of the route between waypoints. */
  distanceMeters: number;
  /** The route plus walking between the containers of each cluster. */
  estimatedWalkMeters: number;
  maxDistanceMeters: number;
  notes: RunNote[];
  /** Map layers worth turning on: PMC and shared extracts and the loot types asked for. */
  layers: string[];
  coverage: { hitCount: number; totalCount: number; clustersVisited: number; clustersTotal: number; summary: string };
  skipped: { name: string; count: number; reason: string }[];
  avoided: { name: string; zones: string[]; excluded: string[] }[];
  warnings: string[];
};

export type RunResult = {
  map: string;
  spawnAxis: SpawnAxes["axis"] | null;
  spawnSides: string[];
  sideNote?: string;
  lootTypes: string[];
  unknownLoot: string[];
  primary: RunPlan;
  reverse?: RunPlan;
};

const AVOID_RADIUS_METERS = 75;
const AVOID_LEG_PENALTY = 400;
const AVOID_LEG_BASE = 150;
/** Metres of cost per metre walked back against the start→extract direction. */
const BACKTRACK_WEIGHT = 0.6;
const DEFAULT_MAX_STOPS = 14;
const INSERTION_SLACK = 20;
const MANDATORY_VALUE = 1_000;
const MAX_IMPROVEMENT_ROUNDS = 60;
/** Extracts tried for the end, best first; the plan that collects most wins. */
const END_CANDIDATES = 3;
/** Clusters listed as skipped. */
const MAX_SKIPPED = 8;

interface Stop {
  id: string;
  kind: WaypointKind;
  label: string;
  position: GamePoint;
  level: string;
  value: number;
  spread: number;
  mandatory: boolean;
  cluster?: LootCluster;
  /** Stops in one group are alternatives: at most one is visited. */
  group?: string;
  note?: string;
}

interface AvoidZone {
  name: string;
  places: { name: string; position: GamePoint }[];
}

interface Context {
  details: MapDetails;
  config: MapConfig;
  axes: SpawnAxes | null;
  places: Place[];
  landmarks: Landmark[];
  clusters: LootCluster[];
  lootTypes: string[];
  unknownLoot: string[];
  avoidZones: AvoidZone[];
  avoidWarnings: string[];
  questStops: Stop[];
  placeStops: Stop[];
  maxDistance: number;
  maxStops: number;
  noun: string;
}

function distance(a: GamePoint, b: GamePoint) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function segmentDistance(point: GamePoint, a: GamePoint, b: GamePoint) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = dx * dx + dz * dz;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length));
  return Math.hypot(point.x - (a.x + t * dx), point.z - (a.z + t * dz));
}

function configFor(details: MapDetails): MapConfig {
  const config = mapConfigs.find((candidate) => candidate.key === details.key);
  if (!config) throw new InputError(`This app has no map "${details.key}".`);
  return config;
}

/** Named places to call clusters and spots after: landmarks, the map's labels, then extracts. */
function namingLandmarks(details: MapDetails, config: MapConfig): Landmark[] {
  const seen = new Set<string>();
  const out: Landmark[] = [];
  const add = (name: string, position: GamePoint) => {
    const key = nameWords(name).join(" ");
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ name, position: { x: position.x, z: position.z } });
  };
  for (const place of landmarkPlaces(config.key)) add(place.name, place.position);
  for (const label of config.labels ?? []) add(label.text, { x: label.position[0], z: label.position[1] });
  for (const extract of details.extracts) if (extract.faction !== "scav") add(extract.name, extract.position);
  return out;
}

function nearestLandmark(landmarks: readonly Landmark[], point: GamePoint, limit = 200) {
  let best: Landmark | null = null;
  let gap = limit;
  for (const landmark of landmarks) {
    const d = distance(landmark.position, point);
    if (d < gap - 1e-9) {
      gap = d;
      best = landmark;
    }
  }
  return best ? { landmark: best, distance: gap } : null;
}

function resolvePlace(context: Pick<Context, "details" | "config" | "places">, reference: string, where: string): Place {
  const landmark = findLandmark(context.config.key, reference);
  if (landmark) return landmark;
  const result = matchPlace(context.places, reference, { typos: true });
  if ("error" in result) throw new InputError(`${where}: ${result.error}`, undefined, result.rejection);
  return result.place;
}

function avoidZonesFor(details: MapDetails, config: MapConfig, places: Place[], references: readonly string[], warnings: string[]): AvoidZone[] {
  // Big named things only: a lock or switch named "dorm" is inside the Dorms anyway.
  const candidates = [
    ...landmarkNames(config.key).map((place) => ({ name: place.name, position: (place.aliasOf ?? place).position })),
    ...(config.labels ?? []).map((label) => ({ name: label.text, position: { x: label.position[0], z: label.position[1] } })),
    ...lockAreas(details).map((area) => ({ name: area.name, position: area.position })),
    ...details.extracts.map((extract) => ({ name: extract.name, position: extract.position })),
    ...details.transits.map((transit) => ({ name: transit.description, position: transit.position })),
  ];
  const zones: AvoidZone[] = [];
  for (const reference of references) {
    const words = nameWords(reference).filter((word) => word !== "the" && word !== "area");
    if (words.length === 0) continue;
    const hits = candidates.filter((candidate) => {
      const name = nameWords(candidate.name);
      return words.every((word) => name.some((other) => other === word || (word.length >= 3 && other.startsWith(word))));
    });
    let zonePlaces = hits;
    if (zonePlaces.length === 0) {
      const match = matchPlace(places, reference, { typos: true });
      if ("error" in match) {
        warnings.push(`Couldn't find "${reference}" to avoid: ${match.error}`);
        continue;
      }
      zonePlaces = [{ name: match.place.name, position: match.place.position }];
    }
    const unique: AvoidZone["places"] = [];
    for (const place of zonePlaces) {
      if (!unique.some((other) => distance(other.position, place.position) < 5)) unique.push({ name: place.name, position: { x: place.position.x, z: place.position.z } });
    }
    zones.push({ name: reference, places: unique });
  }
  return zones;
}

function inAvoidZone(zones: readonly AvoidZone[], point: GamePoint) {
  for (const zone of zones) {
    for (const place of zone.places) if (distance(place.position, point) <= AVOID_RADIUS_METERS) return zone;
  }
  return null;
}

function defaultMaxDistance(details: MapDetails) {
  const points = [...details.extracts, ...details.spawns.filter((spawn) => spawn.kind === "pmc")].map((entry) => entry.position);
  if (points.length === 0) return 2000;
  const xs = points.map((point) => point.x);
  const zs = points.map((point) => point.z);
  const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  return Math.round(Math.min(3000, Math.max(800, diagonal * 2)) / 50) * 50;
}

function buildContext(details: MapDetails, options: RunOptions): Context {
  const config = configFor(details);
  const places = [...placesOf(details), ...landmarkNames(config.key)];
  const landmarks = namingLandmarks(details, config);
  const loot = resolveLootTypes(details, options.targets?.loot ?? []);
  const noun = loot.typeIds.length && loot.classes.length === 1 && loot.classes[0] === "stash" ? "stashes" : undefined;
  const clusters = loot.typeIds.length
    ? lootClusters(details, loot.typeIds, options.clusterRadiusMeters ?? 45, { landmarks, config, ...(noun ? { noun } : {}) })
    : [];
  const avoidWarnings: string[] = [];
  const avoidZones = avoidZonesFor(details, config, places, options.avoid ?? [], avoidWarnings);
  const levelOf = (point: RunPoint) => point.level ?? floorAt(config, point).name;
  const questStops: Stop[] = [];
  for (const [questIndex, quest] of (options.targets?.quests ?? []).entries()) {
    quest.points.forEach((point, pointIndex) => {
      questStops.push({
        id: `quest-${questIndex + 1}-${pointIndex + 1}`,
        kind: "quest",
        label: quest.name,
        position: { x: point.x, z: point.z },
        level: levelOf(point),
        value: MANDATORY_VALUE,
        spread: 0,
        mandatory: true,
        ...(quest.anyOf && quest.points.length > 1 ? { group: `quest-${questIndex + 1}` } : {}),
      });
    });
  }
  const placeStops: Stop[] = (options.targets?.places ?? []).map((reference, index) => {
    const place = resolvePlace({ details, config, places }, reference, `places[${index}]`);
    return {
      id: `place-${index + 1}`,
      kind: "place",
      label: place.name,
      position: { x: place.position.x, z: place.position.z },
      level: floorAt(config, place.position).name,
      value: MANDATORY_VALUE,
      spread: 0,
      mandatory: true,
    };
  });
  return {
    details,
    config,
    axes: spawnAxes(details, config),
    places,
    landmarks,
    clusters,
    lootTypes: loot.typeIds,
    unknownLoot: loot.unknown,
    avoidZones,
    avoidWarnings,
    questStops,
    placeStops,
    maxDistance: Math.max(100, options.maxDistanceMeters ?? defaultMaxDistance(details)),
    maxStops: Math.max(1, Math.min(40, Math.floor(options.maxStops ?? DEFAULT_MAX_STOPS))),
    noun: noun ?? (clusters[0]?.name.match(/ (stashes|valuables|containers) \(\d+\)$/)?.[1] ?? "containers"),
  };
}

const OPPOSITE: Record<Side, Side> = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
  "north-east": "south-west",
  "south-west": "north-east",
  "north-west": "south-east",
  "south-east": "north-west",
};

const AXIS_ENDS: Record<SpawnAxes["axis"], string> = {
  "east-west": "east vs west",
  "north-south": "north vs south",
  "northeast-southwest": "north-east vs south-west",
  "northwest-southeast": "north-west vs south-east",
};

interface Origin {
  point: GamePoint;
  label: string;
  fromSide: Side | null;
  /** Unit vector of the way across the map, in game x and z. */
  heading: GamePoint;
}

function unit(vector: GamePoint): GamePoint {
  const length = Math.hypot(vector.x, vector.z);
  return length < 1e-9 ? { x: 0, z: 0 } : { x: vector.x / length, z: vector.z / length };
}

function endLabel(context: Context, point: GamePoint) {
  const near = nearestLandmark(context.landmarks, point, 150);
  return near ? near.landmark.name : sideOf(context.details, point, context.config);
}

/** Landmark names near a spawn end, for side notes: "Big Red / UN Checkpoint". */
function endDescription(context: Pick<Context, "axes" | "landmarks">, side: Side) {
  const end = context.axes?.ends.find((entry) => entry.side === side);
  if (!end) return side;
  const names = context.landmarks
    .map((landmark) => ({ landmark, gap: distance(landmark.position, end.anchor) }))
    .filter((entry) => entry.gap <= 200)
    .sort((a, b) => a.gap - b.gap || a.landmark.name.localeCompare(b.landmark.name))
    .slice(0, 2)
    .map((entry) => entry.landmark.name);
  return names.length ? `${side} (${names.join(" / ")})` : side;
}

/** Where a run starts and which way it heads, with a note when the side asked for isn't a spawn side. */
function resolveOrigins(context: Context, options: RunOptions): { origins: Origin[]; sideNote?: string } {
  const { details, config, axes } = context;
  const start = options.start ?? {};
  const both = Boolean(options.bothSides);
  const centre = { x: (config.bounds[0][0] + config.bounds[1][0]) / 2, z: (config.bounds[0][1] + config.bounds[1][1]) / 2 };
  const fromEnd = (side: Side): Origin => {
    const end = axes!.ends.find((entry) => entry.side === side)!;
    return { point: end.anchor, label: `${side} spawns near ${endLabel(context, end.anchor)}`, fromSide: side, heading: sideVector(details, OPPOSITE[side], config) };
  };
  if (typeof start.x === "number" && typeof start.z === "number") {
    const point = { x: start.x, z: start.z };
    return { origins: originsFromPoint(context, point, `Start near ${endLabel(context, point)}`, centre, both) };
  }
  if (start.place) {
    const place = resolvePlace(context, start.place, "start.place");
    return { origins: originsFromPoint(context, place.position, place.name, centre, both) };
  }
  if (!axes) {
    // No PMC spawns in the data: start from the requested edge of the map, or its west.
    const side: Side = start.side ?? "west";
    const vector = sideVector(details, side, config);
    const reach = Math.max(Math.abs(config.bounds[0][0] - config.bounds[1][0]), Math.abs(config.bounds[0][1] - config.bounds[1][1])) * 0.35;
    const point = { x: centre.x + vector.x * reach, z: centre.z + vector.z * reach };
    return { origins: originsFromPoint(context, point, `${side} edge`, centre, both) };
  }
  let primary: Side = axes.sides[0];
  let sideNote: string | undefined;
  if (start.side) {
    const [a, b] = axes.sides;
    const alignA = sideAlignment(details, start.side, a, config);
    const alignB = sideAlignment(details, start.side, b, config);
    primary = alignA >= alignB ? a : b;
    if (Math.max(alignA, alignB) < 0.9) {
      const ends = `${endDescription(context, a)} vs ${endDescription(context, b)}`;
      sideNote = `${config.name} PMC spawns run ${AXIS_ENDS[axes.axis]}: ${ends}. "${start.side}" was mapped to the ${primary} side${both ? `, and both ${a}→${b} and ${b}→${a} runs are planned` : ""}.`;
    }
  }
  const origins = [fromEnd(primary)];
  if (both) origins.push(fromEnd(OPPOSITE[primary]));
  return { origins, ...(sideNote ? { sideNote } : {}) };
}

function originsFromPoint(context: Context, point: GamePoint, label: string, centre: GamePoint, both: boolean): Origin[] {
  const { details, config, axes } = context;
  let heading = unit({ x: centre.x - point.x, z: centre.z - point.z });
  let fromSide: Side | null = null;
  if (axes) {
    // Head along the spawn axis, away from whichever end the start is nearer.
    const [a, b] = axes.sides;
    const nearA = distance(point, axes.ends[0].anchor) <= distance(point, axes.ends[1].anchor);
    fromSide = nearA ? a : b;
    heading = sideVector(details, nearA ? b : a, config);
  }
  if (heading.x === 0 && heading.z === 0) heading = sideVector(details, "east", config);
  const origins: Origin[] = [{ point: { x: point.x, z: point.z }, label, fromSide, heading }];
  if (both) {
    const opposite = axes && fromSide ? axes.ends.find((end) => end.side === OPPOSITE[fromSide!])!.anchor : { x: centre.x * 2 - point.x, z: centre.z * 2 - point.z };
    origins.push({
      point: opposite,
      label: `${fromSide ? `${OPPOSITE[fromSide]} spawns` : "Far side"} near ${endLabel(context, opposite)}`,
      fromSide: fromSide ? OPPOSITE[fromSide] : null,
      heading: { x: -heading.x, z: -heading.z },
    });
  }
  return origins;
}

const AVAILABILITY_RANK = { always: 0, chance: 2, conditional: 3 } as const;

function extractRank(availability: ExtractAvailability) {
  return AVAILABILITY_RANK[availability.availability] + (availability.availability === "always" && availability.source === "inferred" ? 1 : 0);
}

interface EndChoice {
  extract: Pick<MapExtract, "name" | "faction" | "position" | "transferItem">;
  availability: ExtractAvailability;
}

/** The extract an end place means, when the current season has turned it off and no working extract is meant. */
function disabledEnd(context: Context, reference: string) {
  const disabled = context.details.disabledExtracts ?? [];
  if (disabled.length === 0) return null;
  const working = context.details.extracts.filter((extract) => extract.faction !== "scav");
  const named = (extracts: readonly Pick<MapExtract, "name" | "faction" | "position">[]) => {
    const match = matchPlace(
      extracts.map((extract) => ({ kind: `${extract.faction} extract`, name: extract.name, position: extract.position })),
      reference,
      { typos: false }
    );
    return "error" in match ? null : match.place;
  };
  if (named(working)) return null;
  const place = named(disabled) ?? findLandmark(context.config.key, reference);
  if (!place || working.some((extract) => distance(extract.position, place.position) <= 30)) return null;
  return disabled.find((extract) => extract.name === place.name) ?? disabled.find((extract) => distance(extract.position, place.position) <= 30) ?? null;
}

/** Extracts to try for a run's end: the most reliable on the far side, furthest along first. */
function endCandidates(context: Context, origin: Origin, end: RunEnd | undefined): { choices: EndChoice[]; warnings: string[] } {
  const { details, config } = context;
  const warnings: string[] = [];
  const disabled = end && end !== "best_guaranteed" ? disabledEnd(context, end.place) : null;
  if (disabled) warnings.push(`${disabled.name} is a co-op extract, which are disabled in Seasonal; the route ends at another extract.`);
  if (end && end !== "best_guaranteed" && !disabled) {
    // An extract's own name wins over a landmark called after it ("Old Gas Station" is the extract, not Old Gas).
    const pmcExtracts = details.extracts.filter((candidate) => candidate.faction !== "scav");
    const byName = matchPlace(
      pmcExtracts.map((candidate) => ({ kind: `${candidate.faction} extract`, name: candidate.name, position: candidate.position })),
      end.place,
      { typos: false }
    );
    const place = "error" in byName ? resolvePlace(context, end.place, "end.place") : byName.place;
    const extract =
      pmcExtracts.find((candidate) => candidate.name === place.name) ??
      pmcExtracts.find((candidate) => distance(candidate.position, place.position) <= 30);
    if (extract) {
      const availability = extractAvailability(config.key, extract, details);
      if (availability.availability !== "always") warnings.push(`${extract.name} is ${describeAvailability(availability)}${availability.note ? `: ${availability.note}` : ""}`);
      return { choices: [{ extract, availability }], warnings };
    }
    warnings.push(`${place.name} is not a PMC extract; the route ends there.`);
    return {
      choices: [{ extract: { name: place.name, faction: "shared", position: { x: place.position.x, z: place.position.z, y: place.position.y ?? 0 } }, availability: { availability: "always", source: "inferred" } }],
      warnings,
    };
  }
  const scored = details.extracts
    .filter((extract) => extract.faction !== "scav")
    .map((extract) => {
      const availability = extractAvailability(config.key, extract, details);
      const along = (extract.position.x - origin.point.x) * origin.heading.x + (extract.position.z - origin.point.z) * origin.heading.z;
      return { extract, availability, rank: extractRank(availability), along };
    })
    // The same extract can be listed for PMCs and as shared.
    .filter((entry, index, all) => all.findIndex((other) => other.extract.name === entry.extract.name) === index);
  if (scored.length === 0) throw new InputError(`${config.name} has no PMC extracts in the data.`);
  const ahead = scored.filter((entry) => entry.along > 0);
  const pool = ahead.length ? ahead : scored;
  const bestRank = Math.min(...pool.map((entry) => entry.rank));
  const reliable = pool.filter((entry) => entry.rank === bestRank).sort((a, b) => b.along - a.along || a.extract.name.localeCompare(b.extract.name));
  if (bestRank >= AVAILABILITY_RANK.chance) {
    warnings.push(`No always-open PMC extract on that side of ${config.name}; ending at a ${reliable[0].availability.availability} one.`);
  } else if (bestRank === 1) {
    warnings.push(`${reliable[0].extract.name} is believed always open, but isn't confirmed.`);
  }
  // Keep candidates near the far end: within a quarter of the furthest one's reach.
  const reach = reliable[0].along;
  const near = (reach > 0 ? reliable.filter((entry) => entry.along >= reach * 0.75) : reliable).slice(0, END_CANDIDATES);
  return { choices: near.map(({ extract, availability }) => ({ extract, availability })), warnings };
}

interface Built {
  route: Stop[];
  cost: number;
  distance: number;
  value: number;
}

class RouteCoster {
  constructor(
    private readonly zones: readonly AvoidZone[],
    private readonly heading: GamePoint
  ) {}

  leg(a: Stop, b: Stop) {
    const d = distance(a.position, b.position);
    const forward = (b.position.x - a.position.x) * this.heading.x + (b.position.z - a.position.z) * this.heading.z;
    let cost = d + BACKTRACK_WEIGHT * Math.max(0, -forward);
    for (const zone of this.zones) {
      for (const place of zone.places) {
        const gap = segmentDistance(place.position, a.position, b.position);
        if (gap < AVOID_RADIUS_METERS) cost += AVOID_LEG_BASE + AVOID_LEG_PENALTY * (1 - gap / AVOID_RADIUS_METERS);
      }
    }
    return cost;
  }

  total(route: readonly Stop[]) {
    let cost = 0;
    for (let index = 1; index < route.length; index += 1) cost += this.leg(route[index - 1], route[index]);
    return cost;
  }
}

function routeDistance(route: readonly Stop[]) {
  let total = 0;
  for (let index = 1; index < route.length; index += 1) total += distance(route[index - 1].position, route[index].position);
  return total;
}

function walk(route: readonly Stop[]) {
  return routeDistance(route) + route.reduce((total, stop) => total + stop.spread, 0);
}

/** The cheapest place to insert a stop, by leg cost; ties go to the earliest position. */
function bestInsertion(route: readonly Stop[], stop: Stop, coster: RouteCoster) {
  let best = { index: 1, added: Infinity, addedDistance: Infinity };
  for (let index = 1; index < route.length; index += 1) {
    const a = route[index - 1];
    const b = route[index];
    const added = coster.leg(a, stop) + coster.leg(stop, b) - coster.leg(a, b);
    if (added < best.added - 1e-9) {
      best = { index, added, addedDistance: distance(a.position, stop.position) + distance(stop.position, b.position) - distance(a.position, b.position) };
    }
  }
  return best;
}

/** 2-opt and Or-opt passes until nothing improves; the first and last stops stay put. */
function improve(route: Stop[], coster: RouteCoster): Stop[] {
  let current = route.slice();
  let cost = coster.total(current);
  for (let round = 0; round < MAX_IMPROVEMENT_ROUNDS; round += 1) {
    let improved = false;
    // 2-opt: reverse a stretch of interior stops (costs are asymmetric, so each candidate is re-costed).
    for (let i = 1; i < current.length - 2; i += 1) {
      for (let k = i + 1; k < current.length - 1; k += 1) {
        const candidate = [...current.slice(0, i), ...current.slice(i, k + 1).reverse(), ...current.slice(k + 1)];
        const candidateCost = coster.total(candidate);
        if (candidateCost < cost - 1e-6) {
          current = candidate;
          cost = candidateCost;
          improved = true;
        }
      }
    }
    // Or-opt: move a run of one to three stops elsewhere, either way round.
    for (let length = 1; length <= 3; length += 1) {
      for (let i = 1; i + length <= current.length - 1; i += 1) {
        const segment = current.slice(i, i + length);
        const rest = [...current.slice(0, i), ...current.slice(i + length)];
        for (let j = 1; j < rest.length; j += 1) {
          if (j === i) continue;
          for (const piece of length > 1 ? [segment, segment.slice().reverse()] : [segment]) {
            const candidate = [...rest.slice(0, j), ...piece, ...rest.slice(j)];
            const candidateCost = coster.total(candidate);
            if (candidateCost < cost - 1e-6) {
              current = candidate;
              cost = candidateCost;
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
        if (improved) break;
      }
      if (improved) break;
    }
    if (!improved) break;
  }
  return current;
}

function buildRoute(context: Context, origin: Stop, end: Stop, heading: GamePoint, warnings: string[]): Built {
  const coster = new RouteCoster(context.avoidZones, heading);
  let route: Stop[] = [origin, end];
  const mandatory = [...context.placeStops, ...context.questStops];
  // Mandatory stops first, each at its cheapest place; of a group of alternatives, only the cheapest.
  const groups = new Map<string, Stop[]>();
  const singles: Stop[] = [];
  for (const stop of mandatory) {
    if (stop.group) groups.set(stop.group, [...(groups.get(stop.group) ?? []), stop]);
    else singles.push(stop);
  }
  for (const stop of singles) {
    const at = bestInsertion(route, stop, coster);
    route = [...route.slice(0, at.index), stop, ...route.slice(at.index)];
  }
  for (const options of groups.values()) {
    let best: { stop: Stop; index: number; added: number } | null = null;
    for (const stop of options) {
      const at = bestInsertion(route, stop, coster);
      if (!best || at.added < best.added - 1e-9) best = { stop, index: at.index, added: at.added };
    }
    if (best) route = [...route.slice(0, best.index), best.stop, ...route.slice(best.index)];
  }
  if (mandatory.length) route = improve(route, coster);
  if (walk(route) > context.maxDistance) {
    warnings.push(`The quest and place stops alone come to ${Math.round(walk(route))} m, over the ${context.maxDistance} m limit.`);
  }
  if (route.length - 2 > context.maxStops) warnings.push(`There are more required stops (${route.length - 2}) than maxStops (${context.maxStops}).`);

  // Loot: add the best value per metre until the distance or stop budget runs out.
  const optional: Stop[] = context.clusters
    .filter((cluster) => !inAvoidZone(context.avoidZones, cluster.center))
    .map((cluster) => ({
      id: cluster.id,
      kind: "loot" as const,
      label: cluster.name,
      position: cluster.center,
      level: cluster.level,
      value: cluster.value,
      spread: cluster.spreadMeters,
      mandatory: false,
      cluster,
      note: clusterNote(cluster, context.noun),
    }));
  const used = new Set<string>();
  for (let pass = 0; pass < 8; pass += 1) {
    let added = false;
    for (;;) {
      if (route.length - 2 >= context.maxStops) break;
      const currentWalk = walk(route);
      let pick: { stop: Stop; index: number; ratio: number } | null = null;
      for (const stop of optional) {
        if (used.has(stop.id)) continue;
        const at = bestInsertion(route, stop, coster);
        if (currentWalk + at.addedDistance + stop.spread > context.maxDistance) continue;
        const ratio = stop.value / (Math.max(0, at.added) + INSERTION_SLACK);
        if (!pick || ratio > pick.ratio + 1e-12) pick = { stop, index: at.index, ratio };
      }
      if (!pick) break;
      route = [...route.slice(0, pick.index), pick.stop, ...route.slice(pick.index)];
      used.add(pick.stop.id);
      added = true;
    }
    if (!added) break;
    // A better order frees distance for more stops.
    route = improve(route, coster);
  }
  return { route, cost: coster.total(route), distance: routeDistance(route), value: route.reduce((total, stop) => total + (stop.mandatory ? 0 : stop.value), 0) };
}

function describePlan(context: Context, origin: Origin, choice: EndChoice, built: Built, warnings: string[]): RunPlan {
  const { details, config } = context;
  const toSide = origin.fromSide ? OPPOSITE[origin.fromSide] : null;
  const waypoints: RunWaypoint[] = built.route.map((stop) => ({
    x: round1(stop.position.x),
    z: round1(stop.position.z),
    label: stop.label,
    level: stop.level,
    kind: stop.kind,
    ...(stop.cluster ? { clusterId: stop.cluster.id } : {}),
    ...(stop.note ? { note: stop.note } : {}),
  }));
  const legs: RunLeg[] = [];
  for (let index = 1; index < built.route.length; index += 1) {
    const a = built.route[index - 1];
    const b = built.route[index];
    legs.push({ from: a.label, to: b.label, distanceMeters: Math.round(distance(a.position, b.position)), bearing: bearing(details, a.position, b.position, config) });
  }
  const visited = new Set(built.route.flatMap((stop) => (stop.cluster ? [stop.cluster.id] : [])));
  const totalCount = context.clusters.reduce((total, cluster) => total + cluster.count, 0);
  const hitCount = context.clusters.filter((cluster) => visited.has(cluster.id)).reduce((total, cluster) => total + cluster.count, 0);
  const avoided = context.avoidZones.map((zone) => ({
    name: zone.name,
    zones: zone.places.map((place) => place.name),
    excluded: context.clusters.filter((cluster) => inAvoidZone([zone], cluster.center)).map((cluster) => cluster.name),
  }));
  const excluded = new Set(avoided.flatMap((entry) => entry.excluded));
  const remainingWalk = context.maxDistance - walk(built.route);
  const skipped = context.clusters
    .filter((cluster) => !visited.has(cluster.id))
    .slice(0, MAX_SKIPPED)
    .map((cluster) => ({
      name: cluster.name,
      count: cluster.count,
      reason: excluded.has(cluster.name)
        ? "in an avoided area"
        : built.route.length - 2 >= context.maxStops
          ? "over maxStops"
          : remainingWalk < cluster.spreadMeters + 40
            ? "over the distance budget"
            : "too far off the route",
    }));
  const notes: RunNote[] = built.route.flatMap((stop) =>
    stop.cluster
      ? [{
          at: { x: round1(stop.cluster.center.x), z: round1(stop.cluster.center.z) },
          title: stop.cluster.name.slice(0, 120),
          body: `${clusterNote(stop.cluster, context.noun)}. ${stop.cluster.containerTypes.map((type) => `${type.count} ${type.name}`).join(", ")}.`,
        }]
      : []
  );
  const extractPoint = { x: round1(choice.extract.position.x), z: round1(choice.extract.position.z) };
  notes.push({
    at: extractPoint,
    title: `Extract: ${choice.extract.name}`.slice(0, 120),
    body: `${describeAvailability(choice.availability)}${choice.availability.note ? `. ${choice.availability.note}` : ""}`,
  });
  const layers = ["extracts:pmc", "extracts:shared", ...context.lootTypes.map((typeId) => `loot:${typeId}`)];
  const fromName = origin.fromSide ?? sideOf(details, origin.point, config);
  const toName = toSide ?? sideOf(details, choice.extract.position, config);
  return {
    direction: `${fromName} → ${toName}`,
    fromSide: origin.fromSide,
    toSide,
    start: { label: origin.label, x: round1(origin.point.x), z: round1(origin.point.z), side: sideOf(details, origin.point, config) },
    extract: {
      name: choice.extract.name,
      ...extractPoint,
      faction: choice.extract.faction,
      availability: choice.availability.availability,
      ...(choice.availability.requires?.length ? { requires: choice.availability.requires } : {}),
      ...(choice.availability.note ? { note: choice.availability.note } : {}),
      source: choice.availability.source,
      side: sideOf(details, choice.extract.position, config),
    },
    waypoints,
    legs,
    distanceMeters: Math.round(built.distance),
    estimatedWalkMeters: Math.round(walk(built.route)),
    maxDistanceMeters: context.maxDistance,
    notes,
    layers,
    coverage: {
      hitCount,
      totalCount,
      clustersVisited: visited.size,
      clustersTotal: context.clusters.length,
      summary: totalCount ? `${hitCount}/${totalCount} ${context.noun} in ${visited.size} of ${context.clusters.length} clusters` : "No loot asked for.",
    },
    skipped,
    avoided,
    warnings: [...context.avoidWarnings, ...warnings],
  };
}

function planFrom(context: Context, origin: Origin, end: RunEnd | undefined): RunPlan {
  const { config } = context;
  const { choices, warnings } = endCandidates(context, origin, end);
  const start: Stop = {
    id: "start",
    kind: "start",
    label: origin.label,
    position: origin.point,
    level: floorAt(config, origin.point).name,
    value: 0,
    spread: 0,
    mandatory: true,
  };
  let best: { choice: EndChoice; built: Built; warnings: string[] } | null = null;
  for (const choice of choices) {
    const finish: Stop = {
      id: "extract",
      kind: "extract",
      label: choice.extract.name,
      position: { x: choice.extract.position.x, z: choice.extract.position.z },
      level: floorAt(config, choice.extract.position).name,
      value: 0,
      spread: 0,
      mandatory: true,
    };
    // Heading: from the start towards this extract, so "forward" means towards the way out.
    const heading = unit({ x: finish.position.x - start.position.x, z: finish.position.z - start.position.z });
    const runWarnings: string[] = [];
    const built = buildRoute(context, start, finish, heading.x === 0 && heading.z === 0 ? origin.heading : heading, runWarnings);
    if (!best || built.value > best.built.value + 1e-9 || (Math.abs(built.value - best.built.value) <= 1e-9 && built.cost < best.built.cost - 1e-9)) {
      best = { choice, built, warnings: runWarnings };
    }
  }
  const chosen = best!;
  const planWarnings = [...warnings, ...chosen.warnings];
  for (const zone of context.avoidZones) {
    if (inAvoidZone([zone], origin.point)) planWarnings.push(`The start is inside "${zone.name}", which was to be avoided.`);
    if (inAvoidZone([zone], chosen.choice.extract.position)) planWarnings.push(`${chosen.choice.extract.name} is inside "${zone.name}", which was to be avoided.`);
  }
  return describePlan(context, origin, chosen.choice, chosen.built, planWarnings);
}

/**
 * Plans a run on a map (or both directions with bothSides). Throws InputError for a start or end
 * place it can't find; anything softer comes back as warnings.
 */
export function planRun(details: MapDetails, options: RunOptions = {}): RunResult {
  const context = buildContext(details, options);
  const { origins, sideNote } = resolveOrigins(context, options);
  const primary = planFrom(context, origins[0], options.end);
  const reverse = origins[1] ? planFrom(context, origins[1], undefined) : undefined;
  return {
    map: context.config.name,
    spawnAxis: context.axes?.axis ?? null,
    spawnSides: context.axes ? context.axes.sides.map((side) => endDescription(context, side)) : [],
    ...(sideNote ? { sideNote } : {}),
    lootTypes: context.lootTypes,
    unknownLoot: context.unknownLoot,
    primary,
    ...(reverse ? { reverse } : {}),
  };
}

/**
 * A map's compass in a few fields for get_map_details: how far true north is turned from the top
 * of the drawn map, and the axis PMCs spawn along with landmarks at each end.
 */
export function mapCompass(details: MapDetails) {
  const config = configFor(details);
  const axes = spawnAxes(details, config);
  const context = { axes, landmarks: namingLandmarks(details, config) };
  return {
    northOffsetDeg: northOffsetDeg(details, config),
    spawnAxis: axes?.axis ?? null,
    spawnSides: axes ? axes.sides.map((side) => endDescription(context, side)) : [],
  };
}

/** Hidden stashes on a map, grouped into named clusters, most valuable first. */
export function stashSummary(details: MapDetails, limit = 8) {
  const config = configFor(details);
  const types = resolveLootTypes(details, ["stash"]).typeIds;
  const clusters = types.length ? lootClusters(details, types, 45, { landmarks: namingLandmarks(details, config), config, noun: "stashes" }) : [];
  return {
    total: clusters.reduce((total, cluster) => total + cluster.count, 0),
    clusters: clusters.length,
    layers: types.map((typeId) => `loot:${typeId}`),
    top: clusters.slice(0, limit).map((cluster) => ({
      name: cluster.name,
      count: cluster.count,
      x: Math.round(cluster.center.x),
      z: Math.round(cluster.center.z),
      level: cluster.level,
    })),
  };
}
