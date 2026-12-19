import type { BuildNode, GunItem, ModSlotDef, PriceSources } from "@/app/lib/types/gunBuilder";
import { MAX_BUILD_TREE_DEPTH, MAX_BUILD_TREE_NODES } from "./limits";
import { effectivePrice, type TraderLimits } from "./price";
import { planPurchase, weaponChoices, type PresetParts, type PresetPath } from "./purchase";
import { isDetailed, type ItemLookup } from "./stats";
import { childAt, collectItemIds, nodeAt, removeMod } from "./tree";
import { findConflicts, installedOutside, type BuildConflict, type PlacedPart } from "./conflicts";
import { slotKey, treesEqual } from "./compare";
import { installedMagazineCapacity, isMagazineSlot, sightRole } from "./sights";

/**
 * balanced: recoil and ergonomics both count, with weight and price, for a build that plays
 * well. recoil and ergonomics lead with their stat but still weigh the other, so neither trades
 * a pile of one for a sliver of the other. cost: the cheapest build that works.
 */
export type OptimizeGoal = "balanced" | "ergonomics" | "recoil" | "cost";

/** The kind of optic a build should aim with; "none" keeps optics off. */
export type OpticStyle = "none" | "red_dot" | "holo" | "lpvo" | "scope";

export const OPTIC_STYLES = ["none", "red_dot", "holo", "lpvo", "scope"] as const satisfies readonly OpticStyle[];

export interface OptimizeTarget {
  parentPath: string[];
  slotId: string;
}

export interface OptimizeOptions {
  goal: OptimizeGoal;
  priceSources: PriceSources;
  budget?: number | null;
  replaceExisting?: boolean;
  allowUnpriced?: boolean;
  target?: OptimizeTarget | null;
  ammoId?: string | null;
  /** Keep a magazine in every magazine slot, though the game marks them optional. Default true. */
  requireMagazine?: boolean;
  /**
   * Avoid magazines smaller than this. Defaults to the largest magazine installed, so the
   * optimiser never trades capacity for stats; null allows any size.
   */
  minMagazineCapacity?: number | null;
  /**
   * The build must be able to aim: an optic, or the iron sights (front and rear) the weapon's
   * factory preset aims with. Which parts provide them is free to change. Default true.
   */
  keepSights?: boolean;
  /**
   * Install an optic of this kind, with the mounts it needs. Unset: marksman and sniper rifles
   * get a magnified optic (or a red dot when nothing else fits), and a build that has an optic
   * keeps one. "none": iron sights only.
   */
  optic?: OpticStyle | null;
  /** Install a suppressor, with the adapters or muzzle devices it mounts on. */
  suppressed?: boolean;
  limits?: TraderLimits | null;
  /** Default preset parts, free in the slots the preset installs them in. */
  preset?: PresetParts | null;
  /**
   * Scores parts by a mix of stats instead of the goal's: points of ergonomics, percent of
   * recoil reduction, and kilograms of weight (subtracted). The goal still decides how price
   * counts. Used to search for builds that must meet several limits at once.
   */
  blend?: ScoreBlend | null;
}

export interface ScoreBlend {
  ergonomics: number;
  recoil: number;
  weight: number;
}

export interface OptimizeControl {
  signal?: AbortSignal;
  pause?: () => Promise<void>;
  onProgress?: (step: number) => void;
}

/** A requirement the chosen build doesn't meet: usable sights, the optic asked for, or a suppressor. */
export type UnmetRequirement = "sights" | "optic" | "suppressor";

export interface OptimizeResult {
  root: BuildNode;
  costRUB: number;
  withinBudget: boolean;
  changed: boolean;
  conflicts: number;
  evaluations: number;
  /**
   * The chosen build's score for the goal, penalties included (higher is better). Comparable
   * between runs with the same inputs, such as two versions of the optimiser.
   */
  objective: number;
  /** What the build was asked to have and doesn't: no part from the price sources made it fit. */
  unmet: UnmetRequirement[];
}

const REQUIRED_PENALTY = 1e7;
const KEEP_PENALTY = 1e5;
const CONFLICT_PENALTY = 1e6;
const AMMO_PENALTY = 1e4;
// Above leaving an occupied slot empty, below a part conflict.
const SMALL_MAGAZINE_PENALTY = 5e5;
// A build that can't aim: no optic and not the iron sights the weapon needs.
const SIGHTS_PENALTY = 5e5;
// A requested optic or suppressor missing. Below unusable sights, so a build always aims first.
const REQUEST_PENALTY = 5e4;
// A marksman rifle with no optic, and with an optic but not a magnified one.
const AUTO_OPTIC_PENALTY = 4e4;
const AUTO_MAGNIFIED_PENALTY = 2e4;
// Keeping a part the price sources don't sell when another part could replace it.
const UNPRICED_PENALTY = 1e4;
// Optics are for aiming: adding one for a point of ergonomics from its attachments is silly.
const NEW_OPTIC_PENALTY = 10;
// A second optic, or a second front or rear sight, adds weight and nothing to aim with.
const SECOND_OPTIC_PENALTY = 10;
const REDUNDANT_SIGHT_PENALTY = 2;
// A mount, rail or adapter that holds nothing does nothing.
const EMPTY_MOUNT_PENALTY = 1;
const BEAM_WIDTH = 3;
const MAX_REPAIR_ROUNDS = 12;
const MAX_EXTRA_REPAIR_ROUNDS = 24;
// Rounds of the rescue that bans whole families of clashing parts, when one ban at a time fails.
const MAX_RESCUE_ROUNDS = 4;
const BUDGET_STEPS = 18;
const MAX_LAMBDA = 1e5;

// Points per 1,000 RUB without a budget: enough that a part must earn its price, so a build
// doesn't spend 180,000 RUB for 3 points of ergonomics, and small next to real stat gains.
const PRICE_WEIGHT_UNCAPPED = 0.01;
const PRICE_WEIGHT_BALANCED = 0.02;
const PRICE_TIEBREAK = 1e-6;

// Bits of a build's aiming and muzzle state, tracked through the search.
const OPTIC = 1;
const FRONT = 2;
const REAR = 4;
/** An optic of the requested kind. */
const STYLED = 8;
const SUPPRESSOR = 16;
/** The subtree holds a part that does something (not only mounts, rails and caps). */
const FUNCTIONAL = 32;
const SIGHT_BITS = OPTIC | FRONT | REAR;

// ---------------------------------------------------------------------------------------------
// What parts are: optic kinds, suppressors, and mounts that only carry other parts.

/** An optic's kind from its name; "special" for thermal and night-vision optics. */
export type OpticKind = Exclude<OpticStyle, "none"> | "special";

const opticKinds = new WeakMap<GunItem, OpticKind | null>();

/** The kind of optic an item is, or null when it isn't one. */
export function opticKind(item: GunItem | undefined): OpticKind | null {
  if (!item || item.sight !== "optic") return null;
  let kind = opticKinds.get(item);
  if (kind === undefined) {
    kind = classifyOptic(item.name);
    opticKinds.set(item, kind);
  }
  return kind;
}

