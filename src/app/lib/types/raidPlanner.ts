import type { GamePoint } from "@/app/lib/maps/types";

export type ExtractFaction = "pmc" | "scav" | "shared";

export type SpawnKind = "pmc" | "scav" | "sniper" | "boss" | "raider";

export interface MapExtract {
  id: string;
  name: string;
  faction: ExtractFaction;
  position: Required<GamePoint>;
  outline: GamePoint[];
  top: number | null;
  bottom: number | null;
  /** Item handed over to use the extract, such as roubles for a car extract. */
  transferItem?: { name: string; count: number; normalizedName?: string | null } | null;
}

export interface MapTransit {
  id: string;
  description: string;
  position: Required<GamePoint>;
  /** The transit zone, when tarkov.dev has one. */
  outline?: GamePoint[];
  top?: number | null;
  bottom?: number | null;
  /** What using the transit needs, such as a keycard or a time window. */
  conditions?: string | null;
}

export interface MapSpawn {
  zoneName: string | null;
  /** tarkov.dev's English name for the zone, when it has one (for example "Stronghold"). */
  zoneLabel?: string | null;
  kind: SpawnKind;
  position: Required<GamePoint>;
  /** Who spawns here, when the point is known to be theirs (Season 2's UN troops). Absent in older cached data. */
  mobs?: string[];
}

export interface MapLock {
  lockType: string;
  needsPower: boolean;
  position: Required<GamePoint>;
  keyName: string | null;
  keyNormalizedName?: string | null;
}

export interface MapHazard {
  name: string;
  /** tarkov.dev's kind of hazard: "minefield", "sniper" or "hazard". */
  hazardType?: string | null;
  position: Required<GamePoint>;
  outline: GamePoint[];
  top: number | null;
  bottom: number | null;
}

export interface MapLootContainer {
  typeId: string;
  typeName: string;
  position: Required<GamePoint>;
}

export interface MapSwitch {
  id: string;
  name: string | null;
  position: Required<GamePoint>;
  /** Switches this one acts on, such as a power switch that unlocks a door switch ("Unlock"). */
  activates?: { operation: string; switchId: string }[];
  /** The switch that enables this one. */
  activatedBy?: string;
}

export interface MapStationaryWeapon {
  name: string;
  position: Required<GamePoint>;
}

export interface MapBoss {
  name: string;
  /** 0 to 1. */
  spawnChance: number;
  /** zone is the game's zone id, matching MapSpawn.zoneName. */
  locations: { zone: string; name: string; chance: number }[];
  /** Largest escort group that can come with the boss. */
  escorts: number;
  /** Who the escorts are (tarkov.dev mob id and readable name), when the boss has any. */
  escortKinds?: { mob: string; name: string }[];
  /** Seconds into the raid when the boss spawns, or null for the raid start. */
  spawnTimeSeconds: number | null;
  /** The game's trigger id when the spawn waits for an event, such as a switch. */
  trigger: string | null;
}

export interface MapDetails {
  key: string;
  /**
   * tarkov.dev's rotation from game coordinates to compass directions, in degrees: 180 means game -z
   * is north and game -x is east. Absent in older cached data; compass.ts falls back to the map's
   * display rotation.
   */
  coordinateToCardinalRotation?: number | null;
  players: string | null;
  raidDuration: number | null;
  /** The map's page on the community wiki. Absent in older cached data. */
  wiki?: string | null;
  /** Keys needed to enter the map, such as End of the Line's Tunnel map. Absent in older cached data. */
  accessKeys?: { name: string; normalizedName: string | null }[];
  extracts: MapExtract[];
  /** Extracts tarkov.dev lists that the current season has turned off (co-op ones), so they aren't in extracts. */
  disabledExtracts?: Pick<MapExtract, "name" | "faction" | "position">[];
  transits: MapTransit[];
  spawns: MapSpawn[];
  locks: MapLock[];
  hazards: MapHazard[];
  lootContainers: MapLootContainer[];
  switches: MapSwitch[];
  stationaryWeapons: MapStationaryWeapon[];
  bosses?: MapBoss[];
}
