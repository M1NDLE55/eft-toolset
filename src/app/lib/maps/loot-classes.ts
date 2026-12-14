import type { MapDetails, MapLootContainer } from "@/app/lib/types/raidPlanner";
import { nameWords } from "@/app/lib/search/name-match";
import { bearing, type Bearing } from "./compass";
import { floorAt } from "./floors";
import { mapConfigs } from "./maps-config";
import type { GamePoint, MapConfig } from "./types";

// Loot container types in classes a run can ask for ("stashes", "high value", "quick"), and
// containers of chosen types grouped into named clusters to walk between.

export const LOOT_CLASSES = {
  /** Hidden caches: the classic stash run. */
  stash: ["buried-barrel-cache", "ground-cache", "shturmans-stash"],
  /** Containers worth a detour on their own. */
  highValue: ["safe", "bank-safe", "technical-supply-crate", "pc-block", "cash-register", "bank-cash-register", "dead-scav", "medcase"],
  /** Fast searches along the way. */
  quick: ["jacket", "duffle-bag", "medbag", "medcase", "toolbox"],
} as const;

export type LootClass = keyof typeof LOOT_CLASSES;

const CLASS_ALIASES: Record<string, LootClass> = {
  stash: "stash",
  stashe: "stash",
  cache: "stash",
  "hidden stash": "stash",
  "hidden cache": "stash",
  highvalue: "highValue",
  "high value": "highValue",
  valuable: "highValue",
  "high tier": "highValue",
  quick: "quick",
  "quick loot": "quick",
  "fast loot": "quick",
};

/** How much a container of each type adds to a run, against 1 for anything else. */
const TYPE_VALUE: Record<string, number> = {
  "shturmans-stash": 5,
  "buried-barrel-cache": 3,
  "ground-cache": 3,
  safe: 4,
  "bank-safe": 4,
  "technical-supply-crate": 2.5,
  "pc-block": 2,
  medcase: 2,
  "cash-register": 1.5,
  "bank-cash-register": 1.5,
  "dead-scav": 1.5,
  jacket: 1,
  "duffle-bag": 1,
  medbag: 1,
  toolbox: 1,
};

export function lootValue(typeId: string): number {
  return TYPE_VALUE[typeId] ?? 1;
}

/** A class name or alias ("stashes", "high value"), or null. */
export function lootClassOf(reference: string): LootClass | null {
  const key = nameWords(reference).join(" ");
  if (key in CLASS_ALIASES) return CLASS_ALIASES[key];
  return CLASS_ALIASES[key.replace(/ /g, "")] ?? null;
}

export interface LootTypeMatch {
  /** Container type ids (tarkov.dev normalized names) on this map, in the order asked for. */
  typeIds: string[];
  /** References that named nothing on this map. */
  unknown: string[];
  /** The class each reference was read as, when it named one. */
  classes: LootClass[];
}

/**
 * Container types for class names ("stash"), type ids ("ground-cache") or type names ("Buried
 * barrel cache", "safes"), keeping only types this map has.
 */
export function resolveLootTypes(details: Pick<MapDetails, "lootContainers">, references: readonly string[]): LootTypeMatch {
  const present = new Map<string, string>();
  for (const container of details.lootContainers) {
    if (!present.has(container.typeId)) present.set(container.typeId, container.typeName);
  }
  const typeIds: string[] = [];
  const unknown: string[] = [];
  const classes: LootClass[] = [];
  const add = (id: string) => {
    if (present.has(id) && !typeIds.includes(id)) typeIds.push(id);
  };
  for (const reference of references) {
    const lootClass = lootClassOf(reference);
    if (lootClass) {
      if (!classes.includes(lootClass)) classes.push(lootClass);
      const before = typeIds.length;
      LOOT_CLASSES[lootClass].forEach(add);
      if (typeIds.length === before && !LOOT_CLASSES[lootClass].some((id) => present.has(id))) unknown.push(reference);
      continue;
    }
    const words = nameWords(reference.replace(/^loot:/, ""));
    const compact = words.join("");
    const matches = [...present].filter(([id, name]) => {
      const idWords = nameWords(id);
      const nameKey = nameWords(name);
      return idWords.join("") === compact || nameKey.join("") === compact;
    });
    const loose = matches.length
      ? matches
      : [...present].filter(([id, name]) => {
          const haystack = [...nameWords(id), ...nameWords(name)];
          return words.length > 0 && words.every((word) => haystack.some((candidate) => candidate.startsWith(word)));
        });
    if (loose.length === 0) unknown.push(reference);
    loose.forEach(([id]) => add(id));
  }
  return { typeIds, unknown, classes };
}