function classifyOptic(name: string): OpticKind {
  if (/thermal|night vision|\bcamera\b|grenade launcher/i.test(name)) return "special";
  if (/holographic|hybrid sight/i.test(name)) return "holo";
  // 1-6x24, 1-4x, 1/6x, 1x/4x: low-power variable optics.
  if (/(?:^|[\s(])1(?:\.\d+)?(?:-|\/|x\/)\d+(?:\.\d+)?x/i.test(name)) return "lpvo";
  const magnifications = [...name.matchAll(/(?:^|[\s(-])(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?x/gi)].flatMap((match) =>
    [match[1], match[2]].filter(Boolean).map(Number)
  );
  if (magnifications.some((power) => power > 1)) return "scope";
  if (/riflescope|prism|\bacog\b/i.test(name)) return "scope";
  return "red_dot";
}

/** Whether an optic is of the requested style; "scope" includes low-power variable optics. */
export function opticMatches(item: GunItem | undefined, style: OpticStyle | "magnified") {
  const kind = opticKind(item);
  if (!kind || kind === "special" || style === "none") return false;
  if (style === "magnified" || style === "scope") return kind === "scope" || kind === "lpvo";
  return kind === style;
}

const suppressors = new WeakMap<GunItem, boolean>();

/** Sound suppressors, including integrally suppressed barrels; not flash suppressors or adapters. */
export function isSuppressor(item: GunItem | undefined) {
  if (!item) return false;
  let known = suppressors.get(item);
  if (known === undefined) {
    known =
      /suppressor|\bsilencer\b/i.test(item.name) &&
      !/flash suppressor|suppressor (?:adapter|mount|cap)|thread|adapter|protector/i.test(item.name);
    suppressors.set(item, known);
  }
  return known;
}

// Slots for parts that hang off the gun rather than make it work.
const ACCESSORY_SLOT = /^mod_(?:scope|tactical|mount|sight_front|sight_rear|foregrip|flashlight|muzzle|bipod|equipment|nvg)/;
// Emptying one of these slots loses nothing the gun needs, so it needn't stay filled.
const OPTIONAL_SLOT = /^mod_(?:scope|tactical|mount|sight_front|sight_rear|foregrip|flashlight|bipod|equipment|nvg|launcher)/;

const carrierShapes = new WeakMap<GunItem, boolean>();

/**
 * Parts that only carry others: mounts, rings, rail sections and thread adapters. They have
 * accessory slots only, no sight of their own, and no real recoil reduction.
 */
function carrierShape(item: GunItem | undefined) {
  if (!isDetailed(item)) return false;
  let known = carrierShapes.get(item);
  if (known === undefined) {
    known =
      !item.sight &&
      !item.isWeapon &&
      item.slots.length > 0 &&
      item.recoilModifier > -0.02 &&
      !isSuppressor(item) &&
      item.slots.every((slot) => ACCESSORY_SLOT.test(slot.nameId));
    carrierShapes.set(item, known);
  }
  return known;
}

/** A carrier in an accessory slot: worth something only for what it holds. */
export function isCarrier(item: GunItem | undefined, slotNameId: string) {
  return ACCESSORY_SLOT.test(slotNameId) && carrierShape(item);
}

/** Ring caps and the like: no slots, no stats to speak of, in a mount slot. Not worth a mount. */
function isTrim(item: GunItem, slotNameId: string) {
  return (
    ACCESSORY_SLOT.test(slotNameId) &&
    !item.sight &&
    !isSuppressor(item) &&
    (!isDetailed(item) || item.slots.length === 0) &&
    Math.abs(item.recoilModifier) < 0.005 &&
    item.ergonomics <= 1
  );
}

/** Whether a part, with what it holds, does something: not only empty mounts and caps. */
export function partFunctional(node: BuildNode, slotNameId: string, lookup: ItemLookup): boolean {
  const item = lookup.get(node.itemId);
  if (!item) return true;
  if (!isCarrier(item, slotNameId)) return !isTrim(item, slotNameId);
  const defs = isDetailed(item) ? item.slots : [];
  return defs.some((slot) => {
    const child = childAt(node, slot.id);
    return child !== undefined && partFunctional(child, slot.nameId, lookup);
  });
}

const MARKSMAN = /\b(?:sniper|marksman|bolt-action|anti-materiel) rifle\b|\bM1A\b|\bSVT-40\b/i;

/** Marksman and sniper rifles, which want a magnified optic. */
export function isMarksmanRifle(weapon: GunItem | undefined) {
  return Boolean(weapon && MARKSMAN.test(weapon.name) && !/special sniper/i.test(weapon.name));
}

// ---------------------------------------------------------------------------------------------

interface Solved {
  node: BuildNode;
  value: number;
  cost: number;
  /** The penalties and bonuses inside value: emptied slots, ammo, magazine size, sights. */
  penalty: number;
  /** Required or previously filled slots left empty. */
  emptied: number;
  /** Aiming, suppressor and functional bits of the subtree (see OPTIC and the rest). */
  mask: number;
}

/** The best choices for a slot or part, at most one per mask, none dominated by another. */
type Choices = Solved[];

type Memo = Map<BuildNode | null, Map<string, Choices | null>>;

/** One item or slot banned by a conflict repair, or a family of items banned by the rescue. */
interface Ban {
  items?: string;
  slots?: string;
  family?: ReadonlySet<string>;
}

/** The memo of the state a repair starts from, and the one ban the repair adds to it. */
interface ParentMemo {
  memo: Memo;
  ban: Ban;
  /** Whether a chosen subtree holds the banned item or fills the banned slot, per node. */
  contains: Map<BuildNode, boolean>;
}

interface Restrictions {
  items: ReadonlySet<string>;
  slots: ReadonlySet<string>;
}

interface PriceMode {
  weaponPrice: number | null;
  owned: PresetParts | null;
}

type StyleRule = "explicit" | "auto" | "keep" | "none" | null;

/** What the build must aim with and carry, worked out once per run. */
interface Plan {
  /** Bits the search tells apart; the rest are dropped. */
  tracked: number;
  requireSights: boolean;
  /** Iron sight bits needed without an optic. */
  irons: number;
  /** No iron sights are known, but the gun aims through a sight part: any sight will do. */
  anySight: boolean;
  style: StyleRule;
  /** For STYLED: the optic kind that counts. */
  match: OpticStyle | "magnified" | null;
  suppressed: boolean;
  penalizeNewOptics: boolean;
  /** Bits the whole build is penalised for having, so more bits isn't always better. */
  harmful: number;
}

interface Settings {
  goal: OptimizeGoal;
  priceSources: PriceSources;
  replaceExisting: boolean;
  allowUnpriced: boolean;
  target: OptimizeTarget | null;
  ammoId: string | null;
  requireMagazine: boolean;
  blend: ScoreBlend | null;
  minMagazineCapacity: number | null;
  /** Points one 1,000 RUB costs, before the budget search's lambda. */
  priceWeight: number;
}

interface Pass {
  lookup: ItemLookup;
  mode: PriceMode;
  options: Settings;
  plan: Plan;
  lambda: number;
  restrictions: Restrictions;
  memo: Memo;
  parent: ParentMemo | null;
  stack: Set<string>;
  fixed: Set<BuildNode>;
}

interface Evaluation {
  solved: Solved;
  mode: PriceMode;
  lambda: number;
  fixed: Set<BuildNode>;
  conflicts: BuildConflict[];
  restrictions: Restrictions;
  rank: number;
  memo: Memo;
}

// On Workers the clock only moves between I/O events, so a run that never yields would never see
// time pass, and its time limit (an AbortSignal timer) could never fire. Yielding after a fixed
// number of evaluations as well as after a time slice lets the clock and the timer advance.
function timeSlicedPause(sliceMs = 12, everyCalls = 8) {
  let last = Date.now();
  let calls = 0;
  return async () => {
    calls += 1;
    if (Date.now() - last < sliceMs && calls < everyCalls) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    last = Date.now();
    calls = 0;
  };
}

function priceWeight(goal: OptimizeGoal, budget: number | null, blend: ScoreBlend | null) {
  if (goal === "cost") return 1;
  if (blend) return PRICE_TIEBREAK;
  if (goal === "balanced") return PRICE_WEIGHT_BALANCED;
  return budget === null ? PRICE_WEIGHT_UNCAPPED : PRICE_TIEBREAK;
}

function priceScore(price: number | null, settings: Settings) {
  return (-(price ?? 0) / 1000) * settings.priceWeight;
}

/** A part's stats as points for the goal, price aside. */
function statScore(item: GunItem, settings: Settings) {
  const ergo = item.ergonomics;
  const recoil = -item.recoilModifier * 100;
  const weight = "weight" in item && typeof item.weight === "number" ? item.weight : 0;
  const blend = settings.blend;
  if (blend) return ergo * blend.ergonomics + recoil * blend.recoil - weight * blend.weight;
  switch (settings.goal) {
    case "ergonomics":
      return ergo + recoil * 0.25 - weight;
    case "recoil":
      return recoil + ergo * 0.15 - weight;
    case "balanced":
      return recoil + ergo * 0.4 - weight * 2;
    default:
      return (ergo + recoil) * 1e-6;
  }
}

function itemScore(item: GunItem, price: number | null, settings: Settings) {
  return statScore(item, settings) + priceScore(price, settings);
}

// Free only where the preset installs it, so one included part isn't used for every slot it fits.
// at is the slot's path in the preset (null outside it, and when the weapon is bought bare).
function isFree(at: PresetPath | null, itemId: string) {
  return at !== null && at.items.has(itemId);
}

function presetChild(at: PresetPath | null, slotId: string) {
  return at?.children.get(slotId) ?? null;
}

function emptyChoice(value: number): Solved {
  return { node: { itemId: "", slots: {} }, value, cost: 0, penalty: value, emptied: value < 0 ? 1 : 0, mask: 0 };
}

function samePath(a: string[], b: string[]) {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

/** What doubling up on these sight bits costs. */
function duplicateCost(bits: number) {
  return (
    (bits & OPTIC ? SECOND_OPTIC_PENALTY : 0) +
    (bits & FRONT ? REDUNDANT_SIGHT_PENALTY : 0) +
    (bits & REAR ? REDUNDANT_SIGHT_PENALTY : 0)
  );
}

/**
 * Drops choices another makes pointless: one with every bit this one has, none the whole build
 * is penalised for (harmful), and enough more value to pay for doubling up on the extra sights
 * should a sibling bring them too.
 */
function prune<T extends { mask: number; value: number }>(choices: T[], harmful: number): T[] {
  if (choices.length <= 1) return choices;
  const sorted = [...choices].sort((a, b) => b.value - a.value);
  const kept: T[] = [];
  for (const choice of sorted) {
    const dominated = kept.some((other) => {
      const extra = other.mask & ~choice.mask;
      return (choice.mask & ~other.mask) === 0 && (extra & harmful) === 0 && other.value - duplicateCost(extra) >= choice.value;
    });
    if (!dominated) kept.push(choice);
  }
  return kept;
}

/** A part's choices so far: the slots filled, as one partial build per mask. */
interface Partial {
  value: number;
  cost: number;
  penalty: number;
  emptied: number;
  mask: number;
  picks: [string, BuildNode][];
}

function addSlot(partials: Partial[], slotId: string, choices: Choices, keepFunctional: boolean, harmful: number): Partial[] {
  const strip = keepFunctional ? -1 : ~FUNCTIONAL;
  if (partials.length === 1 && choices.length === 1) {
    const [partial] = partials;
    const [choice] = choices;
    const overlap = partial.mask & choice.mask & SIGHT_BITS;
    return [
      {
        value: partial.value + choice.value - (overlap ? duplicateCost(overlap) : 0),
        cost: partial.cost + choice.cost,
        penalty: partial.penalty + choice.penalty,
        emptied: partial.emptied + choice.emptied,
        mask: (partial.mask | choice.mask) & strip,
        picks: choice.node.itemId ? [...partial.picks, [slotId, choice.node]] : partial.picks,
      },
    ];
  }
  const best = new Map<number, Partial>();
  for (const partial of partials) {
    for (const choice of choices) {
      const overlap = partial.mask & choice.mask & SIGHT_BITS;
      const value = partial.value + choice.value - (overlap ? duplicateCost(overlap) : 0);
      const mask = (partial.mask | choice.mask) & strip;
      const previous = best.get(mask);
      if (previous && previous.value >= value) continue;
      best.set(mask, {
        value,
        cost: partial.cost + choice.cost,
        penalty: partial.penalty + choice.penalty,
        emptied: partial.emptied + choice.emptied,
        mask,
        picks: choice.node.itemId ? [...partial.picks, [slotId, choice.node]] : partial.picks,
      });
    }
  }
  return prune([...best.values()], harmful);
}

function counterparts(defs: ModSlotDef[], old: BuildNode | undefined, sameItem: boolean, lookup: ItemLookup) {
  const result = new Map<string, BuildNode>();
  if (!old) return result;
  if (sameItem) {
    for (const def of defs) {
      const child = childAt(old, def.id);
      if (child) result.set(def.id, child);
    }
    return result;
  }
  const previous = lookup.get(old.itemId);
  const previousDefs = isDetailed(previous) ? previous.slots : [];
  const buckets = new Map<string, BuildNode[]>();
  for (const def of previousDefs) {
    const child = childAt(old, def.id);
    if (!child) continue;
    const key = slotKey(def.nameId);
    buckets.set(key, [...(buckets.get(key) ?? []), child]);
  }
  for (const def of defs) {
    const bucket = buckets.get(slotKey(def.nameId));
    const child = bucket?.shift();
    if (child) result.set(def.id, child);
  }
  return result;
}

function ammoFitsItem(item: GunItem, ammoId: string | null) {
  if (!ammoId || !isDetailed(item) || item.isWeapon) return true;
  const allowed = item.allowedAmmoIds ?? [];
  return allowed.length === 0 || allowed.includes(ammoId);
}

function emptyPenalty(slot: ModSlotDef, old: BuildNode | undefined, pass: Pass) {
  if (slot.required || (pass.options.requireMagazine && isMagazineSlot(slot))) return REQUIRED_PENALTY;
  // Only a slot that held a working part must stay filled: not an empty rail or a bare adapter.
  if (!old || OPTIONAL_SLOT.test(slot.nameId)) return 0;
  return partFunctional(old, slot.nameId, pass.lookup) ? KEEP_PENALTY : 0;
}

/** The aiming and suppressor bits a part brings in a slot of this kind. */
function partBits(item: GunItem, slotNameId: string, plan: Plan) {
  if (!plan.tracked) return 0;
  let bits = 0;
  const role = sightRole(item, slotNameId);
  if (role === "optic") {
    bits |= OPTIC;
    if (plan.match && opticMatches(item, plan.match)) bits |= STYLED;
  } else if (role === "front") bits |= FRONT;
  else if (role === "rear") bits |= REAR;
  if (plan.suppressed && isSuppressor(item)) bits |= SUPPRESSOR;
  return bits & plan.tracked;
}

/** Slot-specific value on top of a part's own: magazine capacity, and optics nobody asked for. */
function slotAdjustment(slot: ModSlotDef, item: GunItem, pass: Pass) {
  let value = 0;
  let penalty = 0;
  if (pass.plan.penalizeNewOptics && item.sight === "optic") value -= NEW_OPTIC_PENALTY;
  const floor = pass.options.minMagazineCapacity;
  if (floor !== null && isMagazineSlot(slot) && typeof item.capacity === "number" && item.capacity < floor) {
    value -= SMALL_MAGAZINE_PENALTY;
    penalty -= SMALL_MAGAZINE_PENALTY;
  }
  return { value, penalty };
}

const NO_ADJUSTMENT = { value: 0, penalty: 0 };

/**
 * A part's choice placed in a slot: its own sight bits, the cost of doubling a sight it holds,
 * and for a mount, no credit for its own stats unless it carries something that works.
 */
function place(item: GunItem, slot: ModSlotDef, choice: Solved, adjustment: { value: number; penalty: number }, pass: Pass): Solved {
  const own = partBits(item, slot.nameId, pass.plan);
  let value = choice.value + adjustment.value;
  const overlap = own & choice.mask & SIGHT_BITS;
  if (overlap) value -= duplicateCost(overlap);
  let functional: boolean;
  if (isCarrier(item, slot.nameId)) {
    functional = (choice.mask & FUNCTIONAL) !== 0;
    if (!functional) value -= Math.max(0, statScore(item, pass.options)) + EMPTY_MOUNT_PENALTY;
  } else {
    functional = !isTrim(item, slot.nameId) || (choice.mask & FUNCTIONAL) !== 0;
  }
  const mask = (choice.mask & ~FUNCTIONAL) | own | (functional ? FUNCTIONAL : 0);
  return { ...choice, value, penalty: choice.penalty + adjustment.penalty, mask };
}

function chooseForSlot(slot: ModSlotDef, at: PresetPath | null, old: BuildNode | undefined, pass: Pass): Choices {
  const emptyValue = -emptyPenalty(slot, old, pass);
  const empty = emptyChoice(emptyValue);
  if (pass.restrictions.slots.has(slot.id)) return [empty];
  const best = new Map<number, Solved>();
  const tried = new Set<string>();
  for (const id of slot.allowedItemIds) {
    if (tried.has(id) || pass.restrictions.items.has(id)) continue;
    tried.add(id);
    const choices = solveFree(id, at, old, isFree(at, id), pass);
    if (!choices) continue;
    const item = pass.lookup.get(id)!;
    const adjustment = slotAdjustment(slot, item, pass);
    for (const choice of choices) {
      const placed = place(item, slot, choice, adjustment, pass);
      const previous = best.get(placed.mask);
      if (!previous || placed.value > previous.value) best.set(placed.mask, placed);
    }
  }
  const bestEmpty = best.get(0);
  if (!bestEmpty || bestEmpty.value <= emptyValue) best.set(0, empty);
  return prune([...best.values()], pass.plan.harmful);
}

/**
 * A conflict repair bans one more item or slot than the state it starts from. That state's
 * result for a part still holds unless one of the part's chosen subtrees uses the ban: a part
 * that was tried but not chosen only drops out, which leaves the best choices where they were.
 */
function inheritedEntry(context: BuildNode | null, key: string, pass: Pass): Choices | null | undefined {
  const parent = pass.parent;
  const entries = parent?.memo.get(context);
  if (!parent || !entries?.has(key)) return undefined;
  const entry = entries.get(key)!;
  return entry && entry.some((choice) => usesBan(choice.node, parent)) ? undefined : entry;
}

function usesBan(node: BuildNode, parent: ParentMemo): boolean {
  const known = parent.contains.get(node);
  if (known !== undefined) return known;
  const { items, slots, family } = parent.ban;
  let found =
    node.itemId === items || (slots !== undefined && Object.hasOwn(node.slots, slots)) || family?.has(node.itemId) === true;
  if (!found) {
    for (const child of Object.values(node.slots)) {
      if (usesBan(child, parent)) {
        found = true;
        break;
      }
    }
  }
  parent.contains.set(node, found);
  return found;
}

function finish(itemId: string, partials: Partial[]): Choices {
  return partials.map((partial) => ({
    node: { itemId, slots: Object.fromEntries(partial.picks) },
    value: partial.value,
    cost: partial.cost,
    penalty: partial.penalty,
    emptied: partial.emptied,
    mask: partial.mask,
  }));
}

function solveFree(itemId: string, at: PresetPath | null, old: BuildNode | undefined, owned: boolean, pass: Pass): Choices | null {
  const context = old ?? null;
  let cache = pass.memo.get(context);
  if (!cache) {
    cache = new Map();
    pass.memo.set(context, cache);
  }
  // Only paths with preset parts below them price their subtree differently. Item ids have no
  // "|", so the plain id can't collide with the longer keys.
  const branch = at?.branch ? at.key : "";
  const key = owned || branch ? `${itemId}|${owned ? "owned" : ""}|${branch}` : itemId;
  if (cache.has(key)) return cache.get(key)!;
  const inherited = inheritedEntry(context, key, pass);
  if (inherited !== undefined) {
    cache.set(key, inherited);
    return inherited;
  }
  if (pass.stack.has(itemId) || pass.stack.size >= MAX_BUILD_TREE_DEPTH) return null;
  const item = pass.lookup.get(itemId);
  if (!item) {
    cache.set(key, null);
    return null;
  }
  const { goal, allowUnpriced, priceSources } = pass.options;
  const price = owned ? 0 : effectivePrice(item, priceSources);
  const current = old?.itemId === itemId;
  if (price === null && !current && !(allowUnpriced && goal !== "cost")) {
    cache.set(key, null);
    return null;
  }
  pass.stack.add(itemId);
  let value = itemScore(item, price, pass.options) - (pass.lambda * (price ?? 0)) / 1000;
  let penalty = 0;
  if (!ammoFitsItem(item, pass.options.ammoId)) {
    value -= AMMO_PENALTY;
    penalty -= AMMO_PENALTY;
  }
  // An installed part nobody sells stays only if nothing buyable can take its place.
  if (price === null && !allowUnpriced) {
    value -= UNPRICED_PENALTY;
    penalty -= UNPRICED_PENALTY;
  }
  let partials: Partial[] = [{ value, cost: price ?? 0, penalty, emptied: 0, mask: 0, picks: [] }];
  const defs = isDetailed(item) ? item.slots : [];
  const matched = counterparts(defs, old, current, pass.lookup);
  // Whether what it holds works only matters when the part may be a mount.
  const keepFunctional = carrierShape(item);
  for (const slot of defs) {
    partials = addSlot(
      partials,
      slot.id,
      chooseForSlot(slot, presetChild(at, slot.id), matched.get(slot.id), pass),
      keepFunctional,
      pass.plan.harmful
    );
  }
  pass.stack.delete(itemId);
  const solved = finish(itemId, partials);
  cache.set(key, solved);
  return solved;
}

function slotMode(path: string[], occupied: boolean, pass: Pass): "keep" | "optimize" | "skip" {
  const target = pass.options.target;
  if (target) {
    if (samePath(path, [...target.parentPath, target.slotId])) return "optimize";
    return occupied ? "keep" : "skip";
  }
  if (!occupied) return "optimize";
  return pass.options.replaceExisting ? "optimize" : "keep";
}

function solveFixed(node: BuildNode, path: string[], at: PresetPath | null, pass: Pass): Choices {
  const item = pass.lookup.get(node.itemId);
  const root = path.length === 0;
  const price = root
    ? pass.mode.weaponPrice
    : isFree(at, node.itemId)
      ? 0
      : item
        ? effectivePrice(item, pass.options.priceSources)
        : null;
  // The weapon's stats are the same in every build, but its price differs between price modes.
  const value =
    (root ? priceScore(price, pass.options) : item ? itemScore(item, price, pass.options) : 0) -
    (pass.lambda * (price ?? 0)) / 1000;
  let partials: Partial[] = [{ value, cost: price ?? 0, penalty: 0, emptied: 0, mask: 0, picks: [] }];
  const defs = isDetailed(item) ? item.slots : [];
  const keepFunctional = carrierShape(item);
  const defined = new Set(defs.map((slot) => slot.id));
  for (const [slotId, child] of Object.entries(node.slots)) {
    if (defined.has(slotId)) continue;
    partials = addSlot(partials, slotId, solveFixed(child, [...path, slotId], presetChild(at, slotId), pass), keepFunctional, pass.plan.harmful);
  }
  for (const slot of defs) {
    const old = childAt(node, slot.id);
    const childPath = [...path, slot.id];
    const childAtPreset = presetChild(at, slot.id);
    const mode = slotMode(childPath, Boolean(old), pass);
    if (mode === "skip") continue;
    let choices: Choices;
    if (mode === "keep" && old) {
      const kept = pass.lookup.get(old.itemId);
      const fixed = solveFixed(old, childPath, childAtPreset, pass);
      choices = kept ? prune(fixed.map((choice) => place(kept, slot, choice, NO_ADJUSTMENT, pass)), pass.plan.harmful) : fixed;
    } else {
      choices = chooseForSlot(slot, childAtPreset, old, pass);
    }
    partials = addSlot(partials, slot.id, choices, keepFunctional, pass.plan.harmful);
  }
  const solved = finish(node.itemId, partials);
  for (const choice of solved) pass.fixed.add(choice.node);
  return solved;
}

/** The whole-build penalty for what a build with these bits lacks. */
function requirementPenalty(mask: number, plan: Plan) {
  return unmetRequirements(mask, plan).reduce((total, entry) => total + entry.penalty, 0);
}

function unmetRequirements(mask: number, plan: Plan): { requirement: UnmetRequirement; penalty: number }[] {
  const unmet: { requirement: UnmetRequirement; penalty: number }[] = [];
  if (plan.requireSights && !(mask & OPTIC)) {
    const aims = plan.irons ? (mask & plan.irons) === plan.irons : !plan.anySight || (mask & (FRONT | REAR)) !== 0;
    if (!aims) unmet.push({ requirement: "sights", penalty: SIGHTS_PENALTY });
  }
  switch (plan.style) {
    case "explicit":
      if (!(mask & STYLED)) unmet.push({ requirement: "optic", penalty: REQUEST_PENALTY });
      break;
    case "auto":
      if (!(mask & OPTIC)) unmet.push({ requirement: "optic", penalty: AUTO_OPTIC_PENALTY });
      else if (!(mask & STYLED)) unmet.push({ requirement: "optic", penalty: AUTO_MAGNIFIED_PENALTY });
      break;
    case "keep":
      if (!(mask & OPTIC)) unmet.push({ requirement: "optic", penalty: REQUEST_PENALTY });
      break;
    case "none":
      if (mask & OPTIC) unmet.push({ requirement: "optic", penalty: REQUEST_PENALTY });
      break;
  }
  if (plan.suppressed && !(mask & SUPPRESSOR)) unmet.push({ requirement: "suppressor", penalty: REQUEST_PENALTY });
  return unmet;
}

/** The best whole build: each choice's value less what it lacks. */
function solveRoot(root: BuildNode, at: PresetPath | null, pass: Pass): Solved {
  let best: Solved | null = null;
  for (const choice of solveFixed(root, [], at, pass)) {
    const lacking = requirementPenalty(choice.mask, pass.plan);
    const total = lacking ? { ...choice, value: choice.value - lacking, penalty: choice.penalty - lacking } : choice;
    if (!best || total.value > best.value) best = total;
  }
  return best!;
}

/** Sight roles of the parts in a build. */
function sightBits(root: BuildNode, lookup: ItemLookup) {
  let bits = 0;
  const walk = (node: BuildNode) => {
    const item = lookup.get(node.itemId);
    if (!isDetailed(item)) return;
    for (const slot of item.slots) {
      const child = childAt(node, slot.id);
      if (!child) continue;
      const role = sightRole(lookup.get(child.itemId), slot.nameId);
      bits |= role === "optic" ? OPTIC : role === "front" ? FRONT : role === "rear" ? REAR : 0;
      walk(child);
    }
  };
  walk(root);
  return bits;
}

/** Sight roles of the parts the default preset installs. */
function presetSightBits(weaponId: string, paths: PresetPath, lookup: ItemLookup) {
  let bits = 0;
  const walk = (itemId: string, at: PresetPath, depth: number) => {
    const item = lookup.get(itemId);
    if (!isDetailed(item) || depth > MAX_BUILD_TREE_DEPTH) return;
    for (const slot of item.slots) {
      const below = at.children.get(slot.id);
      if (!below) continue;
      for (const childId of below.items) {
        const role = sightRole(lookup.get(childId), slot.nameId);
        bits |= role === "optic" ? OPTIC : role === "front" ? FRONT : role === "rear" ? REAR : 0;
        walk(childId, below, depth + 1);
      }
    }
  };
  walk(weaponId, paths, 0);
  return bits;
}

function makePlan(root: BuildNode, weapon: GunItem, lookup: ItemLookup, options: OptimizeOptions): Plan {
  const requireSights = options.keepSights ?? true;
  const start = sightBits(root, lookup);
  const factory = options.preset ? presetSightBits(root.itemId, options.preset.paths, lookup) : 0;
  // The factory gun is known to aim; without its sights, the build as it was.
  const reference = factory & (FRONT | REAR) ? factory : start;
  const irons = reference & (FRONT | REAR);
  const anySight = irons === 0 && ((start | factory) & OPTIC) !== 0;
  let style: StyleRule = null;
  let match: Plan["match"] = null;
  if (options.optic === "none") style = "none";
  else if (options.optic) {
    style = "explicit";
    match = options.optic;
  } else if (requireSights && isMarksmanRifle(weapon)) {
    style = "auto";
    match = "magnified";
  } else if (requireSights && start & OPTIC) style = "keep";
  const suppressed = options.suppressed === true;
  let tracked = 0;
  if (requireSights) tracked |= SIGHT_BITS;
  if (style) tracked |= OPTIC;
  if (match) tracked |= STYLED;
  if (suppressed) tracked |= SUPPRESSOR;
  return {
    tracked,
    requireSights,
    irons,
    anySight,
    style,
    match,
    suppressed,
    penalizeNewOptics: requireSights && (style === null || style === "none"),
    harmful: style === "none" ? OPTIC : 0,
  };
}

/** Which requirements a finished build misses, read from its parts. */
function buildUnmet(root: BuildNode, lookup: ItemLookup, plan: Plan): UnmetRequirement[] {
  let mask = 0;
  const walk = (node: BuildNode) => {
    const item = lookup.get(node.itemId);
    if (!isDetailed(item)) return;
    for (const slot of item.slots) {
      const child = childAt(node, slot.id);
      if (!child) continue;
      const part = lookup.get(child.itemId);
      if (part) mask |= partBits(part, slot.nameId, plan);
      walk(child);
    }
  };
  walk(root);
  return unmetRequirements(mask, plan).map((entry) => entry.requirement);
}

function repairOptions(conflict: BuildConflict, fixed: Set<BuildNode>): Ban[] {
  const options: Ban[] = [];
  const sourceFree = !fixed.has(conflict.source.node);
  const otherFree = !fixed.has(conflict.other.node);
  if (sourceFree) options.push({ items: conflict.source.node.itemId });
  if (conflict.kind === "item" && otherFree) options.push({ items: conflict.other.node.itemId });
  if (conflict.kind === "slot" && otherFree && conflict.slotId) options.push({ slots: conflict.slotId });
  return options;
}

/**
 * The parts that could go where side is and would still clash with other: side's own item and
 * every alternative for its slot that conflicts with other's item or blocks other's slot. Null
 * when side is a part the solve kept, or other blocks side's whole slot (only emptying it helps,
 * which the one-ban repair already tries).
 */
function clashingFamily(root: BuildNode, side: PlacedPart, other: PlacedPart, fixed: Set<BuildNode>, lookup: ItemLookup) {
  if (fixed.has(side.node) || !side.slotId) return null;
  const parent = nodeAt(root, side.path.slice(0, -1));
  const parentItem = parent ? lookup.get(parent.itemId) : undefined;
  const slot = isDetailed(parentItem) ? parentItem.slots.find((entry) => entry.id === side.slotId) : undefined;
  const otherItem = lookup.get(other.node.itemId);
  if (!slot || !otherItem || otherItem.conflictingSlotIds.includes(side.slotId)) return null;
  const family = new Set([side.node.itemId]);
  for (const id of slot.allowedItemIds) {
    const candidate = lookup.get(id);
    if (!candidate) continue;
    if (
      candidate.conflictingItemIds.includes(other.node.itemId) ||
      otherItem.conflictingItemIds.includes(id) ||
      (other.slotId !== null && candidate.conflictingSlotIds.includes(other.slotId))
    ) {
      family.add(id);
    }
  }
  return family;
}

/**
 * Bans for the rescue: for each side of the conflict, that part and every alternative in its slot
 * that clashes with the other side the same way. Banning one part at a time can loop through a
 * long family of clashing alternatives, such as the stocks a grip/buttstock conflicts with, and
 * never try replacing the part they all clash with.
 */
function familyBans(root: BuildNode, conflict: BuildConflict, fixed: Set<BuildNode>, lookup: ItemLookup): Set<string>[] {
  const bans = [clashingFamily(root, conflict.source, conflict.other, fixed, lookup)];
  if (conflict.kind === "item") bans.push(clashingFamily(root, conflict.other, conflict.source, fixed, lookup));
  return bans.filter((ban): ban is Set<string> => ban !== null);
}

function signature(restrictions: Restrictions) {
  return `${[...restrictions.items].sort().join(",")}|${[...restrictions.slots].sort().join(",")}`;
}

const NO_RESTRICTIONS: Restrictions = { items: new Set(), slots: new Set() };

function unrestricted(restrictions: Restrictions) {
  return restrictions.items.size === 0 && restrictions.slots.size === 0;
}

/** Slot paths (joined) of the parts a solve kept as they were. */
function fixedPaths(root: BuildNode, fixed: Set<BuildNode>) {
  const paths = new Set<string>();
  const walk = (node: BuildNode, path: string[]) => {
    if (fixed.has(node)) paths.add(path.join("/"));
    for (const [slotId, child] of Object.entries(node.slots)) walk(child, [...path, slotId]);
  };
  walk(root, []);
  return paths;
}

/** Conflicts with at least one part the optimiser chose. */
function chosenConflicts(root: BuildNode, lookup: ItemLookup, kept: Set<string>) {
  return findConflicts(root, lookup).filter(
    (entry) => !kept.has(entry.source.path.join("/")) || !kept.has(entry.other.path.join("/"))
  );
}

/** The part at a path replaced by what a solve of that slot alone picks; null when nothing fits. */
type Refill = (root: BuildNode, path: string[]) => { node: BuildNode; value: number } | null;

/**
 * The last line against conflicts: removes the optimiser's side of each conflict left (the part
 * in an optional slot when it can), so a returned build never holds two parts that can't coexist.
 * When both sides fill required slots, one is replaced by a part that fits the rest of the build
 * instead, and a required slot is left empty only when neither has a part that fits.
 */
function stripConflicts(root: BuildNode, lookup: ItemLookup, kept: Set<string>, refill: Refill): BuildNode {
  let current = root;
  for (let round = 0; round < MAX_BUILD_TREE_NODES; round += 1) {
    const left = chosenConflicts(current, lookup, kept);
    const conflict = left[0];
    if (!conflict) return current;
    const sides = [conflict.source, conflict.other].filter((side) => !kept.has(side.path.join("/")) && side.path.length > 0);
    if (sides.length === 0) return current;
    const optional = sides.find((side) => !requiredAt(current, side.path, lookup));
    if (optional) {
      current = removeMod(current, optional.path);
      continue;
    }
    let replaced: ReturnType<Refill> = null;
    for (const side of sides) {
      const candidate = refill(current, side.path);
      if (!candidate || chosenConflicts(candidate.node, lookup, kept).length >= left.length) continue;
      if (!replaced || candidate.value > replaced.value) replaced = candidate;
    }
    current = replaced ? replaced.node : removeMod(current, sides[0].path);
  }
  return current;
}

/**
 * Bans that keep a part from clashing with a build: every item that conflicts with a part
 * installed (either way round) or blocks an occupied slot, and every slot an installed part blocks.
 */
function clashesWith(root: BuildNode, lookup: ItemLookup): Restrictions {
  const installed = installedOutside(root, undefined);
  const slots = new Set<string>();
  const conflicting = new Set<string>();
  for (const id of installed.itemSet) {
    const item = lookup.get(id);
    item?.conflictingSlotIds.forEach((slotId) => slots.add(slotId));
    item?.conflictingItemIds.forEach((other) => conflicting.add(other));
  }
  const items = new Set<string>();
  for (const item of lookup.values()) {
    if (
      conflicting.has(item.id) ||
      item.conflictingItemIds.some((id) => installed.itemSet.has(id)) ||
      item.conflictingSlotIds.some((slotId) => installed.slots.has(slotId))
    ) {
      items.add(item.id);
    }
  }
  return { items, slots };
}

function requiredAt(root: BuildNode, path: string[], lookup: ItemLookup) {
  let node: BuildNode | undefined = root;
  for (const slotId of path.slice(0, -1)) node = node ? childAt(node, slotId) : undefined;
  const parent = node ? lookup.get(node.itemId) : undefined;
  const slot = isDetailed(parent) ? parent.slots.find((entry) => entry.id === path.at(-1)) : undefined;
  return Boolean(slot && (slot.required || isMagazineSlot(slot)));
}

export async function optimizeBuild(
  root: BuildNode,
  lookup: ItemLookup,
  options: OptimizeOptions,
  control: OptimizeControl = {}
): Promise<OptimizeResult> {
  const weapon = lookup.get(root.itemId);
  if (!isDetailed(weapon)) throw new Error("Weapon details are not loaded yet.");
  const budget =
    typeof options.budget === "number" && Number.isFinite(options.budget) && options.budget >= 0
      ? options.budget
      : null;
  const blend = options.blend ?? null;
  const settings: Settings = {
    goal: options.goal,
    priceSources: options.priceSources,
    replaceExisting: options.replaceExisting ?? true,
    allowUnpriced: options.allowUnpriced ?? false,
    target: options.target ?? null,
    ammoId: options.ammoId ?? null,
    requireMagazine: options.requireMagazine ?? true,
    blend,
    minMagazineCapacity:
      options.minMagazineCapacity === undefined
        ? installedMagazineCapacity(root, lookup)
        : options.minMagazineCapacity,
    priceWeight: priceWeight(options.goal, budget, blend),
  };
  const plan = makePlan(root, weapon, lookup, options);
  const pause = control.pause ?? timeSlicedPause();
  let evaluations = 0;

  async function evaluate(
    mode: PriceMode,
    lambda: number,
    restrictions: Restrictions,
    parent: { memo: Memo; ban: Ban } | null
  ): Promise<Evaluation> {
    control.signal?.throwIfAborted();
    const pass: Pass = {
      lookup,
      mode,
      options: settings,
      plan,
      lambda,
      restrictions,
      memo: new Map(),
      parent: parent ? { ...parent, contains: new Map() } : null,
      stack: new Set(),
      fixed: new Set(),
    };
    const solved = solveRoot(root, mode.owned?.paths ?? null, pass);
    const conflicts = findConflicts(solved.node, lookup).filter(
      (conflict) => !pass.fixed.has(conflict.source.node) || !pass.fixed.has(conflict.other.node)
    );
    evaluations += 1;
    control.onProgress?.(evaluations);
    await pause();
    return {
      solved,
      mode,
      lambda,
      fixed: pass.fixed,
      conflicts,
      restrictions,
      rank: solved.value - conflicts.length * CONFLICT_PENALTY,
      memo: pass.memo,
    };
  }

  /** The best build at one lambda: a solve, then a beam search that bans parts to repair conflicts. */
  async function solveAt(mode: PriceMode, lambda: number, initial: Restrictions = NO_RESTRICTIONS): Promise<Evaluation> {
    const start = await evaluate(mode, lambda, initial, null);
    let best = start;
    let beam = [start];
    const seen = new Set([signature(start.restrictions)]);
    const expand = async (states: Evaluation[]) => {
      const next: Evaluation[] = [];
      for (const state of states) {
        const conflict = state.conflicts.find((entry) => repairOptions(entry, state.fixed).length > 0);
        if (!conflict) continue;
        for (const option of repairOptions(conflict, state.fixed)) {
          const restrictions: Restrictions = {
            items: option.items ? new Set([...state.restrictions.items, option.items]) : state.restrictions.items,
            slots: option.slots ? new Set([...state.restrictions.slots, option.slots]) : state.restrictions.slots,
          };
          const key = signature(restrictions);
          if (seen.has(key)) continue;
          seen.add(key);
          next.push(await evaluate(mode, lambda, restrictions, { memo: state.memo, ban: option }));
        }
      }
      return next.sort((a, b) => b.rank - a.rank);
    };
    for (let round = 0; round < MAX_REPAIR_ROUNDS; round += 1) {
      const next = await expand(beam);
      if (next.length === 0) break;
      beam = next.slice(0, BEAM_WIDTH);
      if (beam[0].rank > best.rank) best = beam[0];
      // Bans only take choices away, so a state's value bounds every repair of it: stop once no
      // state in the beam can beat the best clean build.
      if (best.conflicts.length === 0 && beam.every((state) => state.solved.value <= best.rank)) break;
    }
    // Still conflicted: keep repairing the best state alone, a ban at a time, until it's clean.
    for (let round = 0; best.conflicts.length > 0 && round < MAX_EXTRA_REPAIR_ROUNDS; round += 1) {
      const next = await expand([best]);
      if (next.length === 0) break;
      const cleaner = next.find((state) => state.conflicts.length < best.conflicts.length) ?? next[0];
      if (cleaner.conflicts.length > best.conflicts.length) break;
      best = cleaner;
    }
    if (best.conflicts.length > 0) {
      const rescued = await rescue(mode, lambda, best === start ? [start] : [best, start]);
      if (rescued && rescued.rank > best.rank) best = rescued;
    }
    return best;
  }

  /**
   * The last try at a clean build when one ban at a time didn't get there: a small beam search
   * whose repairs ban a part together with every alternative that clashes the same way. Starts
   * from the repair's best state and from the unrepaired solve, and returns the best clean build
   * found, if any.
   */
  async function rescue(mode: PriceMode, lambda: number, seeds: Evaluation[]): Promise<Evaluation | null> {
    let found: Evaluation | null = null;
    let beam = seeds;
    const seen = new Set(seeds.map((state) => signature(state.restrictions)));
    for (let round = 0; round < MAX_RESCUE_ROUNDS; round += 1) {
      const next: Evaluation[] = [];
      for (const state of beam) {
        const root = state.solved.node;
        const conflict = state.conflicts.find((entry) => familyBans(root, entry, state.fixed, lookup).length > 0);
        if (!conflict) continue;
        for (const ban of familyBans(root, conflict, state.fixed, lookup)) {
          const restrictions: Restrictions = { items: new Set([...state.restrictions.items, ...ban]), slots: state.restrictions.slots };
          const key = signature(restrictions);
          if (seen.has(key)) continue;
          seen.add(key);
          next.push(await evaluate(mode, lambda, restrictions, { memo: state.memo, ban: { family: ban } }));
        }
      }
      if (next.length === 0) break;
      next.sort((a, b) => b.rank - a.rank);
      for (const state of next) {
        if (state.conflicts.length === 0 && (!found || state.rank > found.rank)) found = state;
      }
      beam = next.slice(0, BEAM_WIDTH);
      if (found && beam.every((state) => state.solved.value <= found!.rank)) break;
    }
    return found;
  }

  // The goal's value without the budget's price penalty, comparable across lambdas and price modes.
  const objective = (evaluation: Evaluation) =>
    evaluation.solved.value +
    (evaluation.lambda * evaluation.solved.cost) / 1000 -
    evaluation.conflicts.length * CONFLICT_PENALTY;

  // The penalties and bonuses in an evaluation's objective, conflicts included.
  const penaltyTier = (evaluation: Evaluation) => evaluation.solved.penalty - evaluation.conflicts.length * CONFLICT_PENALTY;

  /**
   * The cheapest-lambda search for a build within budget: doubles lambda until a build fits, then
   * bisects for the best one that does. start is the solve at lambda 0, which didn't fit.
   *
   * With warmStart, each step starts its conflict repair from the bans the previous step ended
   * with, since neighbouring lambdas usually need the same repairs. Those bans can be ones the new
   * lambda no longer needs, so a step whose answer has a penalty-level problem (an emptied
   * required or kept slot, a conflict left, or penalties worse than the last fresh solve's) is
   * solved again from scratch, keeping the better answer.
   */
  async function searchBudget(mode: PriceMode, start: Evaluation, budget: number, warmStart: boolean) {
    let previous = start;
    let fresh = start;
    const solveStep = async (lambda: number) => {
      if (!warmStart || unrestricted(previous.restrictions)) {
        previous = fresh = await solveAt(mode, lambda);
        return previous;
      }
      const warm = await solveAt(mode, lambda, previous.restrictions);
      previous = warm;
      if (warm.conflicts.length > 0 || warm.solved.emptied > 0 || penaltyTier(warm) < penaltyTier(fresh)) {
        fresh = await solveAt(mode, lambda);
        // On a tie, the fresh solve: the answer without a warm start.
        previous = fresh.rank >= warm.rank ? fresh : warm;
      }
      return previous;
    };
    let low = 0;
    let high = 1e-3;
    let feasible: Evaluation | null = null;
    let cheapest = start;
    while (high <= MAX_LAMBDA) {
      const attempt = await solveStep(high);
      if (attempt.solved.cost < cheapest.solved.cost) cheapest = attempt;
      if (attempt.solved.cost <= budget) {
        feasible = attempt;
        break;
      }
      low = high;
      high *= 4;
    }
    if (!feasible) return { evaluation: cheapest, withinBudget: false };
    for (let step = 0; step < BUDGET_STEPS; step += 1) {
      const middle = (low + high) / 2;
      const attempt = await solveStep(middle);
      if (attempt.solved.cost <= budget) {
        high = middle;
        if (objective(attempt) > objective(feasible)) feasible = attempt;
      } else {
        low = middle;
      }
    }
    return { evaluation: feasible, withinBudget: true };
  }

  async function solveMode(mode: PriceMode) {
    const start = await solveAt(mode, 0);
    if (budget === null || start.solved.cost <= budget) return { evaluation: start, withinBudget: true };
    // A warm start changes the steps the search takes, and a different path can end on a worse
    // build as well as a better one. So the search runs both ways and the warm-started build is
    // used only when it is better: within budget where the plain search's isn't, or a higher
    // score. The result is never worse than the plain search's.
    const plain = await searchBudget(mode, start, budget, false);
    const warm = await searchBudget(mode, start, budget, true);
    const warmIsBetter =
      warm.withinBudget && (!plain.withinBudget || objective(warm.evaluation) > objective(plain.evaluation));
    return warmIsBetter ? warm : plain;
  }

  let best: Awaited<ReturnType<typeof solveMode>> | null = null;
  for (const mode of priceModes(weapon, options)) {
    const solved = await solveMode(mode);
    const better =
      !best ||
      (solved.withinBudget !== best.withinBudget
        ? solved.withinBudget
        : solved.withinBudget
          ? objective(solved.evaluation) > objective(best.evaluation)
          : solved.evaluation.solved.cost < best.evaluation.solved.cost);
    if (better) best = solved;
  }
  const chosen = best!.evaluation;

  // Refills a slot the strip would empty: that slot alone is solved again, at the chosen build's
  // price mode and lambda, with the rest of the build kept and every clashing part banned.
  const refill: Refill = (current, path) => {
    const stripped = removeMod(current, path);
    const pass: Pass = {
      lookup,
      mode: chosen.mode,
      options: { ...settings, target: { parentPath: path.slice(0, -1), slotId: path.at(-1)! } },
      plan,
      lambda: chosen.lambda,
      restrictions: clashesWith(stripped, lookup),
      memo: new Map(),
      parent: null,
      stack: new Set(),
      fixed: new Set(),
    };
    const solved = solveRoot(stripped, chosen.mode.owned?.paths ?? null, pass);
    return nodeAt(solved.node, path) ? { node: solved.node, value: solved.value } : null;
  };
  const kept = fixedPaths(chosen.solved.node, chosen.fixed);
  const result = chosen.conflicts.length ? stripConflicts(chosen.solved.node, lookup, kept, refill) : chosen.solved.node;
  if (collectItemIds(result).length > MAX_BUILD_TREE_NODES) {
    throw new Error("The optimised build is larger than the supported size.");
  }
  // Priced as the build is bought, which can't cost more than the mode it was solved in.
  const costRUB = planPurchase(result, lookup, options.priceSources, options).costRUB;
  const conflicts = result === chosen.solved.node ? chosen.conflicts.length : chosenConflicts(result, lookup, kept).length;
  return {
    root: result,
    costRUB,
    withinBudget: budget === null || costRUB <= budget,
    changed: !treesEqual(root, result),
    conflicts,
    evaluations,
    objective: objective(chosen),
    unmet: buildUnmet(result, lookup, plan),
  };
}

function priceModes(weapon: GunItem, options: OptimizeOptions): PriceMode[] {
  if (!options.preset) return [{ weaponPrice: effectivePrice(weapon, options.priceSources), owned: null }];
  const { bare, preset } = weaponChoices(weapon, options.priceSources, options.limits ?? null);
  const modes: PriceMode[] = [];
  if (bare || !preset) modes.push({ weaponPrice: bare?.priceRUB ?? null, owned: null });
  if (preset) modes.push({ weaponPrice: preset.priceRUB, owned: options.preset });
  return modes;
}
