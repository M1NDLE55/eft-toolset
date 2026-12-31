import type {
  AmmoItemData,
  BuildItemData,
  BuildNode,
  GunListItem,
  ModSlotDef,
  PresetContents,
} from "@/app/lib/types/gunBuilder";
import type { CatalogItem } from "@/app/lib/cache/types";
import type { GameMode } from "@/components/game-mode/mode";
import { InputError } from "@/app/lib/input-error";
import { indexItems, matchItemReference, rejectionOf, type CatalogIndex, type MatchOptions } from "@/app/lib/search/item-reference";
import type { FuzzyBudget } from "@/app/lib/search/filter-catalog";
import { matchWeapon, weaponsDescribed, weaponsNear, weaponsStarting } from "@/app/lib/search/weapon-reference";
import { normalizeText } from "@/app/lib/search/normalize-text";
import { ammoFits, ammoOptions } from "./ammo";
import { slotKey } from "./compare";
import { reconstructPresetTree } from "./presets";
import { parseSharedBuildInput, ShareImportError } from "./share-import";
import { isDetailed } from "./stats";
import { conflictReason, installedOutside } from "./conflicts";
import { attachMod, carryOverChildren, childAt } from "./tree";

export type PartLookup = ReadonlyMap<string, BuildItemData>;

/** The data needed to turn a build description into a tree. Loaders fetch on demand. */
export interface BuildSource {
  gameMode: GameMode;
  lookup: PartLookup;
  guns: readonly GunListItem[];
  loadPreset(id: string): Promise<PresetContents | null>;
  loadAmmo(ids: readonly string[]): Promise<AmmoItemData[]>;
  /** Bounds typo matching across every name resolved in one request. */
  budget?: FuzzyBudget;
}

/** A part to install: the slot path from the weapon down, and a part id or name. */
interface PartInput {
  slotPath: readonly string[];
  item: string;
}

/** A build given as a share link, or a weapon with an optional preset and parts. */
export interface BuildInput {
  shareLink?: string;
  weapon?: string;
  preset?: string;
  parts?: readonly PartInput[];
  ammo?: string;
  name?: string;
}

export interface ResolvedBuild {
  name: string;
  weaponId: string;
  root: BuildNode;
  ammoId: string | null;
  warnings: string[];
}

export class AmbiguousReferenceError extends InputError {
  constructor(
    message: string,
    /** The names the reference matched equally well. */
    readonly candidates: readonly string[]
  ) {
    super(message, undefined, { reason: "ambiguous", offered: candidates.length });
  }
}

/** Weapons named when a reference describes many; the rest are found by narrowing it. */
const MAX_DESCRIBED = 8;

export const ambiguousReference = (reference: string, plural: string, candidates: readonly string[]) =>
  new AmbiguousReferenceError(`"${reference}" matches several ${plural}: ${candidates.join("; ")}. Use a full name or id.`, candidates);

export function asCatalog(items: readonly { id: string; name: string; shortName: string | null }[]): CatalogItem[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    shortName: item.shortName,
    normalizedName: null,
    gridImageLink: null,
  }));
}

const candidateIndexes = new WeakMap<readonly object[], CatalogIndex>();

/** The name index of a candidate list, built once per list. */
function candidateIndex(candidates: readonly { id: string; name: string; shortName: string | null }[]) {
  let index = candidateIndexes.get(candidates);
  if (!index) {
    index = indexItems(asCatalog(candidates));
    candidateIndexes.set(candidates, index);
  }
  return index;
}

/**
 * Picks a candidate the way item names resolve everywhere else (matchItemReference): id,
 * exact name, unique short name, then search with typo tolerance. A name several candidates
 * share equally is ambiguous and throws with the candidates instead of taking the first.
 * Inexact matches add a note saying what was assumed.
 */
