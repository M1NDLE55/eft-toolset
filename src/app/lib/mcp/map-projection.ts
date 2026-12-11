import { getMapDetails } from "@/app/lib/api/tarkov-server";
import { floorAt, getFloorStack } from "@/app/lib/maps/floors";
import { getLayerGroups } from "@/app/lib/maps/layer-options";
import {
  describePosition,
  lockAreas,
  resolveMap,
  spawnZoneName,
  spawnZones,
} from "@/app/lib/maps/resolve";
import { normalizeText } from "@/app/lib/search/normalize-text";
import { sideOf } from "@/app/lib/maps/compass";
import { extractAvailability } from "@/app/lib/maps/extract-rules";
import { lootClusters, resolveLootTypes } from "@/app/lib/maps/loot-classes";
import { mapCompass, stashSummary } from "@/app/lib/maps/run-planner";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import type { GamePoint, MapConfig } from "@/app/lib/maps/types";
import type { MapDetails, SpawnKind } from "@/app/lib/types/raidPlanner";
import type { GameMode, Read, ToolContext } from "./context";
import { page } from "./schemas";
import { loadMapDetails } from "./sources";

// How get_map_details describes a map.

export const SECTIONS = [
  "extracts",
  "transits",
  "bosses",
  "areas",
  "spawns",
  "locks",
  "hazards",
  "switches",
  "stationaryWeapons",
  "lootContainers",
] as const;
type Section = (typeof SECTIONS)[number];

export const DEFAULT_SECTIONS: Section[] = ["extracts", "transits", "bosses", "areas", "hazards", "switches", "stationaryWeapons"];
export const SPAWN_KINDS = ["pmc", "scav", "sniper", "boss", "raider"] as const satisfies readonly SpawnKind[];

/** Spawn points, locks, and loot containers listed in one call, shared by the sections asked for. */
export const MAX_LISTED_ROWS = 80;
const MAX_BOSSES = 30;

interface MapQuery {
  map: string;
  sections?: readonly Section[];
  spawnKinds?: readonly SpawnKind[];
  lockKeys?: readonly string[];
  lootContainerTypes?: readonly string[];
  spawnOffset?: number;
  lockOffset?: number;
  lootOffset: number;
  /** Only bosses with this name (or one of their named escorts); other maps are searched when it doesn't spawn here. */
  boss?: string;
  gameMode: GameMode;
}

/**
 * Named escorts, keyed by their boss. tarkov.dev counts a boss's escorts but doesn't name them, so
 * this is how "Big Pipe" finds Knight.
 */
const BOSS_ESCORTS: Record<string, readonly string[]> = {
  knight: ["Big Pipe", "Birdeye"],
};
/** Other names players use for a boss or its group. */
const BOSS_ALIASES: Record<string, readonly string[]> = {
  knight: ["Goons"],
  reshala: ["Bully"],
  glukhar: ["Gluhar"],
  zryachiy: ["Zryachi"],
  kollontay: ["Kolontay"],
};

