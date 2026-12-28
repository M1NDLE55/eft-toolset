import type {
  RawBarter,
  RawCategory,
  RawContainedItem,
  RawCraft,
  RawHideoutStation,
  RawItem,
  RawItemProperties,
  RawMap,
  RawNamedEntity,
  RawPosition,
  RawSlot,
  RawTask,
  RawTaskObjective,
  RawTaskRewards,
  RawTraderOffer,
  Resource,
} from "./tarkov-server";
import type { RawSeasonPerk } from "../season/season";

// The shape checks a tarkov.dev dataset passes where it enters: each tarkov.dev response (the
// adapter's own requests and the refresher's), and each copy the deployment snapshot is built from.
// The snapshot build (scripts/build-tarkov-snapshot.mjs) imports this file directly, so it has no
// runtime imports. A copy that passed is stamped with a hash of this file (validation-stamp.ts), and
// the adapter doesn't check a copy with the current stamp again; any change here changes the stamp.

const MAX_RESOURCE_RECORDS = 100_000;
const MAX_NESTED_ENTRIES = 20_000;
const MAX_STRING_LENGTH = 10_000;
export const MAX_OBJECTIVE_NODES = 10_000;

export function validateResourceData(resource: Resource, data: unknown): boolean {
  switch (resource) {
    case "items":
      return (
        isRecord(data) &&
        optionalDictionary(data.items, isRawItem) &&
        optionalDictionary(data.itemCategories, isRawCategory) &&
        optionalDictionary(data.handbookCategories, isRawCategory) &&
        optional(data.fleaMarket, (value) =>
          isRecord(value) &&
          optionalFiniteNumber(value.sellOfferFeeRate) &&
          optionalFiniteNumber(value.sellRequirementFeeRate)
        )
      );
    case "tasks":
      return (
        isRecord(data) &&
        optionalDictionary(data.tasks, isRawTask) &&
        optionalDictionary(data.questItems, (item) =>
          isRecord(item) && [item.name, item.shortName, item.gridImageLink].every(optionalShortString)
        ) &&
        optionalArray(data.prestige, (entry) =>
          isRecord(entry) && optionalShortString(entry.id) && optionalFiniteNumber(entry.prestigeLevel)
        )
      );
    case "maps":
      return (
        isRecord(data) &&
        optionalDictionary(data.maps, isRawMap) &&
        optionalDictionary(data.lootContainers, isRawNamedEntity) &&
        optionalDictionary(data.stationaryWeapons, isRawNamedEntity) &&
        optional(data.mobs, isRecord)
      );
    case "barters":
      return boundedArray(data, isRawBarter, MAX_RESOURCE_RECORDS);
    case "crafts":
      return boundedArray(data, isRawCraft, MAX_RESOURCE_RECORDS);
    case "traders":
      return dictionary(data, isRawNamedEntity);
    case "hideout":
      return dictionary(data, isRawHideoutStation);
    case "season":
      return (
        isRecord(data) &&
        [data.id, data.name, data.imageLink].every(optionalShortString) &&
        [data.start, data.end].every(optionalFiniteNumber) &&
        optional(data.perks, (perks) =>
          isRecord(perks) &&
          optionalArray(perks.common, isRawSeasonPerk) &&
          optionalArray(perks.personal, isRawSeasonPerk)
        )
      );
    case "season_en":
    case "items_en":
    case "tasks_en":
    case "traders_en":
    case "hideout_en":
    case "maps_en":
      return dictionary(data, isShortString);
  }
}

function isRawItem(value: unknown): value is RawItem {
  if (!isRecord(value)) return false;
  const stringFields = [
    value.id,
    value.normalizedName,
    value.name,
    value.shortName,
    value.gridImageLink,
    value.wikiLink,
    value.description,
  ];
  const numberFields = [
    value.fleaMarketFee,
    value.minLevelForFlea,
    value.width,
    value.height,
    value.weight,
    value.basePrice,
    value.lastLowPrice,
    value.avg24hPrice,
    value.low24hPrice,
    value.high24hPrice,
    value.lastOfferCount,
    value.stackMaxSize,
    value.changeLast48hPercent,
  ];
  return (
    stringFields.every(optionalShortString) &&
    numberFields.every(optionalFiniteNumber) &&
    optionalStringArray(value.types) &&
    optionalStringArray(value.categories) &&
    optionalStringArray(value.handbookCategories) &&
    optionalArray(value.buyFromTrader, isRawTraderOffer) &&
    optionalArray(value.sellToTrader, isRawTraderOffer) &&
    optionalStringArray(value.conflictingItems) &&
    optionalStringArray(value.conflictingSlotIds) &&
    optional(value.properties, isRawItemProperties) &&
    optionalArray(value.containsItems, isRawContainedItem)
  );
}