function pickByReference<T extends { id: string; name: string; shortName: string | null }>(
  candidates: readonly T[],
  reference: string,
  noun: string,
  notes?: string[],
  plural = `${noun}s`,
  budget?: FuzzyBudget,
  typesOf?: MatchOptions["typesOf"]
): T {
  const match = matchItemReference(candidateIndex(candidates), reference, { budget, typesOf });
  if (match.status === "ambiguous") {
    throw ambiguousReference(reference, plural, match.candidates);
  }
  if (match.status === "none") {
    throw new InputError(
      `No ${noun} matches "${reference}".${match.suggestions.length ? ` Did you mean: ${match.suggestions.join("; ")}?` : ""}`,
      undefined,
      rejectionOf(match)
    );
  }
  const picked = candidates.find((candidate) => candidate.id === match.item.id)!;
  if (notes && (match.matchedBy === "search" || match.matchedBy === "fuzzy" || match.assumed)) {
    notes.push(
      match.assumed ??
        `"${reference}" was read as ${picked.name}${match.matchedBy === "fuzzy" ? " (closest spelling)" : " (best search match)"}.`
    );
  }
  return picked;
}

/** Every candidate for a build's weapon is a weapon, so its name is read as one (see weaponNamed). */
const WEAPON_TYPES = ["gun"] as const;
const weaponTypes = () => WEAPON_TYPES;

/** What a caller can do about a weapon nothing resembles: it may not be in the game, and a class lists what is. */
const NO_WEAPON_HELP = 'The game may not have it. A calibre and class, such as "5.56x45 assault rifle", lists the weapons it does have.';

/** pickByReference among the weapons. A name that is no weapon's offers those its words come close to, or says how to find one. */
function pickWeapon(source: Pick<BuildSource, "guns" | "budget">, weapons: readonly CatalogItem[], reference: string, notes?: string[]) {
  try {
    return pickByReference(source.guns, reference, "weapon", notes, undefined, source.budget, weaponTypes);
  } catch (error) {
    if (!(error instanceof InputError) || error.rejection?.reason !== "not_found") throw error;
    const near = weaponsNear(weapons, reference).slice(0, MAX_DESCRIBED).map((weapon) => weapon.name);
    if (near.length) {
      throw new InputError(`No weapon matches "${reference}". Did you mean: ${near.join("; ")}?`, undefined, { reason: "not_found", offered: near.length });
    }
    if (error.rejection.offered) throw error;
    throw new InputError(`${error.message} ${NO_WEAPON_HELP}`, undefined, error.rejection);
  }
}

export function resolveWeapon(
  source: Pick<BuildSource, "guns" | "lookup" | "budget">,
  reference: string,
  notes?: string[]
): BuildItemData {
  const index = candidateIndex(source.guns);
  const name = normalizeText(reference);
  const isExact = index.byId.has(reference.trim()) || index.byName.has(name) || index.byShortName.has(name);
  const described = isExact ? [] : weaponsDescribed(index.items, reference);
  if (described.length) throw ambiguousReference(reference, "weapons", described.slice(0, MAX_DESCRIBED).map((weapon) => weapon.name));
  const gun = pickWeapon(source, index.items, reference, notes);
  const item = source.lookup.get(gun.id);
  if (!isDetailed(item)) throw new InputError(`Weapon data for ${gun.name} is unavailable.`);
  return item;
}

/**
 * Every weapon an ambiguous reference could mean, for narrowing by price: all it fits as a model (the
 * error lists only the first few candidates), and all whose model it starts ("AK" for the AKS-74U).
 */
export function weaponsFitting(guns: BuildSource["guns"], reference: string, candidates: readonly string[]) {
  const { items } = candidateIndex(guns);
  const named = matchWeapon(items, reference);
  const described = named?.status === "ambiguous" ? named.weapons : weaponsDescribed(items, reference);
  const names = new Set(described.length ? described.map((weapon) => weapon.name) : candidates);
  const starting = new Set(weaponsStarting(items, reference).map((weapon) => weapon.id));
  return guns.filter((gun) => names.has(gun.name) || starting.has(gun.id));
}

/** "Upper receiver / Muzzle" for a path of slot ids. */
export function slotLabel(root: BuildNode, lookup: PartLookup, path: readonly string[]) {
  const labels: string[] = [];
  let node: BuildNode | undefined = root;
  for (const slotId of path) {
    const item: BuildItemData | undefined = node ? lookup.get(node.itemId) : undefined;
    labels.push(item?.slots.find((slot) => slot.id === slotId)?.name ?? slotId);
    node = node ? childAt(node, slotId) : undefined;
  }
  return labels.join(" / ");
}