function bossKey(value: string) {
  return normalizeText(value).replace(/['’]/g, "").replace(/^the\s+/, "").replace(/\s+/g, " ").trim();
}

/**
 * Whether a boss is the one asked for, ignoring case: its name, a named escort ("Birdeye" is
 * Knight), or an alias; four or more letters of a word of its name count too ("kill" for Killa).
 */
export function bossMatches(bossName: string, query: string) {
  const needle = bossKey(query);
  if (!needle) return false;
  const name = bossKey(bossName);
  if (name === needle) return true;
  const others = [...(BOSS_ESCORTS[name] ?? []), ...(BOSS_ALIASES[name] ?? [])];
  if (others.some((other) => bossKey(other) === needle)) return true;
  return needle.length >= 4 && name.split(" ").some((word) => word.startsWith(needle));
}

/** A boss's named escorts: ["Big Pipe", "Birdeye"] for Knight. */
function namedEscorts(bossName: string): readonly string[] {
  return BOSS_ESCORTS[bossKey(bossName)] ?? [];
}

/** Where else a boss spawns: each other map with the boss, at its best chance there. */
async function bossElsewhere(context: ToolContext, read: Read, gameMode: GameMode, query: string, except: MapConfig) {
  const found: { map: string; mapName: string; url: string; bossName: string; spawnChance: number; escorts: number; namedEscorts?: string[] }[] = [];
  for (const config of mapConfigs) {
    if (config.key === except.key) continue;
    const details = await read(() => getMapDetails(gameMode, config.key)).catch((error: unknown) => {
      // A map without data is skipped; a cancelled call still stops.
      if (context.signal.aborted) throw error;
      return null;
    });
    for (const boss of details?.bosses ?? []) {
      if (!bossMatches(boss.name, query)) continue;
      const existing = found.find((row) => row.map === config.key && row.bossName === boss.name);
      if (existing) {
        existing.spawnChance = Math.max(existing.spawnChance, boss.spawnChance);
        existing.escorts = Math.max(existing.escorts, boss.escorts);
      } else {
        found.push({
          map: config.key,
          mapName: config.name,
          url: `${context.origin}/maps/${config.key}`,
          bossName: boss.name,
          spawnChance: boss.spawnChance,
          escorts: boss.escorts,
          ...(namedEscorts(boss.name).length ? { namedEscorts: [...namedEscorts(boss.name)] } : {}),
        });
      }
    }
  }
  return found.sort((a, b) => b.spawnChance - a.spawnChance);
}

function matchesAny(value: string | null, needles: readonly string[]) {
  if (needles.length === 0) return true;
  const haystack = normalizeText(value ?? "").replace(/['’]/g, "");
  return needles.some((needle) => haystack.includes(normalizeText(needle).replace(/['’]/g, "")));
}

function percent(chance: number) {
  return `${Math.round(chance * 100)}%`;
}

function centreOf(points: GamePoint[]): GamePoint {
  return {
    x: points.reduce((total, point) => total + point.x, 0) / points.length,
    z: points.reduce((total, point) => total + point.z, 0) / points.length,
  };
}

/** A centre of several points, to the metre, with the base level since its height means little. */
function roughPosition(config: MapConfig, point: GamePoint) {
  return { x: Math.round(point.x), z: Math.round(point.z), level: floorAt(config, { x: point.x, z: point.z }).name };
}

type Boss = NonNullable<MapDetails["bosses"]>[number];

/** Boss spawns, merging identical entries, with coordinates for the locations the map has spawn points for. */
function describeBosses(config: MapConfig, details: MapDetails, only?: string) {
  // A zone's boss spawn points place its bosses best; its other spawn points stand in otherwise.
  const zonePoints = new Map<string, GamePoint[]>();
  const bossPoints = new Map<string, GamePoint[]>();
  for (const spawn of details.spawns) {
    if (!spawn.zoneName) continue;
    const into = spawn.kind === "boss" ? bossPoints : zonePoints;
    into.set(spawn.zoneName, [...(into.get(spawn.zoneName) ?? []), spawn.position]);
  }
  const describe = (boss: Boss) => ({
    name: boss.name,
    spawnChance: boss.spawnChance,
    locations: boss.locations.map((location) => {
      const points = bossPoints.get(location.zone) ?? zonePoints.get(location.zone);
      return {
        name: location.name,
        chance: location.chance,
        ...(points ? roughPosition(config, centreOf(points)) : {}),
      };
    }),
    ...(boss.escorts ? { escorts: boss.escorts } : {}),
    ...(namedEscorts(boss.name).length ? { namedEscorts: [...namedEscorts(boss.name)] } : {}),
    ...(boss.spawnTimeSeconds !== null ? { spawnTimeSeconds: boss.spawnTimeSeconds } : {}),
    ...(boss.trigger ? { trigger: boss.trigger } : {}),
  });
  const rows = new Map<string, { row: ReturnType<typeof describe>; count: number }>();
  for (const boss of details.bosses ?? []) {
    if (only && !bossMatches(boss.name, only)) continue;
    const row = describe(boss);
    const key = JSON.stringify(row);
    const existing = rows.get(key);
    if (existing) existing.count += 1;
    else rows.set(key, { row, count: 1 });
  }
  return Array.from(rows.values())
    .slice(0, MAX_BOSSES)
    .map(({ row, count }) => (count > 1 ? { ...row, count } : row));
}

/** Which bosses can use each boss spawn zone, as "Reshala 33%". */
function bossesByZone(details: MapDetails) {
  const byZone = new Map<string, string[]>();
  for (const boss of details.bosses ?? []) {
    for (const location of boss.locations) {
      const label = `${boss.name} ${percent(boss.spawnChance * location.chance)}`;
      const list = byZone.get(location.zone) ?? [];
      if (!list.includes(label)) list.push(label);
      byZone.set(location.zone, list);
    }
  }
  return byZone;
}

export async function describeMap(
  context: ToolContext,
  read: Read,
  {
    map,
    sections,
    spawnKinds = [],
    lockKeys = [],
    lootContainerTypes = [],
    spawnOffset = 0,
    lockOffset = 0,
    lootOffset,
    boss,
    gameMode,
  }: MapQuery
) {
  const config = resolveMap(map);
  const details = await loadMapDetails(read, gameMode, config);
  const wanted = new Set<Section>(sections ?? DEFAULT_SECTIONS);
  // A filter asks for its section.
  if (spawnKinds.length > 0) wanted.add("spawns");
  if (lockKeys.length > 0) wanted.add("locks");
  if (lootContainerTypes.length > 0) wanted.add("lootContainers");
  const bossQuery = boss?.trim() || undefined;
  if (bossQuery) wanted.add("bosses");
  const bosses = wanted.has("bosses") ? describeBosses(config, details, bossQuery) : undefined;
  // A boss that doesn't spawn here: where it does, from the data, so nobody guesses from memory.
  let bossSearch: { bossElsewhere?: Awaited<ReturnType<typeof bossElsewhere>>; mapBosses?: { name: string; spawnChance: number }[]; note: string } | null = null;
  if (bossQuery && bosses && bosses.length === 0) {
    const elsewhere = await bossElsewhere(context, read, gameMode, bossQuery, config);
    const names = [...new Set(elsewhere.map((row) => row.bossName))];
    const label = names.length === 1 ? names[0] : bossQuery;
    // The bosses that do spawn here, with their real chances, so the answer needn't guess them.
    const mapBosses: { name: string; spawnChance: number }[] = [];
    for (const row of details.bosses ?? []) {
      if (!mapBosses.some((entry) => entry.name === row.name && entry.spawnChance === row.spawnChance)) mapBosses.push({ name: row.name, spawnChance: row.spawnChance });
    }
    const here = mapBosses.length
      ? ` Bosses on ${config.name}: ${mapBosses.map((row) => `${row.name} ${percent(row.spawnChance)}`).join(", ")} (mapBosses; quote only these).`
      : ` No bosses spawn on ${config.name}.`;
    bossSearch = {
      bossElsewhere: elsewhere,
      mapBosses: mapBosses.slice(0, MAX_BOSSES),
      note:
        (elsewhere.length
          ? `${label} does not spawn on ${config.name}. Found on: ${elsewhere
              .map((row) => `${row.mapName} (${names.length > 1 ? `${row.bossName} ` : ""}${percent(row.spawnChance)})`)
              .join(", ")}.`
          : `No boss named "${bossQuery}" spawns on ${config.name} or any other map in ${gameMode} mode.`) + here,
    };
  } else if (bossQuery && bosses?.length) {
    // Found by an escort's name or an alias: say whose group it is.
    const names = [...new Set(bosses.map((row) => row.name))];
    if (!names.some((name) => bossKey(name) === bossKey(bossQuery))) {
      bossSearch = { note: `"${bossQuery}" matched ${names.join(", ")} on ${config.name}.` };
    }
  }

  const listed = (["spawns", "locks", "lootContainers"] as const).filter((section) => wanted.has(section));
  const rowsPerSection = Math.floor(MAX_LISTED_ROWS / Math.max(1, listed.length));

  const spawns = details.spawns.filter((spawn) => spawnKinds.length === 0 || spawnKinds.includes(spawn.kind));
  const locks = details.locks.filter((lock) => matchesAny(lock.keyName, lockKeys));
  const loot = details.lootContainers.filter((container) => matchesAny(container.typeName, lootContainerTypes));
  const spawnPage = page(spawns, spawnOffset, rowsPerSection);
  const lockPage = page(locks, lockOffset, rowsPerSection);
  const lootPage = page(loot, lootOffset, rowsPerSection);
  const zoneBosses = bossesByZone(details);
  const switchName = new Map(details.switches.map((entry) => [entry.id, entry.name]));

  return {
    gameMode,
    key: config.key,
    name: config.name,
    url: `${context.origin}/maps/${config.key}`,
    players: details.players,
    raidDurationMinutes: details.raidDuration,
    levels: getFloorStack(config).map((floor) => floor.name),
    compass: mapCompass(details),
    layers: getLayerGroups(details).map((group) => ({
      group: group.name,
      options: group.options.map((option) => ({ id: option.id, label: option.label, count: option.count })),
    })),
    ...(wanted.has("extracts")
      ? {
          extracts: details.extracts.map((extract) => ({
            name: extract.name,
            faction: extract.faction,
            ...describeAvailability(config, details, extract),
            side: sideOf(details, extract.position, config),
            ...(extract.transferItem
              ? {
                  requiresItem:
                    extract.transferItem.count > 1
                      ? `${extract.transferItem.count.toLocaleString("en-US")} ${extract.transferItem.name}`
                      : extract.transferItem.name,
                }
              : {}),
            ...namedSwitches(details, extract.name),
            ...describePosition(config, extract.position),
          })),
        }
      : {}),
    ...(wanted.has("transits")
      ? { transits: details.transits.map((transit) => ({ name: transit.description, ...describePosition(config, transit.position) })) }
      : {}),
    ...(bosses ? { bosses } : {}),
    ...(bossSearch ?? {}),
    ...(wanted.has("areas")
      ? {
          areas: lockAreas(details).map((area) => ({
            name: area.name,
            source: area.derived ?? null,
            ...roughPosition(config, area.position),
          })),
        }
      : {}),
    ...(!wanted.has("spawns")
      ? {
          spawnZones: spawnZones(config, details).map(({ zoneId, ...zone }) => {
            const bosses = zone.kind === "boss" && zoneId ? zoneBosses.get(zoneId) : undefined;
            return bosses ? { ...zone, bosses } : zone;
          }),
        }
      : {}),
    ...(wanted.has("spawns")
      ? {
          spawnTotal: spawns.length,
          spawns: spawnPage.items.map((spawn) => ({
            kind: spawn.kind,
            zone: spawnZoneName(spawn.zoneName, spawn.zoneLabel),
            ...describePosition(config, spawn.position),
          })),
          nextSpawnOffset: spawnPage.nextOffset,
        }
      : {}),
    ...(wanted.has("locks")
      ? {
          lockTotal: locks.length,
          locks: lockPage.items.map((lock) => ({
            type: lock.lockType,
            key: lock.keyName,
            keyUrl: lock.keyNormalizedName ? `${context.origin}/item/${lock.keyNormalizedName}` : null,
            needsPower: lock.needsPower,
            ...describePosition(config, lock.position),
          })),
          nextLockOffset: lockPage.nextOffset,
        }
      : {}),
    ...(wanted.has("hazards") ? { hazards: groupHazards(config, details) } : {}),
    ...(wanted.has("switches")
      ? {
          switches: details.switches.map((entry) => {
            const activates = (entry.activates ?? []).flatMap((link) => {
              const target = switchName.get(link.switchId);
              return target ? [`${link.operation}: ${target}`] : [];
            });
            const by = entry.activatedBy ? switchName.get(entry.activatedBy) : undefined;
            return {
              name: entry.name,
              ...(activates.length ? { activates } : {}),
              ...(by ? { activatedBy: by } : {}),
              ...describePosition(config, entry.position),
            };
          }),
        }
      : {}),
    ...(wanted.has("stationaryWeapons")
      ? {
          stationaryWeapons: details.stationaryWeapons.map((weapon) => ({
            name: weapon.name,
            ...describePosition(config, weapon.position),
          })),
        }
      : {}),
    ...(wanted.has("lootContainers")
      ? {
          lootContainerTotal: loot.length,
          lootContainers: lootPage.items.map((container) => ({
            type: container.typeName,
            ...describePosition(config, container.position),
          })),
          nextLootOffset: lootPage.nextOffset,
          stashSummary: stashSummary(details),
          ...(lootContainerTypes.length ? { lootClusters: filteredClusters(details, lootContainerTypes) } : {}),
        }
      : {}),
  };
}

/** Whether a PMC can count on an extract (extract-rules.ts); scav extracts say nothing. */
function describeAvailability(config: MapConfig, details: MapDetails, extract: MapDetails["extracts"][number]) {
  if (extract.faction === "scav") return {};
  const rule = extractAvailability(config.key, extract, details);
  return { availability: rule.availability, ...(rule.requires?.length ? { requires: rule.requires } : {}) };
}

const MAX_LISTED_CLUSTERS = 12;

/** Containers of the types asked for, grouped into named clusters. */
function filteredClusters(details: MapDetails, references: readonly string[]) {
  const { typeIds } = resolveLootTypes(details, references);
  return lootClusters(details, typeIds)
    .slice(0, MAX_LISTED_CLUSTERS)
    .map((cluster) => ({ name: cluster.name, count: cluster.count, x: Math.round(cluster.center.x), z: Math.round(cluster.center.z), level: cluster.level }));
}

/**
 * Switches named after an extract ("D-2 Power Switch" for D-2). tarkov.dev has no reliable link
 * from extracts to their switches, nor what an extract requires, so the names are the link, and
 * what each switch does comes from its own activates.
 */
function namedSwitches(details: MapDetails, extractName: string) {
  const prefix = `${normalizeText(extractName)} `;
  const names = details.switches.flatMap((entry) => (entry.name && normalizeText(entry.name).startsWith(prefix) ? [entry.name] : []));
  return names.length ? { switches: [...new Set(names)] } : {};
}

const HAZARD_CLUSTER_METERS = 60;

/** Hazards of the same name close together, such as one minefield's mines, as one entry with a count. */
function groupHazards(config: MapConfig, details: MapDetails) {
  const groups: { name: string; points: GamePoint[] }[] = [];
  for (const hazard of details.hazards) {
    const group = groups.find(
      (candidate) =>
        candidate.name === hazard.name &&
        candidate.points.some(
          (point) => Math.hypot(point.x - hazard.position.x, point.z - hazard.position.z) <= HAZARD_CLUSTER_METERS
        )
    );
    if (group) group.points.push(hazard.position);
    else groups.push({ name: hazard.name, points: [hazard.position] });
  }
  return groups.map((group) => {
    if (group.points.length === 1) return { name: group.name, ...describePosition(config, group.points[0]) };
    return { name: group.name, count: group.points.length, ...roughPosition(config, centreOf(group.points)) };
  });
}