function isRawItemProperties(value: unknown): value is RawItemProperties {
  if (!isRecord(value)) return false;
  return (
    [
      value.propertiesType,
      value.caliber,
      value.defaultAmmo,
      value.defaultPreset,
      value.baseItem,
    ].every(optionalShortString) &&
    [
      value.ergonomics,
      value.defaultWidth,
      value.defaultHeight,
      value.recoilModifier,
      value.recoilVertical,
      value.recoilHorizontal,
      value.fireRate,
      value.damage,
      value.armorDamage,
      value.penetrationPower,
      value.fragmentationChance,
      value.projectileCount,
      value.initialSpeed,
      value.accuracyModifier,
      value.capacity,
    ].every(optionalFiniteNumber) &&
    optionalStringArray(value.fireModes) &&
    optionalStringArray(value.presets) &&
    optionalStringArray(value.allowedAmmo) &&
    optionalArray(value.slots, isRawSlot)
  );
}

function isRawSlot(value: unknown): value is RawSlot {
  if (!isRecord(value)) return false;
  return (
    [value.id, value.name, value.nameId].every(optionalShortString) &&
    optionalBoolean(value.required) &&
    optional(value.filters, (filters) =>
      isRecord(filters) && optionalStringArray(filters.allowedItems)
    )
  );
}

function isRawTraderOffer(value: unknown): value is RawTraderOffer {
  return (
    isRecord(value) &&
    optionalShortString(value.trader) &&
    optionalFiniteNumber(value.priceRUB) &&
    optionalFiniteNumber(value.minTraderLevel) &&
    optionalShortString(value.taskUnlock)
  );
}

function isRawContainedItem(value: unknown): value is RawContainedItem {
  return (
    isRecord(value) &&
    optionalShortString(value.item) &&
    optionalFiniteNumber(value.count) &&
    optional(value.attributes, (attributes) => isRecord(attributes) && optionalBoolean(attributes.tool))
  );
}

function isRawTask(value: unknown): value is RawTask {
  return (
    isRecord(value) &&
    [value.id, value.name, value.normalizedName, value.wikiLink, value.trader, value.factionName].every(
      optionalShortString
    ) &&
    optionalFiniteNumber(value.minPlayerLevel) &&
    optionalArray(value.objectives, isRawTaskObjective) &&
    optionalArray(value.taskRequirements, (requirement) =>
      isRecord(requirement) && optionalShortString(requirement.task) && optionalStringArray(requirement.status)
    ) &&
    optionalArray(value.traderRequirements, (requirement) =>
      isRecord(requirement) &&
      [requirement.trader, requirement.requirementType, requirement.compareMethod].every(optionalShortString) &&
      optionalFiniteNumber(requirement.value)
    ) &&
    optionalFiniteNumber(value.experience) &&
    [value.kappaRequired, value.lightkeeperRequired, value.restartable].every(optionalBoolean) &&
    [value.taskImageLink, value.map, value.requiredPrestige].every(optionalShortString) &&
    optionalArray(value.neededKeys, (entry) =>
      isRecord(entry) && optionalShortString(entry.map) && optionalStringArray(entry.keys)
    ) &&
    optionalArray(value.failConditions, isRawTaskObjective) &&
    optional(value.startRewards, isRawTaskRewards) &&
    optional(value.finishRewards, isRawTaskRewards)
  );
}

function isRawTaskRewards(value: unknown): value is RawTaskRewards {
  return (
    isRecord(value) &&
    optionalArray(value.traderStanding, (entry) =>
      isRecord(entry) && optionalShortString(entry.trader) && optionalFiniteNumber(entry.standing)
    ) &&
    optionalArray(value.items, isRawContainedItem) &&
    optionalArray(value.offerUnlock, (entry) =>
      isRecord(entry) && [entry.trader, entry.item].every(optionalShortString) && optionalFiniteNumber(entry.level)
    ) &&
    optionalArray(value.skillLevelReward, (entry) =>
      isRecord(entry) && optionalShortString(entry.skill) && optionalFiniteNumber(entry.level)
    ) &&
    optionalStringArray(value.traderUnlock) &&
    optionalArray(value.craftUnlock, (entry) =>
      isRecord(entry) &&
      [entry.station, entry.item].every(optionalShortString) &&
      [entry.level, entry.count].every(optionalFiniteNumber)
    )
  );
}