export function itemName(lookup: PartLookup, id: string | null) {
  if (!id) return null;
  return lookup.get(id)?.name ?? `Unknown item (${id})`;
}

/** Unknown items, unknown slots, and parts in slots that don't accept them. */
function treeProblems(root: BuildNode, lookup: PartLookup): string[] {
  const problems: string[] = [];
  const walk = (node: BuildNode, path: string[]) => {
    const item = lookup.get(node.itemId);
    if (!item) {
      problems.push(`${path.length ? slotLabel(root, lookup, path) : "Weapon"}: unknown item id ${node.itemId}.`);
      return;
    }
    for (const [slotId, child] of Object.entries(node.slots)) {
      const childPath = [...path, slotId];
      const slot = item.slots.find((candidate) => candidate.id === slotId);
      if (!slot) {
        problems.push(`${item.name} has no slot with id ${slotId}.`);
        continue;
      }
      if (!lookup.has(child.itemId)) {
        problems.push(`${slotLabel(root, lookup, childPath)}: ${child.itemId} is not a known weapon part.`);
        continue;
      }
      if (!slot.allowedItemIds.includes(child.itemId)) {
        problems.push(`${slotLabel(root, lookup, childPath)} does not accept ${itemName(lookup, child.itemId)}.`);
      }
      walk(child, childPath);
    }
  };
  walk(root, []);
  return problems;
}

/** The slots of a part matching a segment by id, name id, or name, most exact first. */
function slotMatches(item: BuildItemData, segment: string): ModSlotDef[] {
  const value = segment.trim();
  const byId = item.slots.filter((slot) => slot.id === value);
  if (byId.length) return byId;
  const needle = normalizeText(value);
  const tiers = [
    item.slots.filter((slot) => normalizeText(slot.nameId) === needle),
    item.slots.filter((slot) => normalizeText(slot.name) === needle),
    item.slots.filter((slot) => slotKey(slot.nameId) === slotKey(needle)),
  ];
  return tiers.find((matches) => matches.length > 0) ?? [];
}

/**
 * Whether a slot goes by a name id or name ("mod_tactical", "Tactical"), whichever number it carries
 * ("mod_tactical_001", "mod_tactical001"). Never by its id, which means that slot and no other.
 */
export function isSlotNamed(slot: ModSlotDef, name: string) {
  const needle = normalizeText(name);
  const unnumbered = (nameId: string) => normalizeText(nameId).replace(/_?\d+$/, "");
  return normalizeText(slot.name) === needle || unnumbered(slot.nameId) === unnumbered(needle);
}

export interface ResolvedSlot {
  parentPath: string[];
  parent: BuildNode;
  slot: ModSlotDef;
  current: BuildNode | undefined;
}

type SlotHit = Omit<ResolvedSlot, "current">;

/** Matching slots on parts installed below a node, so a nested slot can be named alone. */
function nestedSlotMatches(node: BuildNode, path: string[], lookup: PartLookup, segment: string): SlotHit[] {
  const hits: SlotHit[] = [];
  const walk = (parent: BuildNode, parentPath: string[]) => {
    const item = lookup.get(parent.itemId);
    if (!isDetailed(item)) return;
    if (parent !== node) hits.push(...slotMatches(item, segment).map((slot) => ({ parentPath, parent, slot })));
    for (const slot of item.slots) {
      const child = childAt(parent, slot.id);
      if (child) walk(child, [...parentPath, slot.id]);
    }
  };
  walk(node, path);
  return hits;
}

/** A slot name several slots of the build go by, with each of them, outermost first. */
export class AmbiguousSlotError extends InputError {
  constructor(
    root: BuildNode,
    lookup: PartLookup,
    readonly segment: string,
    readonly slots: readonly ResolvedSlot[]
  ) {
    const listed = slots.map((entry) => {
      const path = pathOf(entry);
      const holds = entry.current ? `holding ${itemName(lookup, entry.current.itemId)}` : "empty";
      return `${slotLabel(root, lookup, path)} (slotPath ${JSON.stringify(path)}), ${holds}`;
    });
    super(`"${segment}" matches several slots: ${listed.join("; ")}. Give the full slotPath.`, undefined, { reason: "ambiguous", offered: slots.length });
  }
}

