import { getMapDetails } from "@/app/lib/api/tarkov-server";
import { floorAt, getFloorStack } from "@/app/lib/maps/floors";
import { getLayerGroups } from "@/app/lib/maps/layer-options";
import {
  describePosition,
  lockAreas,
  MAP_VARIANTS,
  resolveMapData,
  spawnZoneName,
  spawnZones,
} from "@/app/lib/maps/resolve";
import { normalizeText } from "@/app/lib/search/normalize-text";
import { sideOf } from "@/app/lib/maps/compass";
import { extractAvailability } from "@/app/lib/maps/extract-rules";
import { lootClusters, resolveLootTypes } from "@/app/lib/maps/loot-classes";
import { mapCompass, stashSummary } from "@/app/lib/maps/run-planner";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { countLootContainers, findUndrawnMap, undrawnMapCoverage, undrawnMapCoverageText, undrawnMaps, type UndrawnMap } from "@/app/lib/maps/undrawn";
import type { GamePoint, MapConfig } from "@/app/lib/maps/types";
import type { MapBoss, MapDetails, SpawnKind } from "@/app/lib/types/raidPlanner";
import { InputError, type GameMode, type Read, type ToolContext } from "./context";
import { page } from "./schemas";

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
 * Escorts players know by name, by tarkov.dev mob id (lower case). Only rows whose escorts are
 * these mobs name them: Knight on Icebreaker comes with Rogues, not Big Pipe and Birdeye.
 */
const NAMED_ESCORT_MOBS: Record<string, string> = {
  followerbigpipe: "Big Pipe",
  followerbirdeye: "Birdeye",
  bosskillaagro: "Vengeful Killa",
};
/** Named escorts by boss, for matching a name with no spawn row to read. */
const BOSS_ESCORTS: Record<string, readonly string[]> = {
  knight: ["Big Pipe", "Birdeye"],
};
const GOONS = ["Big Pipe", "Birdeye"];
/** Other names players use for a boss. */
const BOSS_ALIASES: Record<string, readonly string[]> = {
  reshala: ["Bully"],
  glukhar: ["Gluhar"],
  zryachiy: ["Zryachi"],
  kollontay: ["Kolontay"],
};

/** Other spellings of a word of a boss's name: tarkov.dev's ids spell Povodyr "Povadyr". */
const BOSS_SPELLINGS: Record<string, string> = {
  povadyr: "povodyr",
};