function isRawTaskObjective(value: unknown): value is RawTaskObjective {
  if (!isRecord(value)) return false;
  return (
    [value.id, value.description, value.type, value.item, value.markerItem, value.questItem, value.task].every(
      optionalShortString
    ) &&
    optionalFiniteNumber(value.count) &&
    optionalBoolean(value.foundInRaid) &&
    optionalBoolean(value.optional) &&
    optionalStringArray(value.items) &&
    optionalStringArray(value.maps) &&
    optionalStringArray(value.useAny) &&
    optionalStringArray(value.status) &&
    optionalArray(value.requiredKeys, (group) => boundedArray(group, isShortString, MAX_NESTED_ENTRIES)) &&
    [
      value.containsAll,
      value.containsOne,
      value.wearing,
      value.usingWeapon,
      value.usingWeaponMods,
      value.notWearing,
    ].every((entry) => optional(entry, isBoundedJsonTree))
  );
}

function isRawBarter(value: unknown): value is RawBarter {
  return (
    isRecord(value) &&
    optionalShortString(value.trader) &&
    optionalShortString(value.taskUnlock) &&
    optionalFiniteNumber(value.minTraderLevel) &&
    optionalArray(value.requiredItems, isRawContainedItem) &&
    optional(value.offeredItem, isRawContainedItem)
  );
}

function isRawCraft(value: unknown): value is RawCraft {
  return (
    isRecord(value) &&
    optionalShortString(value.station) &&
    optionalShortString(value.taskUnlock) &&
    optionalFiniteNumber(value.level) &&
    optionalArray(value.requiredItems, isRawContainedItem) &&
    optional(value.productItem, isRawContainedItem)
  );
}

function isRawCategory(value: unknown): value is RawCategory {
  return (
    isRecord(value) &&
    [value.name, value.normalizedName, value.parent].every(optionalShortString)
  );
}

function isRawNamedEntity(value: unknown): value is RawNamedEntity {
  return (
    isRecord(value) &&
    [value.id, value.name, value.normalizedName].every(optionalShortString)
  );
}

function isRawSeasonPerk(value: unknown): value is RawSeasonPerk {
  return (
    isRecord(value) &&
    isShortString(value.id) &&
    [value.name, value.description, value.imageLink].every(optionalShortString) &&
    optionalFiniteNumber(value.points) &&
    optionalStringArray(value.exclusiveToPerks)
  );
}

function isRawHideoutStation(value: unknown): value is RawHideoutStation {
  return (
    isRawNamedEntity(value) &&
    optionalArray((value as Record<string, unknown>).levels, (level) =>
      isRecord(level) &&
      optionalFiniteNumber(level.level) &&
      optionalArray(level.itemRequirements, (requirement) =>
        isRecord(requirement) &&
        optionalShortString(requirement.item) &&
        optionalFiniteNumber(requirement.count) &&
        optional(requirement.attributes, (attributes) =>
          isRecord(attributes) && optionalBoolean(attributes.foundInRaid)
        )
      ) &&
      optionalArray(level.bonuses, (bonus) =>
        isRecord(bonus) &&
        optionalShortString(bonus.type) &&
        optionalFiniteNumber(bonus.value) &&
        optionalStringArray(bonus.slotItems)
      )
    )
  );
}