/** The path of slot ids from the weapon down to a slot. */
export const pathOf = (entry: Pick<ResolvedSlot, "parentPath" | "slot">) => [...entry.parentPath, entry.slot.id];

/**
 * Whether slots listed outermost first each hang off a part in the one before, as a foregrip's slot
 * does on a rail that is itself in a foregrip slot. They are one place on the gun, not several.
 */
const areStacked = (slots: readonly ResolvedSlot[]) =>
  slots.every((entry, at) => at === 0 || pathOf(slots[at - 1]).every((id, depth) => entry.parentPath[depth] === id));

/** Every slot of the installed parts that goes by a name (isSlotNamed). */
export function slotsNamed(root: BuildNode, lookup: PartLookup, name: string): ModSlotDef[] {
  const slots = lookup.get(root.itemId)?.slots ?? [];
  return [...slots.filter((slot) => isSlotNamed(slot, name)), ...Object.values(root.slots).flatMap((child) => slotsNamed(child, lookup, name))];
}

const MAX_LISTED_SLOTS = 40;

/** Every slot of the installed parts, as name paths, for error messages. */
function slotTree(root: BuildNode, lookup: PartLookup) {
  const slots: { label: string; empty: boolean }[] = [];
  const walk = (node: BuildNode, path: string[]) => {
    for (const slot of lookup.get(node.itemId)?.slots ?? []) {
      const childPath = [...path, slot.id];
      const child = childAt(node, slot.id);
      slots.push({ label: slotLabel(root, lookup, childPath), empty: !child });
      if (child) walk(child, childPath);
    }
  };
  walk(root, []);
  return { slots: slots.slice(0, MAX_LISTED_SLOTS), more: slots.length > MAX_LISTED_SLOTS };
}

/**
 * Follows slot ids, name ids, or names from the weapon down to a slot. A segment that names
 * no slot at its level may name one slot on the parts installed below it.
 */
export function resolveSlotPath(root: BuildNode, lookup: PartLookup, segments: readonly string[]): ResolvedSlot {
  if (segments.length === 0) throw new InputError("slotPath needs at least one slot.");
  let node = root;
  let parentPath: string[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const item = lookup.get(node.itemId);
    if (!isDetailed(item)) throw new InputError(`Part data for ${node.itemId} is unavailable.`);
    const matches = slotMatches(item, segment);
    const withCurrent = (entry: SlotHit): ResolvedSlot => ({ ...entry, current: childAt(entry.parent, entry.slot.id) });
    if (matches.length > 1) {
      throw new AmbiguousSlotError(root, lookup, segment, matches.map((slot) => withCurrent({ parentPath, parent: node, slot })));
    }
    let hit: SlotHit | undefined = matches[0] && { parentPath, parent: node, slot: matches[0] };
    if (!hit) {
      const nested = nestedSlotMatches(node, parentPath, lookup, segment);
      if (nested.length > 1) throw new AmbiguousSlotError(root, lookup, segment, nested.map(withCurrent));
      hit = nested[0];
    }
    if (!hit) {
      const tree = slotTree(root, lookup);
      throw new SlotNotReachedError(
        segments.at(-1)!,
        `${item.name} has no slot "${segment}", and no installed part below it has one. Its slots are: ${
          item.slots.map((slot) => `${slot.name} (${slot.nameId}, id ${slot.id})`).join(", ") || "none"
        }. Slots in this build: ${[...tree.slots.map(({ label, empty }) => (empty ? `${label} (empty)` : label)), ...(tree.more ? ["…"] : [])].join("; ") || "none"}.`,
        tree.slots.map(({ label }) => label)
      );
    }
    ({ parentPath, parent: node } = hit);
    const child = childAt(node, hit.slot.id);
    if (index === segments.length - 1) return { parentPath, parent: node, slot: hit.slot, current: child };
    if (!child) {
      throw new SlotNotReachedError(
        segments.at(-1)!,
        `${slotLabel(root, lookup, [...parentPath, hit.slot.id])} is empty, so it has no slot "${segments[index + 1]}". Install a part there first.`
      );
    }
    parentPath = [...parentPath, hit.slot.id];
    node = child;
  }
  throw new InputError("slotPath could not be resolved.");
}