function bossKey(value: string) {
  return normalizeText(value)
    .replace(/['’]/g, "")
    .replace(/^the\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => BOSS_SPELLINGS[word] ?? word)
    .join(" ");
}

/** A spawn row's named escorts: ["Big Pipe", "Birdeye"] for the Goons' Knight, none for Icebreaker's. */
function namedEscorts(boss: Pick<MapBoss, "escortKinds">): string[] {
  const names = (boss.escortKinds ?? []).flatMap((kind) => {
    const name = NAMED_ESCORT_MOBS[kind.mob.toLowerCase()];
    return name ? [name] : [];
  });
  return [...new Set(names)];
}

/** Escorts without a name of their own, such as Rogue or Reshala Guard. */
function otherEscorts(boss: Pick<MapBoss, "escortKinds">): string[] {
  const names = (boss.escortKinds ?? []).flatMap((kind) => (NAMED_ESCORT_MOBS[kind.mob.toLowerCase()] ? [] : [kind.name]));
  return [...new Set(names)];
}

/**
 * Whether a boss is the one asked for, ignoring case: its name, a named escort ("Birdeye" is
 * Knight), or an alias; four or more letters of a word of its name count too ("kill" for Killa).
 * With escorts (from its spawn row), only those escorts name it, and "Goons" needs Big Pipe or
 * Birdeye; without, the usual escorts are assumed.
 */
export function bossMatches(bossName: string, query: string, escorts?: readonly string[]) {
  const needle = bossKey(query);
  if (!needle) return false;
  const name = bossKey(bossName);
  if (name === needle) return true;
  const named = escorts ?? BOSS_ESCORTS[name] ?? [];
  const goons = named.some((escort) => GOONS.includes(escort)) ? ["Goons"] : [];
  const others = [...named, ...goons, ...(BOSS_ALIASES[name] ?? [])];
  if (others.some((other) => bossKey(other) === needle)) return true;
  return needle.length >= 4 && name.split(" ").some((word) => word.startsWith(needle));
}

/** Whether a spawn row is the asked-for boss, reading its own escorts. */
function rowMatches(boss: MapBoss, query: string) {
  return bossMatches(boss.name, query, namedEscorts(boss));
}

/** PvE lists AI PMCs (pmcUSEC, pmcBEAR) with the bosses; they are players' stand-ins, not bosses. */
function isAiPmc(boss: MapBoss) {
  return /^(usec|bear)$/i.test(boss.name.trim()) || (boss.escortKinds ?? []).some((kind) => /^pmc(usec|bear)$/i.test(kind.mob));
}

/** The map's boss spawn rows, without AI PMCs. */
function bossRows(details: MapDetails | null | undefined): MapBoss[] {
  return (details?.bosses ?? []).filter((boss) => !isAiPmc(boss));
}

/** The maps get_map_details can read: every drawn map, the variants that share one's layout, and maps with no drawing yet. */
function mapSources() {
  return [
    ...mapConfigs.map((config) => ({ key: config.key, name: config.name, page: config.key })),
    ...MAP_VARIANTS.map((variant) => ({ key: variant.key, name: variant.name, page: variant.base })),
    ...undrawnMaps.map((map) => ({ key: map.key, name: map.name, page: map.key })),
  ];
}

type ElsewhereRow = {
  map: string;
  mapName: string;
  url: string;
  bossName: string;
  spawnChance: number;
  escorts: number;
  namedEscorts?: string[];
};

/** Where else a boss spawns: each other map (variants included) with the boss, at its best chance there. */
async function bossElsewhere(context: ToolContext, read: Read, gameMode: GameMode, query: string, exceptKey: string) {
  const found: ElsewhereRow[] = [];
  for (const source of mapSources()) {
    if (source.key === exceptKey) continue;
    const details = await read(() => getMapDetails(gameMode, source.key)).catch((error: unknown) => {
      // A map without data is skipped; a cancelled call still stops.
      if (context.signal.aborted) throw error;
      return null;
    });
    for (const boss of bossRows(details)) {
      if (!rowMatches(boss, query)) continue;
      const named = namedEscorts(boss);
      const existing = found.find((row) => row.map === source.key && row.bossName === boss.name);
      if (existing) {
        existing.spawnChance = Math.max(existing.spawnChance, boss.spawnChance);
        existing.escorts = Math.max(existing.escorts, boss.escorts);
        if (named.length && !existing.namedEscorts) existing.namedEscorts = named;
      } else {
        found.push({
          map: source.key,
          mapName: source.name,
          url: `${context.origin}/maps/${source.page}`,
          bossName: boss.name,
          spawnChance: boss.spawnChance,
          escorts: boss.escorts,
          ...(named.length ? { namedEscorts: named } : {}),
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

/** The middle of several points; its height is the average when every point has one. */
function centreOf(points: GamePoint[]): GamePoint {
  const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
  const heights = points.flatMap((point) => (typeof point.y === "number" ? [point.y] : []));
  return {
    x: mean(points.map((point) => point.x)),
    z: mean(points.map((point) => point.z)),
    ...(heights.length === points.length ? { y: mean(heights) } : {}),
  };
}

/**
 * Clearer level names where the drawn map's differ from what players call them: on Interchange
 * the map's "2nd Floor" is the mall's first floor, and its ground level holds the parking garage.
 */
const LEVEL_LABELS: Record<string, Record<string, string>> = {
  interchange: {
    Ground: "Ground / parking garage",
    "2nd Floor": "Mall 1st floor (map: 2nd Floor)",
    "3rd Floor": "Mall 2nd floor (map: 3rd Floor)",
  },
};

function levelLabel(config: MapConfig, level: string) {
  return LEVEL_LABELS[config.key]?.[level] ?? level;
}

/** describePosition, with the level as players name it. */
function placeOf(config: MapConfig, point: GamePoint) {
  const place = describePosition(config, point);
  return { ...place, level: levelLabel(config, place.level) };
}

/** A centre of several points, to the metre, on the level its height puts it. */
function roughPosition(config: MapConfig, point: GamePoint) {
  return { x: Math.round(point.x), z: Math.round(point.z), level: levelLabel(config, floorAt(config, point).name) };
}

/** The levels points with heights are on, as one name ("Mall 1st floor / Mall 2nd floor" when they span two). */
function levelsOf(config: MapConfig, points: GamePoint[]) {
  const ids = new Set(points.map((point) => floorAt(config, point).id));
  return getFloorStack(config)
    .filter((floor) => ids.has(floor.id))
    .reverse()
    .map((floor) => levelLabel(config, floor.name))
    .join(" / ");
}

/** Names for boss zones tarkov.dev leaves as ids, keyed by zone id. */
const ZONE_LABELS: Record<string, string> = {
  ZoneTagilla: "Parking garage below Goshan",
  BotZoneMash_t1: "Engine room",
};

/**
 * A readable zone name: a known label, the translation, or an id spelt out ("2ScavPort29" is
 * "Scav Port") when the translation is only the id.
 */
export function zoneLabel(zoneId: string | null | undefined, name: string) {
  if (zoneId && ZONE_LABELS[zoneId]) return ZONE_LABELS[zoneId];
  const bare = (zoneId ?? "").replace(/^(Bot)?Zone_?/, "");
  if (zoneId && name !== bare && name !== zoneId) return name;
  const words = name
    .replace(/^(Bot)?Zone_?/, "")
    .replace(/_t\d+$/i, "")
    .replace(/^\d+/, "")
    .replace(/\d+$/, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/([0-9])([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  return words || name;
}

/** A spawn point's zone as players would name it, or null for an unnamed one. */
function spawnZone(zoneId: string | null, label?: string | null) {
  const zone = spawnZoneName(zoneId, label);
  return zone === null ? null : zoneLabel(zoneId, zone);
}

/** A spawn trigger as words: "autoId_00000_D2_LEVER" is "D2 lever". */
export function triggerLabel(trigger: string) {
  const words = trigger
    .replace(/^autoId_\d+_/i, "")
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => (/\d/.test(word) ? word.toUpperCase() : word.toLowerCase()));
  const text = words.join(" ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : trigger;
}

/** A spawn time the raid can reach: tarkov.dev uses timers past the raid's end (5902, 9999) as placeholders. */
function spawnTime(boss: MapBoss, raidMinutes: number | null) {
  const seconds = boss.spawnTimeSeconds;
  if (seconds === null) return null;
  const limit = (raidMinutes && raidMinutes > 0 ? raidMinutes : 60) * 60;
  return seconds < limit ? seconds : null;
}

/**
 * Boss spawns, merging identical entries, with coordinates for the locations the map has spawn points
 * for. A map with no drawing (config null) has no levels or place names to give, so its locations are left out.
 */
function describeBosses(config: MapConfig | null, details: MapDetails, only?: string) {
  // A zone's boss spawn points place its bosses best; its other spawn points stand in otherwise.
  const zonePoints = new Map<string, GamePoint[]>();
  const bossPoints = new Map<string, GamePoint[]>();
  for (const spawn of details.spawns) {
    if (!spawn.zoneName) continue;
    const into = spawn.kind === "boss" ? bossPoints : zonePoints;
    into.set(spawn.zoneName, [...(into.get(spawn.zoneName) ?? []), spawn.position]);
  }
  const describe = (boss: MapBoss) => {
    const named = namedEscorts(boss);
    const others = otherEscorts(boss);
    const seconds = spawnTime(boss, details.raidDuration);
    return {
      name: boss.name,
      spawnChance: boss.spawnChance,
      locations: (config ? boss.locations : []).map((location) => {
        const points = bossPoints.get(location.zone) ?? zonePoints.get(location.zone);
        return {
          name: zoneLabel(location.zone, location.name),
          chance: location.chance,
          ...(points && config ? { ...roughPosition(config, centreOf(points)), level: levelsOf(config, points) } : {}),
        };
      }),
      ...(boss.escorts ? { escorts: boss.escorts } : {}),
      ...(named.length ? { namedEscorts: named } : {}),
      ...(boss.escorts && others.length ? { escortNames: others } : {}),
      ...(seconds !== null ? { spawnTimeSeconds: seconds } : {}),
      ...(boss.trigger ? { trigger: triggerLabel(boss.trigger) } : {}),
    };
  };
  const rows = new Map<string, { row: ReturnType<typeof describe>; count: number }>();
  for (const boss of bossRows(details)) {
    if (only && !rowMatches(boss, only)) continue;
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
  for (const boss of bossRows(details)) {
    for (const location of boss.locations) {
      const label = `${boss.name} ${percent(boss.spawnChance * location.chance)}`;
      const list = byZone.get(location.zone) ?? [];
      if (!list.includes(label)) list.push(label);
      byZone.set(location.zone, list);
    }
  }
  return byZone;
}

type BossSearch = { bossElsewhere?: Awaited<ReturnType<typeof bossElsewhere>>; mapBosses?: { name: string; spawnChance: number }[]; note: string };

/** With a boss asked for: where else it spawns, or where it does when it isn't on this map, and the bosses that are. */
async function searchBoss(
  context: ToolContext,
  read: Read,
  gameMode: GameMode,
  details: MapDetails,
  name: string,
  dataKey: string,
  bossQuery: string,
  found: boolean
): Promise<BossSearch> {
  // A boss that doesn't spawn here: where it does, from the data, so nobody guesses from memory.
  if (!found) {
    const elsewhere = await bossElsewhere(context, read, gameMode, bossQuery, dataKey);
    const names = [...new Set(elsewhere.map((row) => row.bossName))];
    const label = names.length === 1 ? names[0] : bossQuery;
    // The bosses that do spawn here, with their real chances, so the answer needn't guess them.
    // One entry per boss, at its best chance, as bossElsewhere gives them.
    const mapBosses: { name: string; spawnChance: number }[] = [];
    for (const row of bossRows(details)) {
      const existing = mapBosses.find((entry) => entry.name === row.name);
      if (existing) existing.spawnChance = Math.max(existing.spawnChance, row.spawnChance);
      else mapBosses.push({ name: row.name, spawnChance: row.spawnChance });
    }
    const here = mapBosses.length
      ? ` Bosses on ${name}: ${mapBosses.map((row) => `${row.name} ${percent(row.spawnChance)}`).join(", ")} (mapBosses; quote only these).`
      : ` No bosses spawn on ${name}.`;
    return {
      bossElsewhere: elsewhere,
      mapBosses: mapBosses.slice(0, MAX_BOSSES),
      note:
        (elsewhere.length
          ? `${label} does not spawn on ${name}. Found on: ${elsewhere
              .map((row) => `${row.mapName} (${names.length > 1 ? `${row.bossName} ` : ""}${percent(row.spawnChance)})`)
              .join(", ")}.`
          : `No boss named "${bossQuery}" spawns on ${name} or any other map in ${gameMode} mode.`) + here,
    };
  }
  // Found by an escort's name or an alias: say whose group it is.
  const names = [...new Set(bossRows(details).filter((boss) => rowMatches(boss, bossQuery)).map((row) => row.name))];
  const matched = names.some((bossName) => bossKey(bossName) === bossKey(bossQuery)) ? "" : `"${bossQuery}" matched ${names.join(", ")} on ${name}. `;
  // The other maps too, at this mode's chances, so "where do the Goons spawn" takes one call.
  const elsewhere = await bossElsewhere(context, read, gameMode, bossQuery, dataKey);
  return {
    bossElsewhere: elsewhere,
    note:
      matched +
      (elsewhere.length
        ? `Also on: ${elsewhere.map((row) => `${row.mapName} (${names.length > 1 || row.bossName !== names[0] ? `${row.bossName} ` : ""}${percent(row.spawnChance)})`).join(", ")}.`
        : `No other map has ${names.join(", ")} in ${gameMode} mode.`),
  };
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
  const undrawn = findUndrawnMap(map);
  if (undrawn) return describeUndrawnMap(context, read, undrawn, { sections, lootContainerTypes, boss, gameMode });
  const { config, dataKey, name, variant } = resolveMapData(map);
  const loaded = await read(() => getMapDetails(gameMode, dataKey));
  if (!loaded) throw new InputError(`tarkov.dev has no data for ${name} in ${gameMode} mode.`);
  // A variant's data is laid out on its base map, which is what the map helpers look up by key.
  const details: MapDetails = variant ? { ...loaded, key: config.key } : loaded;
  const wanted = new Set<Section>(sections ?? DEFAULT_SECTIONS);
  // A filter asks for its section.
  if (spawnKinds.length > 0) wanted.add("spawns");
  if (lockKeys.length > 0) wanted.add("locks");
  if (lootContainerTypes.length > 0) wanted.add("lootContainers");
  const bossQuery = boss?.trim() || undefined;
  if (bossQuery) wanted.add("bosses");
  const bosses = wanted.has("bosses") ? describeBosses(config, details, bossQuery) : undefined;
  const bossSearch = bosses && bossQuery ? await searchBoss(context, read, gameMode, details, name, dataKey, bossQuery, bosses.length > 0) : null;

  const disabledNames = wanted.has("extracts") ? [...new Set((details.disabledExtracts ?? []).map((extract) => extract.name))] : [];
  const disabledNote = disabledNames.length ? `Co-op extracts are disabled in Seasonal, so these can't be used: ${disabledNames.join(", ")}.` : null;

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
    name,
    // A variant (Night Factory) has its own data on its base map's layout and page.
    ...(variant ? { variantOf: config.name } : {}),
    url: `${context.origin}/maps/${config.key}`,
    players: details.players,
    raidDurationMinutes: details.raidDuration,
    levels: getFloorStack(config).map((floor) => levelLabel(config, floor.name)),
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
            ...requiresItem(extract),
            ...namedSwitches(details, extract.name),
            ...placeOf(config, extract.position),
          })),
        }
      : {}),
    ...(wanted.has("transits")
      ? { transits: details.transits.map((transit) => ({ name: transit.description, ...placeOf(config, transit.position) })) }
      : {}),
    ...(bosses ? { bosses } : {}),
    ...(bossSearch ?? {}),
    ...(disabledNote ? { note: bossSearch ? `${bossSearch.note} ${disabledNote}` : disabledNote } : {}),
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
            const named = { ...zone, zone: zone.zone === null ? null : zoneLabel(zoneId, zone.zone), level: levelLabel(config, zone.level) };
            return bosses ? { ...named, bosses } : named;
          }),
        }
      : {}),
    ...(wanted.has("spawns")
      ? {
          spawnTotal: spawns.length,
          spawns: spawnPage.items.map((spawn) => ({
            kind: spawn.kind,
            zone: spawnZone(spawn.zoneName, spawn.zoneLabel),
            ...placeOf(config, spawn.position),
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
            ...placeOf(config, lock.position),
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
              ...placeOf(config, entry.position),
            };
          }),
        }
      : {}),
    ...(wanted.has("stationaryWeapons")
      ? {
          stationaryWeapons: details.stationaryWeapons.map((weapon) => ({
            name: weapon.name,
            ...placeOf(config, weapon.position),
          })),
        }
      : {}),
    ...(wanted.has("lootContainers")
      ? {
          lootContainerTotal: loot.length,
          lootContainers: lootPage.items.map((container) => ({
            type: container.typeName,
            ...placeOf(config, container.position),
          })),
          nextLootOffset: lootPage.nextOffset,
          stashSummary: stashSummary(details),
          ...(lootContainerTypes.length ? { lootClusters: filteredClusters(details, lootContainerTypes) } : {}),
        }
      : {}),
  };
}

/**
 * A map with raid data but no drawing yet (End of the Line): its facts, bosses, and the extracts,
 * transits and locks tarkov.dev lists, with nothing that needs a position on a map. Loot containers have
 * nothing but a type without one, so they come as a count of each. Its zone ids are no place names, so none are made up. The note says what tarkov.dev hasn't published, from the data.
 */
async function describeUndrawnMap(
  context: ToolContext,
  read: Read,
  map: UndrawnMap,
  { sections, lootContainerTypes = [], boss, gameMode }: Pick<MapQuery, "sections" | "lootContainerTypes" | "boss" | "gameMode">
) {
  const details = await read(() => getMapDetails(gameMode, map.key));
  if (!details) throw new InputError(`tarkov.dev has no data for ${map.name} in ${gameMode} mode.`);
  const bossQuery = boss?.trim() || undefined;
  const wantsBosses = Boolean(bossQuery) || (sections ?? DEFAULT_SECTIONS).includes("bosses");
  const bosses = wantsBosses ? describeBosses(null, details, bossQuery) : undefined;
  const bossSearch = bosses && bossQuery ? await searchBoss(context, read, gameMode, details, map.name, map.key, bossQuery, bosses.length > 0) : null;
  const accessKeys = (details.accessKeys ?? []).map((key) => ({
    name: key.name,
    url: key.normalizedName ? `${context.origin}/item/${key.normalizedName}` : null,
  }));
  const wanted = new Set<Section>(sections ?? DEFAULT_SECTIONS);
  if (lootContainerTypes.length > 0) wanted.add("lootContainers");
  // With no clusters to fall back on, a class ("stash") or a plural ("safes") names its types here too.
  const lootTypeIds = new Set(resolveLootTypes(details, lootContainerTypes).typeIds);
  const loot = details.lootContainers.filter((container) => matchesAny(container.typeName, lootContainerTypes) || lootTypeIds.has(container.typeId));
  const drawnNote = `${map.name} has no drawn map yet: ${undrawnMapCoverageText(map.name, undrawnMapCoverage(details))}. Without a drawing nothing has a place or level, its spawn zones have no names, and plans can't be drawn on it.${
    map.floorPlan
      ? ` Its page shows the game's own floor plan picture as a stopgap: rooms only, not an interactive map, so it gives no positions either.`
      : ""
  }`;
  return {
    gameMode,
    key: map.key,
    name: map.name,
    url: `${context.origin}/maps/${map.key}`,
    drawnMap: false,
    players: details.players,
    raidDurationMinutes: details.raidDuration,
    levels: [],
    layers: [],
    ...(accessKeys.length ? { accessKeys } : {}),
    ...(details.wiki ? { wiki: details.wiki } : {}),
    ...(wanted.has("extracts") && details.extracts.length
      ? {
          extracts: details.extracts.map((extract) => ({
            name: extract.name,
            faction: extract.faction,
            ...knownAvailability(map.key, extract),
            ...requiresItem(extract),
          })),
        }
      : {}),
    ...(wanted.has("transits") && details.transits.length
      ? { transits: details.transits.map((transit) => ({ name: transit.description })) }
      : {}),
    ...(wanted.has("locks") && details.locks.length
      ? {
          lockTotal: details.locks.length,
          locks: details.locks.map((lock) => ({
            type: lock.lockType,
            key: lock.keyName,
            keyUrl: lock.keyNormalizedName ? `${context.origin}/item/${lock.keyNormalizedName}` : null,
            needsPower: lock.needsPower,
          })),
        }
      : {}),
    ...(wanted.has("lootContainers") && details.lootContainers.length
      ? { lootContainerTotal: loot.length, lootContainers: countLootContainers(loot).map(({ name, count }) => ({ type: name, count })) }
      : {}),
    ...(bosses ? { bosses } : {}),
    ...(bossSearch ?? {}),
    note: bossSearch ? `${bossSearch.note} ${drawnNote}` : drawnNote,
  };
}

/** The item an extract takes, as "Povodyr's map" or "7,000 Roubles". */
function requiresItem(extract: MapDetails["extracts"][number]) {
  const item = extract.transferItem;
  if (!item) return {};
  return { requiresItem: item.count > 1 ? `${item.count.toLocaleString("en-US")} ${item.name}` : item.name };
}

/**
 * On a map with no drawing, only what is known of an extract: a curated rule, or a requirement its
 * data shows (an item to hand over). An extract whose data lists no requirement isn't "always" open
 * there, as nothing says so, so it gets no availability.
 */
function knownAvailability(mapKey: string, extract: MapDetails["extracts"][number]) {
  if (extract.faction === "scav") return {};
  const rule = extractAvailability(mapKey, extract);
  if (rule.source === "inferred" && rule.availability === "always") return {};
  return { availability: rule.availability, ...(rule.requires?.length ? { requires: rule.requires } : {}) };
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
    if (group.points.length === 1) return { name: group.name, ...placeOf(config, group.points[0]) };
    return { name: group.name, count: group.points.length, ...roughPosition(config, centreOf(group.points)) };
  });
}