function isRawMap(value: unknown): value is RawMap {
  if (!isRecord(value)) return false;
  return (
    [value.normalizedName, value.name, value.players].every(optionalShortString) &&
    optionalFiniteNumber(value.raidDuration) &&
    optionalArray(value.extracts, (entry) =>
      isRecord(entry) &&
      [entry.id, entry.name, entry.faction].every(optionalShortString) &&
      optional(entry.position, isPosition) &&
      optionalArray(entry.outline, isOutlinePoint) &&
      optionalFiniteNumber(entry.top) &&
      optionalFiniteNumber(entry.bottom) &&
      optional(entry.transferItem, isRecord)
    ) &&
    optionalArray(value.transits, (entry) =>
      isRecord(entry) &&
      [entry.id, entry.description, entry.conditions].every(optionalShortString) &&
      optional(entry.position, isPosition) &&
      optionalArray(entry.outline, isOutlinePoint) &&
      optionalFiniteNumber(entry.top) &&
      optionalFiniteNumber(entry.bottom)
    ) &&
    optionalArray(value.spawns, (entry) =>
      isRecord(entry) &&
      optionalShortString(entry.zoneName) &&
      optional(entry.position, isPosition) &&
      optionalStringArray(entry.sides) &&
      optionalStringArray(entry.categories)
    ) &&
    optionalArray(value.locks, (entry) =>
      isRecord(entry) &&
      [entry.lockType, entry.key].every(optionalShortString) &&
      optionalBoolean(entry.needsPower) &&
      optional(entry.position, isPosition)
    ) &&
    optionalArray(value.hazards, (entry) =>
      isRecord(entry) &&
      [entry.name, entry.hazardType].every(optionalShortString) &&
      optional(entry.position, isPosition) &&
      optionalArray(entry.outline, isOutlinePoint) &&
      optionalFiniteNumber(entry.top) &&
      optionalFiniteNumber(entry.bottom)
    ) &&
    optionalArray(value.lootContainers, (entry) =>
      isRecord(entry) &&
      optional(entry.position, isPosition) &&
      optionalShortString(entry.lootContainer)
    ) &&
    optionalArray(value.switches, (entry) =>
      isRecord(entry) &&
      [entry.id, entry.name].every(optionalShortString) &&
      optional(entry.position, isPosition)
    ) &&
    optionalArray(value.stationaryWeapons, (entry) =>
      isRecord(entry) &&
      optional(entry.position, isPosition) &&
      optionalShortString(entry.stationaryWeapon)
    ) &&
    optionalArray(value.bosses, isRecord)
  );
}

function isPosition(value: unknown): value is RawPosition {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    typeof value.z === "number" &&
    Number.isFinite(value.z)
  );
}

function isOutlinePoint(value: unknown): value is { x: number; z: number } {
  return (
    isRecord(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.z === "number" &&
    Number.isFinite(value.z)
  );
}

function isBoundedJsonTree(value: unknown): boolean {
  const pending = [value];
  let nodes = 0;
  while (pending.length > 0) {
    const current = pending.pop();
    nodes += 1;
    if (nodes > MAX_OBJECTIVE_NODES) return false;
    if (typeof current === "string" && !isShortString(current)) return false;
    if (typeof current === "number" && !Number.isFinite(current)) return false;
    if (Array.isArray(current)) {
      if (current.length > MAX_NESTED_ENTRIES) return false;
      pending.push(...current);
    } else if (isRecord(current)) {
      const entries = Object.entries(current);
      if (entries.length > MAX_NESTED_ENTRIES) return false;
      for (const [key, entry] of entries) {
        if (!isShortString(key)) return false;
        pending.push(entry);
      }
    } else if (
      current !== null &&
      current !== undefined &&
      typeof current !== "string" &&
      typeof current !== "number" &&
      typeof current !== "boolean"
    ) {
      return false;
    }
  }
  return true;
}

function optional<T>(value: unknown, predicate: (value: unknown) => value is T): value is T | null | undefined;
function optional(value: unknown, predicate: (value: unknown) => boolean): boolean;
function optional(value: unknown, predicate: (value: unknown) => boolean) {
  return value === null || value === undefined || predicate(value);
}

function optionalArray<T>(
  value: unknown,
  predicate: (entry: unknown) => entry is T
): value is T[] | null | undefined;
function optionalArray(value: unknown, predicate: (entry: unknown) => boolean): boolean;
function optionalArray(value: unknown, predicate: (entry: unknown) => boolean) {
  return optional(value, (entry) => boundedArray(entry, predicate, MAX_NESTED_ENTRIES));
}

function boundedArray(
  value: unknown,
  predicate: (entry: unknown) => boolean,
  maxEntries: number
): value is unknown[] {
  return Array.isArray(value) && value.length <= maxEntries && value.every(predicate);
}

function dictionary(
  value: unknown,
  predicate: (entry: unknown) => boolean
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= MAX_RESOURCE_RECORDS &&
    entries.every(([key, entry]) => isShortString(key) && predicate(entry))
  );
}

function optionalDictionary(
  value: unknown,
  predicate: (entry: unknown) => boolean
): boolean {
  return optional(value, (entry) => dictionary(entry, predicate));
}

function optionalStringArray(value: unknown): boolean {
  return optionalArray(value, isShortString);
}

export function isShortString(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_STRING_LENGTH;
}

function optionalShortString(value: unknown): boolean {
  return optional(value, isShortString);
}

function optionalBoolean(value: unknown): boolean {
  return optional(value, (entry): entry is boolean => typeof entry === "boolean");
}

function optionalFiniteNumber(value: unknown): boolean {
  return optional(value, (entry): entry is number =>
    typeof entry === "number" && Number.isFinite(entry)
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