/** A slotPath that ends past the parts installed: the slot it names may hang off a part not installed yet. */
export class SlotNotReachedError extends InputError {
  constructor(
    readonly segment: string,
    message: string,
    /** The slots the message lists instead. */
    readonly listed: readonly string[] = []
  ) {
    super(message, undefined, { reason: "not_found", offered: listed.length });
  }
}

/** An empty slot of the build, and the parts there that bring the wanted slot (directly, or through one more part). */
export interface SlotRoute {
  slotPath: string[];
  label: string;
  steps: 1 | 2;
  partIds: string[];
  /** For two steps: the slot on the first part that takes the second. */
  nextSlot?: string;
}

const MAX_SLOT_ROUTES = 5;

/**
 * Where a slot the build doesn't have could come from: each empty slot whose parts carry it
 * (one step), or carry a slot whose parts do (two steps, such as a scope on a mount on a mount).
 */
export function routesToSlot(root: BuildNode, lookup: PartLookup, segment: string): SlotRoute[] {
  const carries = new Map<string, boolean>();
  const carriesSlot = (part: BuildItemData) => {
    let known = carries.get(part.id);
    if (known === undefined) {
      known = isDetailed(part) && slotMatches(part, segment).length > 0;
      carries.set(part.id, known);
    }
    return known;
  };
  const routes: SlotRoute[] = [];
  const walk = (node: BuildNode, path: string[]) => {
    const item = lookup.get(node.itemId);
    if (!isDetailed(item)) return;
    for (const slot of item.slots) {
      const slotPath = [...path, slot.id];
      const child = childAt(node, slot.id);
      if (child) {
        walk(child, slotPath);
        continue;
      }
      const parts = partsForSlot(slot, lookup);
      const label = slotLabel(root, lookup, slotPath);
      const direct = parts.filter(carriesSlot);
      if (direct.length) {
        routes.push({ slotPath, label, steps: 1, partIds: direct.map((part) => part.id) });
        continue;
      }
      let nextSlot: string | undefined;
      const through = parts.filter(
        (part) =>
          isDetailed(part) &&
          part.slots.some((inner) => {
            const found = partsForSlot(inner, lookup).some(carriesSlot);
            if (found) nextSlot ??= inner.name;
            return found;
          })
      );
      if (through.length) routes.push({ slotPath, label, steps: 2, partIds: through.map((part) => part.id), nextSlot });
    }
  };
  walk(root, []);
  return [...routes].sort((a, b) => a.steps - b.steps).slice(0, MAX_SLOT_ROUTES);
}

const allowedParts = new WeakMap<PartLookup, WeakMap<ModSlotDef, BuildItemData[]>>();

/** The known parts a slot accepts, listed once per slot so their name index is reused. */
function partsForSlot(slot: ModSlotDef, lookup: PartLookup) {
  let bySlot = allowedParts.get(lookup);
  if (!bySlot) {
    bySlot = new WeakMap();
    allowedParts.set(lookup, bySlot);
  }
  let allowed = bySlot.get(slot);
  if (!allowed) {
    allowed = slot.allowedItemIds.flatMap((id) => {
      const item = lookup.get(id);
      return item ? [item] : [];
    });
    bySlot.set(slot, allowed);
  }
  return allowed;
}