export interface Landmark {
  name: string;
  position: GamePoint;
}

export interface LootCluster {
  id: string;
  /** "New Gas stashes (8)". */
  name: string;
  count: number;
  /** Map layers that draw this cluster's containers. */
  layerIds: string[];
  center: { x: number; z: number };
  /** The level name. */
  level: string;
  landmark: string | null;
  /** Compass bearing from the landmark to the cluster, null when it is at the landmark. */
  fromLandmark: Bearing | null;
  /** Metres from the landmark. */
  landmarkDistance: number | null;
  containerTypes: { typeId: string; name: string; count: number }[];
  /** Summed container values (lootValue). */
  value: number;
  /** Length of the shortest tree joining the containers, in metres: walking inside the cluster. */
  spreadMeters: number;
  /** The containers, for drawing or checking. */
  positions: GamePoint[];
}

export interface LootClusterOptions {
  /** Named places to call clusters after; default the map's labels. */
  landmarks?: readonly Landmark[];
  config?: MapConfig;
  /** "stashes" or "containers"; worked out from the types when absent. */
  noun?: string;
}

const LANDMARK_METERS = 200;
const AT_LANDMARK_METERS = 25;

function nounFor(typeIds: readonly string[]) {
  if (typeIds.length > 0 && typeIds.every((id) => (LOOT_CLASSES.stash as readonly string[]).includes(id))) return "stashes";
  if (typeIds.length > 0 && typeIds.every((id) => (LOOT_CLASSES.highValue as readonly string[]).includes(id))) return "valuables";
  return "containers";
}

function distance(a: GamePoint, b: GamePoint) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Total length of a minimum spanning tree over the points (Prim's), in metres. */
function spanningLength(points: readonly GamePoint[]) {
  if (points.length < 2) return 0;
  const inTree = new Array(points.length).fill(false);
  const best = new Array(points.length).fill(Infinity);
  best[0] = 0;
  let total = 0;
  for (let step = 0; step < points.length; step += 1) {
    let next = -1;
    for (let index = 0; index < points.length; index += 1) {
      if (!inTree[index] && (next === -1 || best[index] < best[next])) next = index;
    }
    inTree[next] = true;
    total += best[next];
    for (let index = 0; index < points.length; index += 1) {
      if (!inTree[index]) best[index] = Math.min(best[index], distance(points[next], points[index]));
    }
  }
  return total;
}

function defaultLandmarks(config: MapConfig | undefined): Landmark[] {
  return (config?.labels ?? []).map((label) => ({ name: label.text, position: { x: label.position[0], z: label.position[1] } }));
}

/**
 * Containers of the given types grouped per level by single linkage: two containers within
 * `radiusMeters` share a cluster. Clusters are named after the nearest landmark and listed most
 * valuable first; the same data always gives the same clusters.
 */
export function lootClusters(
  details: Pick<MapDetails, "key" | "lootContainers" | "coordinateToCardinalRotation">,
  typeIds: readonly string[],
  radiusMeters = 45,
  options: LootClusterOptions = {}
): LootCluster[] {
  const config = options.config ?? mapConfigs.find((candidate) => candidate.key === details.key);
  const wanted = new Set(typeIds);
  const containers = details.lootContainers
    .filter((container) => wanted.has(container.typeId))
    .slice()
    .sort((a, b) => a.position.x - b.position.x || a.position.z - b.position.z || a.typeId.localeCompare(b.typeId));
  const levels = containers.map((container) => (config ? floorAt(config, container.position) : { id: null, name: "Ground" }));
  const parent = containers.map((_, index) => index);
  const find = (index: number): number => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  for (let i = 0; i < containers.length; i += 1) {
    for (let j = i + 1; j < containers.length; j += 1) {
      // Sorted by x, so nothing further on can be within reach.
      if (containers[j].position.x - containers[i].position.x > radiusMeters) break;
      if (levels[i].id !== levels[j].id) continue;
      if (distance(containers[i].position, containers[j].position) > radiusMeters) continue;
      const a = find(i);
      const b = find(j);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  const groups = new Map<number, number[]>();
  containers.forEach((_, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), index]);
  });
  const landmarks = options.landmarks ?? defaultLandmarks(config);
  const noun = options.noun ?? nounFor(typeIds);
  const clusters = [...groups.values()].map((members) => describeCluster(details, members.map((index) => containers[index]), levels[members[0]].name, landmarks, noun, config));
  clusters.sort((a, b) => b.value - a.value || b.count - a.count || a.center.x - b.center.x || a.center.z - b.center.z);
  // Clusters near the same landmark are told apart by their bearing from it.
  const seen = new Map<string, number>();
  for (const cluster of clusters) seen.set(cluster.name, (seen.get(cluster.name) ?? 0) + 1);
  const used = new Set<string>();
  return clusters.map((cluster, index) => {
    let name = cluster.name;
    if ((seen.get(name) ?? 0) > 1 && used.has(name)) {
      const direction = cluster.fromLandmark ? ` ${cluster.fromLandmark}` : "";
      name = cluster.landmark ? `${cluster.landmark}${direction} ${noun} (${cluster.count})` : name;
      let suffix = 2;
      while (used.has(name)) name = `${cluster.name.replace(/ \(\d+\)$/, "")} ${suffix++} (${cluster.count})`;
    }
    used.add(name);
    return { ...cluster, id: `cluster-${index + 1}`, name };
  });
}