function pickPartForSlot(
  slot: ModSlotDef,
  lookup: PartLookup,
  reference: string,
  notes?: string[],
  budget?: FuzzyBudget
): BuildItemData {
  const allowed = partsForSlot(slot, lookup);
  if (allowed.length === 0) throw new InputError(`No parts are known for ${slot.name}.`);
  try {
    return pickByReference(allowed, reference, `part for ${slot.name}`, notes, `parts for ${slot.name}`, budget);
  } catch (error) {
    if (!(error instanceof InputError) || error instanceof AmbiguousReferenceError) throw error;
    const examples = allowed.slice(0, 15).map((item) => item.name);
    throw new InputError(
      `${slot.name} does not accept "${reference}". Use get_slot_options to list compatible parts. Examples: ${examples.join("; ")}${allowed.length > 15 ? "; …" : ""}.`,
      undefined,
      { reason: "not_found", offered: examples.length }
    );
  }
}

/**
 * The parts a reference means among all that some slot of this name takes, on any part: one, the
 * several it fits equally (with the error that lists them), or none.
 */
export function partsForSlotNamed(lookup: PartLookup, slotName: string, reference: string, budget?: FuzzyBudget) {
  const ids = new Set<string>();
  for (const item of lookup.values()) {
    for (const slot of item.slots) if (isSlotNamed(slot, slotName)) for (const id of slot.allowedItemIds) ids.add(id);
  }
  const candidates = [...ids].flatMap((id) => lookup.get(id) ?? []);
  const notes: string[] = [];
  try {
    const part = pickByReference(candidates, reference, "part", notes, undefined, budget);
    return { matches: (item: BuildItemData | undefined) => item?.id === part.id, note: notes[0] };
  } catch (error) {
    if (error instanceof AmbiguousReferenceError) {
      const names = new Set(error.candidates);
      return { matches: (item: BuildItemData | undefined) => item !== undefined && names.has(item.name), ambiguous: error };
    }
    if (error instanceof InputError) return null;
    throw error;
  }
}

/**
 * Where a named part goes among the slots a name fits. The part is looked up in what they take between
 * them, so a name none of them takes is refused as that, not with a choice of slots that can't help.
 * Stacked slots (areStacked) are one place: the slot that takes the part, or the innermost when several
 * do, which leaves the part it hangs off on. A mount on a mount is still a mount, so between those, as
 * between slots on different parts, the caller has to say.
 */
export function pickAmongSlots(root: BuildNode, lookup: PartLookup, error: AmbiguousSlotError, reference: string, budget?: FuzzyBudget) {
  const innermost = error.slots.at(-1)!;
  const allowedItemIds = [...new Set(error.slots.flatMap((entry) => entry.slot.allowedItemIds))];
  const notes: string[] = [];
  const part = pickPartForSlot({ ...innermost.slot, allowedItemIds }, lookup, reference, notes, budget);
  if (!areStacked(error.slots)) throw error;
  const taking = error.slots.filter((entry) => entry.slot.allowedItemIds.includes(part.id));
  if (taking.length > 1 && isMountSlot(innermost.slot)) throw new AmbiguousSlotError(root, lookup, error.segment, taking);
  return { slotPath: pathOf(taking.at(-1)!), partId: part.id, note: notes[0] };
}

const isMountSlot = (slot: ModSlotDef) => slot.nameId.startsWith("mod_mount");

/**
 * The slot a remove means. A lone name several slots go by is the one with a part in it, or the innermost of
 * stacked ones (see pickAmongSlots): the foregrip, not the rail it is on. Null when all are empty.
 */
export function resolveSlotToEmpty(root: BuildNode, lookup: PartLookup, slotPath: readonly string[]): ResolvedSlot | null {
  try {
    return resolveSlotPath(root, lookup, slotPath);
  } catch (error) {
    if (!(error instanceof AmbiguousSlotError) || slotPath.length !== 1) throw error;
    const filled = error.slots.filter((entry) => entry.current);
    if (!filled.length) return null;
    const innermost = filled.at(-1)!;
    if (filled.length === 1 || (areStacked(filled) && !isMountSlot(innermost.slot))) return innermost;
    throw new AmbiguousSlotError(root, lookup, error.segment, filled);
  }
}

/** Finds ammo by id or name, preferring ammo the build accepts. */
export async function resolveAmmo(
  source: BuildSource,
  root: BuildNode,
  reference: string
): Promise<{ ammo: AmmoItemData; fits: boolean; note?: string }> {
  const options = ammoOptions(root, source.lookup);
  const ammo = await source.loadAmmo(options.ids);
  const value = reference.trim();
  if (!options.ids.includes(value)) {
    const outside = await source.loadAmmo([value]);
    if (outside.length > 0) return { ammo: outside[0], fits: false };
  }
  if (ammo.length === 0) throw new InputError("This build does not accept any known ammo.");
  try {
    const notes: string[] = [];
    const picked = pickByReference(ammo, value, "compatible ammo", notes, "compatible rounds", source.budget);
    return { ammo: picked, fits: ammoFits(picked.id, options), ...(notes.length ? { note: notes[0] } : {}) };
  } catch (error) {
    if (error instanceof InputError && !(error instanceof AmbiguousReferenceError)) {
      throw new InputError(`${error.message} Use get_ammo_options to list the ammo this build accepts.`, undefined, error.rejection);
    }
    throw error;
  }
}

interface InstalledPart {
  root: BuildNode;
  part: BuildItemData;
  label: string;
  replaced: BuildNode | undefined;
  conflict: string | null;
  /** Set when the part name was not an exact match: what it was read as. */
  note?: string;
}

/**
 * Installs a part in a slot, replacing what is there and carrying its attachments over where
 * they fit, as the builder does. Reports a conflict with other installed parts, if any.
 */
export function installPart(
  root: BuildNode,
  lookup: PartLookup,
  slotPath: readonly string[],
  item: string,
  budget?: FuzzyBudget
): InstalledPart {
  const target = resolveSlotPath(root, lookup, slotPath);
  const notes: string[] = [];
  const part = pickPartForSlot(target.slot, lookup, item, notes, budget);
  const conflict = conflictReason(part, target.slot.id, installedOutside(root, target.current), lookup);
  const node = target.current
    ? carryOverChildren(target.current, lookup.get(target.current.itemId), part)
    : { itemId: part.id, slots: {} };
  return {
    root: attachMod(root, target.parentPath, target.slot.id, node),
    part,
    label: slotLabel(root, lookup, [...target.parentPath, target.slot.id]),
    replaced: target.current,
    conflict,
    ...(notes.length ? { note: notes[0] } : {}),
  };
}

/** Presets listed in an error message. */
const MAX_LISTED_PRESETS = 20;

/** A preset's name without the weapon's: "SOPMOD II" for "Colt M4A1 5.56x45 assault rifle SOPMOD II". */
function presetSuffix(weapon: BuildItemData, presetName: string) {
  const name = normalizeText(presetName);
  const weaponName = normalizeText(weapon.name);
  return name.startsWith(weaponName) ? name.slice(weaponName.length).trim() : name;
}

/** "SOPMOD II; Carbine; …", by their names without the weapon's, at most 20. */
function listPresets(weapon: BuildItemData, presets: readonly { name: string }[]) {
  const names = presets.slice(0, MAX_LISTED_PRESETS).map((preset) => {
    const own = normalizeText(preset.name).startsWith(normalizeText(weapon.name)) && preset.name.slice(weapon.name.length).trim();
    return own || preset.name;
  });
  const more = presets.length - MAX_LISTED_PRESETS;
  return `${names.join("; ")}${more > 0 ? `; and ${more} more` : ""}`;
}

/**
 * The preset a name means: "default", an id, the full name, the name without the weapon's
 * ("SOPMOD II"), the end of one preset's name, or a part of one preset's name.
 */
function findPresetId(weapon: BuildItemData, wanted: string) {
  const needle = normalizeText(wanted);
  if (needle === "default") return weapon.defaultPresetId ?? undefined;
  const presets = weapon.presets ?? [];
  const exact = presets.find((preset) => preset.id === wanted.trim() || normalizeText(preset.name) === needle);
  if (exact) return exact.id;
  // "SOPMOD II" is exactly one preset's distinguishing name, though "SOPMOD II Flash" contains it.
  const bySuffix = presets.filter((preset) => presetSuffix(weapon, preset.name) === needle);
  if (bySuffix.length === 1) return bySuffix[0].id;
  const ending = presets.filter((preset) => normalizeText(preset.name).endsWith(` ${needle}`));
  if (ending.length === 1) return ending[0].id;
  const partial = presets.filter((preset) => normalizeText(preset.name).includes(needle));
  if (partial.length > 1) {
    throw new AmbiguousReferenceError(
      `"${wanted}" matches several ${weapon.name} presets: ${listPresets(weapon, partial)}. Use the preset's full name, the part after the weapon name, or "default".`,
      partial.slice(0, MAX_LISTED_PRESETS).map((preset) => preset.name)
    );
  }
  return partial[0]?.id;
}