function describeCluster(
  details: Pick<MapDetails, "key" | "coordinateToCardinalRotation">,
  members: MapLootContainer[],
  level: string,
  landmarks: readonly Landmark[],
  noun: string,
  config: MapConfig | undefined
): LootCluster {
  const center = {
    x: members.reduce((total, member) => total + member.position.x, 0) / members.length,
    z: members.reduce((total, member) => total + member.position.z, 0) / members.length,
  };
  let landmark: Landmark | null = null;
  let best = LANDMARK_METERS;
  for (const candidate of landmarks) {
    const gap = distance(candidate.position, center);
    if (gap < best - 1e-9) {
      best = gap;
      landmark = candidate;
    }
  }
  const types = new Map<string, { typeId: string; name: string; count: number }>();
  for (const member of members) {
    const entry = types.get(member.typeId) ?? { typeId: member.typeId, name: member.typeName, count: 0 };
    entry.count += 1;
    types.set(member.typeId, entry);
  }
  const containerTypes = [...types.values()].sort((a, b) => b.count - a.count || a.typeId.localeCompare(b.typeId));
  const fromLandmark = landmark && best > AT_LANDMARK_METERS ? bearing(details, landmark.position, center, config) : null;
  const where = landmark ? landmark.name : `${level} area`;
  return {
    id: "",
    name: `${where} ${noun} (${members.length})`,
    count: members.length,
    layerIds: containerTypes.map((entry) => `loot:${entry.typeId}`),
    center: { x: Math.round(center.x * 10) / 10, z: Math.round(center.z * 10) / 10 },
    level,
    landmark: landmark?.name ?? null,
    fromLandmark,
    landmarkDistance: landmark ? Math.round(best) : null,
    containerTypes,
    value: members.reduce((total, member) => total + lootValue(member.typeId), 0),
    spreadMeters: Math.round(spanningLength(members.map((member) => member.position))),
    positions: members.map((member) => ({ x: member.position.x, z: member.position.z })),
  };
}

const SINGULAR: Record<string, string> = { stashes: "stash", valuables: "valuable", containers: "container" };

/** "8 stashes · E of New Gas", or "3 stashes · at Fortress". */
export function clusterNote(cluster: LootCluster, noun = "stashes"): string {
  const what = `${cluster.count} ${cluster.count === 1 ? (SINGULAR[noun] ?? noun) : noun}`;
  if (!cluster.landmark) return what;
  return `${what} · ${cluster.fromLandmark ? `${cluster.fromLandmark} of` : "at"} ${cluster.landmark}`;
}