/** Turns a share link, or a weapon and preset, into a checked build tree. */
export async function resolveBuild(source: BuildSource, input: BuildInput): Promise<ResolvedBuild> {
  const warnings: string[] = [];
  let name = input.name?.trim() ?? "";
  let root: BuildNode;
  let ammoId: string | null = null;

  if (input.shareLink) {
    let decoded;
    try {
      decoded = await parseSharedBuildInput(input.shareLink);
    } catch (error) {
      throw new InputError(error instanceof ShareImportError ? error.message : "That share link could not be read.");
    }
    root = decoded.root;
    ammoId = decoded.ammoId;
    name ||= decoded.name;
  } else if (input.weapon) {
    const weapon = resolveWeapon(source, input.weapon, warnings);
    root = { itemId: weapon.id, slots: {} };
    if (input.preset) {
      const presetId = findPresetId(weapon, input.preset);
      if (!presetId) {
        const presets = weapon.presets ?? [];
        throw new InputError(
          `${weapon.name} has no preset "${input.preset}".${presets.length ? ` Its presets are: ${listPresets(weapon, presets)}.` : " It has no presets."}`,
          undefined,
          { reason: "not_found", offered: Math.min(presets.length, MAX_LISTED_PRESETS) }
        );
      }
      const contents = await source.loadPreset(presetId);
      if (!contents) throw new InputError("That preset's contents are unavailable.");
      root = reconstructPresetTree(weapon.id, contents, source.lookup);
      name ||= weapon.presets?.find((preset) => preset.id === presetId)?.name ?? "";
    }
    // Parents before children, so every slot path exists when its part goes in.
    const parts = [...(input.parts ?? [])].sort((a, b) => a.slotPath.length - b.slotPath.length);
    for (const entry of parts) {
      const installed = installPart(root, source.lookup, entry.slotPath, entry.item, source.budget);
      root = installed.root;
      if (installed.note) warnings.push(installed.note);
      if (installed.conflict) warnings.push(`${installed.part.name} in ${installed.label}: ${installed.conflict}.`);
    }
  } else {
    throw new InputError("Describe the build with shareLink or weapon.");
  }

  const weapon = source.lookup.get(root.itemId);
  if (!weapon?.isWeapon) throw new InputError("The build's root item is not a known weapon.");
  warnings.push(...treeProblems(root, source.lookup));
  if (input.ammo) {
    const { ammo, fits, note } = await resolveAmmo(source, root, input.ammo);
    ammoId = ammo.id;
    if (note) warnings.push(note);
    if (!fits) warnings.push(`${ammo.name} does not fit this build's magazine or chamber.`);
  }
  return { name: name || `${weapon.shortName} build`, weaponId: root.itemId, root, ammoId, warnings: capList(warnings) };
}

/** Warnings listed for one build; a build of a thousand unknown parts would otherwise list them all. */
const MAX_WARNINGS = 20;

function capList(warnings: string[]) {
  if (warnings.length <= MAX_WARNINGS) return warnings;
  return [...warnings.slice(0, MAX_WARNINGS), `And ${warnings.length - MAX_WARNINGS} more warnings like these.`];
}

/** "/slot:item" paths for every installed part, for counting what changed. */
export function collectPaths(root: BuildNode) {
  const paths: string[] = [];
  const walk = (node: BuildNode, prefix: string) => {
    for (const [slotId, child] of Object.entries(node.slots)) {
      const path = `${prefix}/${slotId}:${child.itemId}`;
      paths.push(path);
      walk(child, path);
    }
  };
  walk(root, "");
  return paths;
}
