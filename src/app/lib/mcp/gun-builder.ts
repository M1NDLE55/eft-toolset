import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { getPreset } from "@/app/lib/api/tarkov-server";
import type { BuildItemData, BuildNode, ModSlotDef, PriceSources } from "@/app/lib/types/gunBuilder";
import { filterCatalog } from "@/app/lib/search/filter-catalog";
import { MAX_CANDIDATES } from "@/app/lib/search/item-reference";
import { normalizeText } from "@/app/lib/search/normalize-text";
import { ammoOptions } from "@/app/lib/builds/ammo";
import { diffBuildTrees, statDeltas } from "@/app/lib/builds/compare";
import { conflictReason, installedOutside, placedParts } from "@/app/lib/builds/conflicts";
import {
  isCarrier,
  isSuppressor,
  OPTIC_STYLES,
  opticKind,
  opticMatches,
  optimizeBuild,
  type OptimizeGoal,
  type OptimizeOptions,
  type OptimizeResult,
  type UnmetRequirement,
} from "@/app/lib/builds/optimizer";
import { OptimizerBusyError, releaseOptimizerSlot, tryAcquireOptimizerSlot } from "@/app/lib/builds/optimizer-slots";
import { reconstructPresetTree } from "@/app/lib/builds/presets";
import { presetParts } from "@/app/lib/builds/purchase";
import { effectivePrice, offerLabel, traderLabel } from "@/app/lib/builds/price";
import {
  AmbiguousReferenceError,
  AmbiguousSlotError,
  ambiguousReference,
  asCatalog,
  collectPaths,
  installPart,
  isSlotNamed,
  itemName,
  partsForSlotNamed,
  pathOf,
  pickAmongSlots,
  resolveAmmo,
  resolveBuild,
  resolveSlotPath,
  resolveSlotToEmpty,
  resolveWeapon,
  weaponsFitting,
  routesToSlot,
  SlotNotReachedError,
  slotLabel,
  slotsNamed,
  type BuildSource,
  type PartLookup,
} from "@/app/lib/builds/resolve";
import { buildShoppingList, formatShoppingList } from "@/app/lib/builds/shopping";
import { computeStats, isDetailed } from "@/app/lib/builds/stats";
import { childAt, removeMod } from "@/app/lib/builds/tree";
import { NOT_FOUND } from "@/app/lib/input-error";
import {
  caliberId,
  describeBuild,
  formatCaliber,
  itemRow,
  priceNote,
  projectAmmo,
  projectStats,
} from "./build-projection";
import { loadBuildPricing, purchaseContext } from "./build-prices";
import { InputError, round, signalWithDeadline, type ToolContext } from "./context";
import {
  compareBuildsOutput,
  evaluateBuildOutput,
  getAmmoOptionsOutput,
  getSlotOptionsOutput,
  getWeaponOutput,
  listWeaponsOutput,
  modifyBuildOutput,
  optimizeBuildOutput,
} from "./output-schemas";
import { toolDefiner } from "./define-tool";
import { buildInputSchema, gameModeSchema, offsetSchema, page, priceSourcesSchema, saveToSchema, slotPathSchema } from "./schemas";
import { expandBuildInput, saveBuildTo } from "./account-tools";
import { itemUrl, loadBuildSource } from "./sources";
import { caliberSlug } from "@/app/lib/seo/ammo";

const OPTIMIZE_TIMEOUT_MS = 20_000;

/** The weapon's calibre name and its /ammo/<calibre> page, or nothing when it has no calibre. */
export function caliberPage(origin: string, caliber: string | null | undefined): { caliber: string; ammoPageUrl: string } | null {
  const name = formatCaliber(caliber);
  const slug = name ? caliberSlug(name) : "";
  return name && slug ? { caliber: name, ammoPageUrl: `${origin}/ammo/${slug}` } : null;
}

/** One optimiser time limit per tool call, shared by every optimiser run in that call. */
function optimizerDeadline(context: ToolContext) {
  return signalWithDeadline(context.signal, OPTIMIZE_TIMEOUT_MS);
}

/** Runs the optimiser; running out of its time limit surfaces as an error the model can act on. */
async function runOptimizer(
  root: BuildNode,
  lookup: BuildSource["lookup"],
  options: OptimizeOptions,
  deadline: AbortSignal,
  context: ToolContext
) {
  // Nothing wrong with the request: a retryable "busy" error, so callers send it again shortly.
  if (!tryAcquireOptimizerSlot()) {
    throw new OptimizerBusyError("The optimiser is busy with other builds. Try again in a few seconds.");
  }
  try {
    return await optimizeBuild(root, lookup, options, { signal: deadline });
  } catch (error) {
    if (deadline.aborted && !context.signal.aborted) {
      throw new InputError(
        "The optimiser ran out of time. Narrow it with slotPath, keepInstalledParts, or a single price source."
      );
    }
    throw error;
  } finally {
    releaseOptimizerSlot();
  }
}

const itemReference = z.string().min(1).max(200);

function formatRoubles(value: number) {
  return `${Math.round(value).toLocaleString("en-US")} RUB`;
}

/** Parts listed when a name is several of a kind that fit a build. */
const MAX_FITTING_NAMED = 8;

/** Cheapest parts named per route in a slot error. */
const ROUTE_PARTS = 3;

/**
 * The slot a slotPath names; when it hangs off a part that isn't installed (a scope on a
 * mount), the error lists the empty slots that lead to it and the cheapest parts for each, so
 * the caller can install them with modify_build rather than guess.
 */
function slotOrRoutes(root: BuildNode, lookup: PartLookup, slotPath: readonly string[], sources: Parameters<typeof effectivePrice>[1]) {
  try {
    return resolveSlotPath(root, lookup, slotPath);
  } catch (error) {
    if (!(error instanceof SlotNotReachedError)) throw error;
    const routes = routesToSlot(root, lookup, error.segment);
    if (!routes.length) throw error;
    const emptySlots = routes.map((route) => {
      const parts = route.partIds
        .flatMap((id) => {
          const part = lookup.get(id);
          return part ? [{ id, name: part.name, priceRUB: effectivePrice(part, sources) }] : [];
        })
        .toSorted((a, b) => (a.priceRUB ?? Number.POSITIVE_INFINITY) - (b.priceRUB ?? Number.POSITIVE_INFINITY))
        .slice(0, ROUTE_PARTS);
      return { slotPath: route.slotPath, slot: route.label, steps: route.steps, parts, ...(route.nextSlot ? { thenSlot: route.nextSlot } : {}) };
    });
    const first = emptySlots[0];
    const how = `install ${first.parts[0].name} in ${first.slot} (slotPath ${JSON.stringify(first.slotPath)})${first.thenSlot ? `, then a part in its ${first.thenSlot} slot` : ""}`;
    throw new InputError(
      `${error.message} "${error.segment}" can be reached through an empty slot: for example ${how}, with modify_build. details.emptySlots lists the ways.`,
      { emptySlots },
      // The slots the message lists, and any more that details.emptySlots does.
      { reason: "not_found", offered: error.listed.length + emptySlots.filter(({ slot }) => !error.listed.includes(slot)).length }
    );
  }
}

/** Kinds of part a build can be searched for across all the mounts that can hold one. */
const PART_CATEGORIES = ["suppressor", "optic", "red_dot", "holo", "lpvo", "scope"] as const;
type PartCategory = (typeof PART_CATEGORIES)[number];

const partCategorySchema = z
  .enum(PART_CATEGORIES)
  .describe("A kind of part, found anywhere on the build.");

/** What a plain-words query like "red dot" or "silencer" asks for, if it names a kind of part. */
function categoryFromQuery(query: string | undefined): PartCategory | null {
  const text = normalizeText(query ?? "").replace(/[^a-z0-9]+/g, " ").trim();
  if (!text) return null;
  if (/^(?:red ?dots?|reflex(?: sights?)?|collimators?|red ?dot sights?)$/.test(text)) return "red_dot";
  if (/^(?:holo|holos|holographic(?: sights?)?)$/.test(text)) return "holo";
  if (/^(?:lpvos?|low power(?: variable)?(?: optics?| scopes?)?)$/.test(text)) return "lpvo";
  if (/^(?:scopes?|riflescopes?|magnified(?: optics?| scopes?)?|sniper scopes?)$/.test(text)) return "scope";
  if (/^(?:optics?|sights?|optical sights?)$/.test(text)) return "optic";
  if (/^(?:suppressors?|silencers?|sound suppressors?|cans?)$/.test(text)) return "suppressor";
  return null;
}

function categoryMatcher(category: PartCategory): (item: BuildItemData) => boolean {
  switch (category) {
    case "suppressor":
      return (item) => isSuppressor(item) && !/barrel/i.test(item.name);
    case "optic":
      return (item) => item.sight === "optic" && opticKind(item) !== "special";
    default:
      return (item) => opticMatches(item, category);
  }
}

// Slots a route may pass through below its first part: the ones mounts and muzzle devices hang in.
const ROUTE_SLOT = /^mod_(?:scope|mount|muzzle|tactical|sight_rear|sight_front)/;
// Parts in a route, the wanted part included: rings on a rail on a mount is as deep as it goes.
const MAX_ROUTE_PARTS = 4;
const MAX_ROUTE_CANDIDATES = 400;

interface RouteStep {
  slot: ModSlotDef;
  slotPath: string[];
  item: BuildItemData;
  priceRUB: number | null;
}

interface PartRoute {
  target: BuildItemData;
  /** Parts to install in order, mounts first and the wanted part last. */
  steps: RouteStep[];
  /** The installed part the first step replaces, if any. */
  replaces: BuildNode | null;
  /** Null when a part in the route has no price from the sources. */
  totalPriceRUB: number | null;
  conflict: string | null;
}

interface Chain {
  price: number;
  priced: boolean;
  links: { slot: ModSlotDef; item: BuildItemData }[];
}

/**
 * Every way to fit a matching part into the build: straight into a slot, or on the mounts,
 * rails or muzzle adapters it needs, through any slot of the build (an empty one, or one whose
 * part the route replaces). Keeps the cheapest route per part, of those `accepts` allows.
 */
function findPartRoutes(
  root: BuildNode,
  lookup: PartLookup,
  matches: (item: BuildItemData) => boolean,
  sources: PriceSources,
  within: string[] | null,
  accepts: (route: PartRoute) => boolean = () => true
): PartRoute[] {
  const priceOf = (item: BuildItemData) => effectivePrice(item, sources);
  const chainMemo = new Map<string, Map<string, Chain>>();
  // The cheapest chains from inside a part down to each matching part, by its id.
  const chainsFrom = (item: BuildItemData, depth: number): Map<string, Chain> => {
    const key = `${item.id}|${depth}`;
    const known = chainMemo.get(key);
    if (known) return known;
    const result = new Map<string, Chain>();
    chainMemo.set(key, result);
    if (depth >= MAX_ROUTE_PARTS) return result;
    for (const slot of item.slots) {
      if (!ROUTE_SLOT.test(slot.nameId)) continue;
      for (const id of new Set(slot.allowedItemIds)) {
        const part = lookup.get(id);
        if (!isDetailed(part)) continue;
        const price = priceOf(part);
        const offer = (chain: Chain) => {
          const target = chain.links.at(-1)!.item.id;
          const previous = result.get(target);
          const better =
            !previous ||
            (chain.priced !== previous.priced ? chain.priced : chain.price < previous.price || (chain.price === previous.price && chain.links.length < previous.links.length));
          if (better) result.set(target, chain);
        };
        if (matches(part)) offer({ price: price ?? 0, priced: price !== null, links: [{ slot, item: part }] });
        else if (part.slots.length && (isCarrier(part, slot.nameId) || slot.nameId.startsWith("mod_muzzle"))) {
          for (const sub of chainsFrom(part, depth + 1).values()) {
            offer({
              price: (price ?? 0) + sub.price,
              priced: price !== null && sub.priced,
              links: [{ slot, item: part }, ...sub.links],
            });
          }
        }
      }
    }
    return result;
  };

  const best = new Map<string, PartRoute>();
  const consider = (route: PartRoute) => {
    if (!accepts(route)) return;
    const previous = best.get(route.target.id);
    const rank = (entry: PartRoute) => [entry.conflict ? 1 : 0, entry.totalPriceRUB === null ? 1 : 0, entry.replaces ? 1 : 0, entry.totalPriceRUB ?? 0, entry.steps.length];
    if (!previous) return best.set(route.target.id, route);
    const [a, b] = [rank(route), rank(previous)];
    for (let index = 0; index < a.length; index += 1) {
      if (a[index] !== b[index]) {
        if (a[index] < b[index]) best.set(route.target.id, route);
        return;
      }
    }
  };
  const insideWithin = (path: string[]) =>
    !within || (path.length >= within.length && within.every((part, index) => path[index] === part));
  const walk = (node: BuildNode, path: string[]) => {
    const item = lookup.get(node.itemId);
    if (!isDetailed(item)) return;
    for (const slot of item.slots) {
      const slotPath = [...path, slot.id];
      const current = childAt(node, slot.id);
      if (current) walk(current, slotPath);
      if (!insideWithin(slotPath)) continue;
      // A route may replace a mount or muzzle device, or an empty slot's nothing; not a part
      // the gun needs, such as a handguard or a barrel, unless it's the slot asked about.
      const replaceable = !current || ROUTE_SLOT.test(slot.nameId) || slot.nameId.startsWith("mod_reciever") || (within && within.length === slotPath.length);
      if (!replaceable) continue;
      const installed = installedOutside(root, current);
      for (const id of new Set(slot.allowedItemIds)) {
        const part = lookup.get(id);
        if (!isDetailed(part) || part.id === current?.itemId && !matches(part)) continue;
        const price = priceOf(part);
        const chains: Chain[] = matches(part)
          ? [{ price: price ?? 0, priced: price !== null, links: [] }]
          : part.slots.length
            ? [...chainsFrom(part, 1).values()].map((sub) => ({ price: (price ?? 0) + sub.price, priced: price !== null && sub.priced, links: sub.links }))
            : [];
        for (const chain of chains) {
          const steps: RouteStep[] = [{ slot, slotPath, item: part, priceRUB: price }];
          let at = slotPath;
          for (const link of chain.links) {
            at = [...at, link.slot.id];
            steps.push({ slot: link.slot, slotPath: at, item: link.item, priceRUB: priceOf(link.item) });
          }
          const conflict = steps.map((step) => conflictReason(step.item, step.slotPath.at(-1)!, installed, lookup)).find(Boolean) ?? null;
          consider({
            target: steps.at(-1)!.item,
            steps,
            replaces: current ?? null,
            totalPriceRUB: chain.priced ? chain.price : null,
            conflict,
          });
          if (best.size > MAX_ROUTE_CANDIDATES) return;
        }
      }
    }
  };
  walk(root, []);
  return [...best.values()];
}

/** Applies a route: installs each of its parts in turn. */
function installRoute(root: BuildNode, lookup: PartLookup, route: PartRoute) {
  let current = root;
  for (const step of route.steps) current = installPart(current, lookup, step.slotPath, step.item.id).root;
  return current;
}

/**
 * The route modify_build installs for a kind of part with no part named: the best stats for the
 * money among buyable routes without a conflict (a suppressor's recoil and ergonomics; for an
 * optic, ergonomics and price).
 */
function pickRoute(routes: PartRoute[], category: PartCategory): PartRoute | null {
  const score = (route: PartRoute) => {
    const parts = route.steps.map((step) => step.item);
    const ergo = parts.reduce((sum, part) => sum + part.ergonomics, 0);
    const recoil = parts.reduce((sum, part) => sum - part.recoilModifier * 100, 0);
    const price = (route.totalPriceRUB ?? 0) / 1000;
    return category === "suppressor" ? recoil + ergo * 0.4 - price * 0.05 : ergo * 0.5 - price * 0.1;
  };
  const usable = routes.filter((route) => !route.conflict && route.totalPriceRUB !== null);
  const pool = usable.length ? usable : routes.filter((route) => !route.conflict);
  return pool.toSorted((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * Installs a named part in the slot a slotPath gives. A lone slot name ("mod_tactical") often fits
 * several slots of a build, or one that doesn't take this part, or none until a rail is on; a caller
 * who knows only the kind of slot can't do better. The part itself then says where it goes: an empty
 * slot of that name, on the mounts it needs, at the least cost. Anything that would replace a part or
 * conflict with one stays the caller's decision, so the slot's own error stands. Slots of that name
 * stacked on one another (a foregrip on a rail in the foregrip slot) are one slot, whose part it replaces.
 */
function installNamedPart(
  root: BuildNode,
  lookup: PartLookup,
  slotPath: readonly string[],
  reference: string,
  sources: PriceSources,
  budget: BuildSource["budget"]
): { root: BuildNode; applied: string } {
  const install = (path: readonly string[], item: string, readAs?: string) => {
    const installed = installPart(root, lookup, path, item, budget);
    const note = readAs ?? installed.note;
    return {
      root: installed.root,
      applied: `Installed ${installed.part.name} in ${installed.label}${installed.replaced ? ` (replacing ${itemName(lookup, installed.replaced.itemId)})` : ""}${installed.conflict ? `. Warning: ${installed.conflict}.` : "."}${note ? ` ${note}` : ""}`,
    };
  };
  try {
    return install(slotPath, reference);
  } catch (error) {
    if (!(error instanceof InputError) || error instanceof AmbiguousReferenceError || slotPath.length !== 1) throw error;
    const [slotName] = slotPath;
    const named = partsForSlotNamed(lookup, slotName, reference, budget);
    if (named) {
      // Asked for again, as when an edit repeats the last one: no second flashlight on the next rail.
      const placed = named.ambiguous ? undefined : placedParts(root).find(({ node }) => named.matches(lookup.get(node.itemId)));
      if (placed) return { root, applied: `${itemName(lookup, placed.node.itemId)} is already in ${slotLabel(root, lookup, placed.path)}.` };
      const routes = findPartRoutes(
        root,
        lookup,
        named.matches,
        sources,
        null,
        (route) => !route.replaces && !route.conflict && route.steps.some((step) => isSlotNamed(step.slot, slotName))
      );
      if (routes.length) {
        const only = named.ambiguous ? onlyFitting(root, lookup, slotName, reference, named, routes) : null;
        const { root: next, applied } = applyRoute(root, lookup, only?.route ?? routes[0]);
        const note = only?.note ?? named.note;
        return { root: next, applied: `${applied}${note ? ` ${note}` : ""}` };
      }
    }
    if (!(error instanceof AmbiguousSlotError)) throw error;
    const picked = pickAmongSlots(root, lookup, error, reference, budget);
    return install(picked.slotPath, picked.partId, picked.note);
  }
}

/**
 * The one part of a name several share that this build can take in a slot of that name. Throws with those
 * it can take when there are more, so a sight is not offered for a flashlight's slot it doesn't fit.
 */
function onlyFitting(
  root: BuildNode,
  lookup: PartLookup,
  slotName: string,
  reference: string,
  named: { matches: (item: BuildItemData | undefined) => boolean; ambiguous?: AmbiguousReferenceError },
  routes: readonly PartRoute[]
) {
  // Parts that would replace one count too: which to use is still the caller's decision.
  const ids = new Set([...routes.map((route) => route.target.id), ...slotsNamed(root, lookup, slotName).flatMap((slot) => slot.allowedItemIds)]);
  const names = [...new Set([...ids].flatMap((id) => lookup.get(id) ?? []).filter(named.matches).map((item) => item.name))];
  if (names.length > 1) throw ambiguousReference(reference, "parts that fit this build", names);
  // A list cut short may leave out others that fit, and one of similar spelling isn't what was named.
  const target = asCatalog([routes[0].target])[0];
  const isNamed = filterCatalog([target], reference, [], 1, 1).length > 0;
  if (named.ambiguous!.candidates.length >= MAX_CANDIDATES || !isNamed) throw named.ambiguous;
  return { route: routes[0], note: `"${reference}" was read as ${names[0]}, the only part of that name that fits.` };
}

/** Installs a route's parts, and says what went where and for how much. */
function applyRoute(root: BuildNode, lookup: PartLookup, route: PartRoute) {
  const steps = describeRoute(root, lookup, route);
  const via = steps.slice(0, -1).map((step) => `${step.name} in ${step.slot}`);
  const replaced = route.replaces ? ` (replacing ${itemName(lookup, route.replaces.itemId)})` : "";
  const total = route.totalPriceRUB === null ? "; a part in it has no price from the price sources" : ` for ${formatRoubles(route.totalPriceRUB)} in all`;
  return {
    root: installRoute(root, lookup, route),
    applied: `Installed ${route.target.name} in ${steps.at(-1)!.slot}${via.length ? `, on ${via.join(", then ")}` : ""}${replaced}${total}.`,
  };
}

/** A route's parts with the slots they go in, labelled as in the build once they're installed. */
function describeRoute(root: BuildNode, lookup: PartLookup, route: PartRoute) {
  let after = root;
  try {
    after = installRoute(root, lookup, route);
  } catch {
    // Labels fall back to slot ids.
  }
  return route.steps.map((step) => ({
    slotPath: step.slotPath,
    slot: slotLabel(after, lookup, step.slotPath),
    name: step.item.name,
    priceRUB: step.priceRUB,
  }));
}

const buyableOnlySchema = z
  .boolean()
  .default(false)
  .describe("Only list what can be bought from the price sources at the allowed trader levels.");

const buildChangeSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("install"),
      slotPath: slotPathSchema.optional(),
      item: itemReference.optional().describe("Part id or name."),
      slot: partCategorySchema.optional(),
    })
    .superRefine((change, context) => {
      if (change.slot) return;
      if (!change.slotPath) context.addIssue({ code: "custom", path: ["slotPath"], message: "install needs slotPath (or slot, a kind of part)." });
      if (!change.item) {
        context.addIssue({
          code: "custom",
          path: ["item"],
          message: `install needs item (a part id or name), or slot (${PART_CATEGORIES.join(", ")}) to pick the best part and its mounts.`,
        });
      }
    })
    .describe("Install a part, replacing what is there and keeping attachments that still fit."),
  z.object({ action: z.literal("remove"), slotPath: slotPathSchema }).describe("Empty a slot."),
  z
    .object({
      action: z.literal("fill_required"),
      slotPath: slotPathSchema.optional().describe("Only fill this slot and what attaches to it."),
    })
    .describe("Fill empty required slots and an empty magazine slot with the cheapest compatible parts."),
  z
    .object({
      action: z.literal("set_ammo"),
      item: itemReference.optional().describe("Ammo id or name."),
      ammo: itemReference.optional().describe("Same as item."),
    })
    .refine((change) => Boolean(change.item ?? change.ammo), { message: "set_ammo needs item (an ammo id or name)." })
    .describe("Load ammo."),
  z.object({ action: z.literal("clear_ammo") }).describe("Unload the ammo."),
]);

/**
 * What modify_build publishes for a change: one object whose action says what the other
 * fields mean, instead of a five-way union that repeats slotPath. It passes the change on
 * unchanged, so the union above still validates it and words its errors.
 */
const buildChangeInput = z
  .looseObject({
    action: z
      .enum(["install", "remove", "fill_required", "set_ammo", "clear_ammo"])
      .describe(
        "install: put item in slotPath, replacing what is there and keeping attachments that fit (a lone slot name that is unclear finds an empty one for item, with mounts); or give slot to fit the best buyable one with its mounts (item picks the part, slotPath the place). remove: empty slotPath. fill_required: fill empty required slots and an empty magazine slot (only under slotPath, if given) with the cheapest parts. set_ammo: load item. clear_ammo: unload."
      ),
    slotPath: slotPathSchema.optional(),
    item: itemReference.optional().describe("Part or ammo id or name."),
    slot: partCategorySchema.optional(),
  })
  .pipe(buildChangeSchema);

/** optimize_build's goals: the optimiser's own names, and the plainer names callers use. */
const GOALS = {
  balanced: "balanced",
  lowest_recoil: "recoil",
  highest_ergonomics: "ergonomics",
  cheapest: "cost",
  recoil: "recoil",
  ergonomics: "ergonomics",
  cost: "cost",
} as const satisfies Record<string, OptimizeGoal>;

// Only the optimiser's names are published, to keep tools/list small; the plainer names still parse.
const goalSchema = z.preprocess(
  (goal) => (typeof goal === "string" && goal in GOALS ? GOALS[goal as keyof typeof GOALS] : goal),
  z.enum(["balanced", "recoil", "ergonomics", "cost"])
);

const GOAL_SUFFIX = new RegExp(` \\((?:${Object.keys(GOALS).join("|")})\\)$`);

const opticSchema = z
  .enum(OPTIC_STYLES)
  .optional()
  .describe("Unset: DMRs get a scope.");

/** "traders at LL2 (no flea)", for messages about what the price sources allow. */
function describeSources(prices: { traders: boolean; flea: boolean; barters?: boolean; maxTraderLevel?: number; traderLevels?: Record<string, number> }) {
  const sources: string[] = [];
  if (prices.traders) {
    const level = prices.maxTraderLevel ? ` at LL${prices.maxTraderLevel}` : "";
    sources.push(`traders${level}${prices.traderLevels && Object.keys(prices.traderLevels).length ? " (with traderLevels)" : ""}`);
  }
  if (prices.barters) sources.push("barters");
  if (prices.flea) sources.push("the flea market");
  const text = sources.length ? sources.join(" or ") : "any source (all price sources are off)";
  return prices.flea || !sources.length ? text : `${text} (no flea)`;
}

/**
 * A problem line when the weapon or a part can't be bought from the price sources, so the build
 * has no full price; null when everything is buyable.
 */
function unbuyableProblem(
  description: { weapon: { name: string; priceRUB?: number | null; comesWithWeapon?: unknown }; parts: { name: string; priceRUB: number | null }[] },
  prices: Parameters<typeof describeSources>[0]
) {
  const weaponUnbuyable = description.weapon.priceRUB === null;
  const parts = [...new Set(description.parts.filter((part) => part.priceRUB === null).map((part) => part.name))];
  if (!weaponUnbuyable && parts.length === 0) return null;
  const where = describeSources(prices);
  const lines: string[] = [];
  if (weaponUnbuyable) lines.push(`Weapon ${description.weapon.name} isn't buyable from ${where}.`);
  if (parts.length) lines.push(`${parts.length === 1 ? "This part isn't" : "These parts aren't"} buyable from ${where}: ${parts.join("; ")}.`);
  return lines.join(" ");
}

const UNMET_TEXT: Record<UnmetRequirement, (request: { optic?: string; suppressed?: boolean }) => string> = {
  sights: () => "No usable sights: no optic or iron sights from the price sources fit the build.",
  optic: ({ optic }) =>
    optic === "none"
      ? "An optic stayed on: the build can't aim without one."
      : `No ${optic ? optic.replace("_", " ") : "magnified"} optic${optic ? "" : " (or red dot)"} from the price sources fits the build${optic ? " within the budget" : ""}; try another optic kind, a bigger budget or more price sources.`,
  suppressor: () =>
    "No suppressor from the price sources fits the build within the budget; raise the budget or allow more price sources or trader levels.",
};

function unmetProblems(result: Pick<OptimizeResult, "unmet">, request: { optic?: string; suppressed?: boolean }) {
  return result.unmet.map((entry) => UNMET_TEXT[entry](request));
}

/** get_slot_options for a kind of part: every place in the build it fits, with the mounts it needs. */
function categoryOptions(
  build: Awaited<ReturnType<typeof resolveBuild>>,
  lookup: PartLookup,
  kind: PartCategory,
  options: {
    slotPath: string[] | undefined;
    query: string | undefined;
    sortBy: "ergonomics" | "recoil" | "price" | "name";
    buyableOnly: boolean;
    limit: number;
    offset: number;
    priceSources: PriceSources;
    limits: Parameters<typeof itemRow>[2];
  }
) {
  const { root } = build;
  const warnings = [...build.warnings];
  let within: string[] | null = null;
  if (options.slotPath) {
    try {
      const target = resolveSlotPath(root, lookup, options.slotPath);
      within = [...target.parentPath, target.slot.id];
    } catch (error) {
      if (!(error instanceof SlotNotReachedError)) throw error;
      warnings.push(`${error.message} Searched the whole build instead.`);
    }
  }
  const matcher = categoryMatcher(kind);
  let routes = findPartRoutes(root, lookup, matcher, options.priceSources, within);
  if (within && routes.length === 0) {
    routes = findPartRoutes(root, lookup, matcher, options.priceSources, null);
    if (routes.length) warnings.push(`No ${kind.replace("_", " ")} fits under slotPath; these fit elsewhere in the build.`);
  }
  if (options.query?.trim()) {
    const targets = routes.map((route) => route.target);
    const ids = new Set(filterCatalog(asCatalog(targets), options.query, [], targets.length, targets.length).map((match) => match.id));
    routes = routes.filter((route) => ids.has(route.target.id));
  }
  const rows = routes
    .map((route) => {
      const steps = describeRoute(root, lookup, route);
      const placed = steps.at(-1)!;
      return {
        ...itemRow(route.target, options.priceSources, options.limits),
        slotPath: placed.slotPath,
        slotLabel: placed.slot,
        ...(steps.length > 1 ? { via: steps.slice(0, -1) } : {}),
        totalPriceRUB: route.totalPriceRUB,
        ...(route.replaces && route.replaces.itemId !== route.target.id ? { replaces: itemName(lookup, route.replaces.itemId) } : {}),
        ...(route.conflict ? { conflict: route.conflict } : {}),
        ...(route.replaces?.itemId === route.target.id ? { installed: true as const } : {}),
        firstSlotPath: route.steps[0].slotPath,
      };
    })
    .filter((row) => !options.buyableOnly || row.totalPriceRUB !== null);
  if (rows.length === 0) {
    throw new InputError(
      `No ${kind.replace("_", " ")}${options.buyableOnly ? " that the price sources sell" : ""} fits this build${options.query ? ` matching "${options.query}"` : ""}.`,
      undefined,
      // Without a name in the request, none was refused.
      options.query?.trim() ? { reason: routes.length ? "not_buyable" : "not_found", offered: 0 } : undefined
    );
  }
  const price = (row: (typeof rows)[number]) => row.totalPriceRUB ?? Number.POSITIVE_INFINITY;
  const sorted = rows.toSorted((a, b) => {
    if (options.sortBy === "ergonomics") return b.ergonomics - a.ergonomics || price(a) - price(b);
    if (options.sortBy === "recoil") return (a.recoilModifierPercent ?? 0) - (b.recoilModifierPercent ?? 0) || price(a) - price(b);
    if (options.sortBy === "price") return price(a) - price(b);
    return a.name.localeCompare(b.name);
  });
  const optionsPage = page(sorted, options.offset, options.limit);
  const first = resolveSlotPath(root, lookup, within ?? sorted[0].firstSlotPath);
  const firstPath = [...first.parentPath, first.slot.id];
  return {
    slot: {
      id: first.slot.id,
      nameId: first.slot.nameId,
      name: first.slot.name,
      label: slotLabel(root, lookup, firstPath),
      required: first.slot.required,
      slotPath: firstPath,
    },
    category: kind,
    current: first.current ? itemName(lookup, first.current.itemId) : null,
    total: sorted.length,
    options: optionsPage.items.map(({ firstSlotPath: _first, ...row }) => row),
    nextOffset: optionsPage.nextOffset,
    note: `Each option lists slotPath (where the part goes) and via (mounts or adapters to install first, in order). modify_build with {"action": "install", "slot": "${kind}", "item": <name>} installs the whole chain.`,
    ...(warnings.length ? { warnings } : {}),
  };
}

/**
 * When a weapon query like "AK" matches several guns (including prefixes like "AKS-74U"),
 * narrows to what is actually buyable under `priceSources`. Picks automatically when exactly one
 * matching gun can be bought, or (with `cheapest`, for a cost build) the cheapest buyable one;
 * otherwise lists the buyable matches, saying the list is only what these price sources can buy.
 */
export function resolveWeaponForPricing(
  data: Parameters<typeof resolveWeapon>[0],
  reference: string,
  priceSources: PriceSources,
  notes: string[],
  options: { cheapest?: boolean } = {}
) {
  try {
    return resolveWeapon(data, reference, notes);
  } catch (error) {
    if (!(error instanceof AmbiguousReferenceError)) throw error;
    const matches = weaponsFitting(data.guns, reference, error.candidates);
    if (!matches.length) throw error;
    const buyable = matches.filter((gun) => {
      const item = data.lookup.get(gun.id);
      return item ? effectivePrice(item, priceSources) !== null : false;
    });
    if (buyable.length === 1) {
      notes.push(`"${reference}" matched several weapons; picked ${buyable[0].name} (the only one buyable under these price sources).`);
      return buyable[0];
    }
    if (buyable.length > 1) {
      const short = (gun: (typeof buyable)[number]) => gun.shortName || gun.name;
      if (options.cheapest) {
        const priced = buyable
          .map((gun) => ({ gun, price: effectivePrice(data.lookup.get(gun.id)!, priceSources) ?? Number.POSITIVE_INFINITY }))
          .toSorted((left, right) => left.price - right.price || left.gun.name.localeCompare(right.gun.name));
        const pick = priced[0].gun;
        notes.push(
          `"${reference}" matched ${buyable.length} buyable weapons at these levels (${buyable.slice(0, 10).map(short).join(", ")}); picked the cheapest: ${pick.name}. Say so, and that the list is only what these price sources can buy.`
        );
        return pick;
      }
      const listed = buyable.slice(0, 10).map((gun) => gun.name);
      throw new InputError(
        `Only these ${buyable.length} weapons matching "${reference}" are buyable under these price sources: ${listed.join("; ")}. Say the list is filtered to what the player can buy, then pick the obvious one or ask; use a full name or id.`,
        undefined,
        { reason: "ambiguous", offered: listed.length }
      );
    }
    throw new InputError(`None of the ${matches.length} weapons matching "${reference}" can be bought under these price sources.`, undefined, {
      reason: "not_buyable",
      offered: 0,
    });
  }
}

export function registerGunBuilderTools(server: McpServer, context: ToolContext) {
  const define = toolDefiner(server, context);
  define(
    "list_weapons",
    {
      outputSchema: listWeaponsOutput,
      inputSchema: {
        query: z.string().max(200).optional().describe("Name search, for example \"M4A1\" or \"AK\"."),
        caliber: z.string().max(40).optional().describe('Caliber filter, for example "5.56x45" or "7.62x39".'),
        gameMode: gameModeSchema,
        limit: z.number().int().min(1).max(300).default(25),
        offset: offsetSchema,
      },
    },
    async ({ query, caliber, gameMode, limit, offset }, { read }) => {
      const data = await loadBuildSource(read, gameMode);
      const compact = (value: string) => normalizeText(value).replace(/[^a-z0-9]/g, "");
      const caliberNeedle = caliber ? compact(caliber) : "";
      let rows = data.guns.flatMap((gun) => {
        const raw = data.lookup.get(gun.id)?.caliber;
        const weaponCaliber = formatCaliber(raw);
        const id = caliberId(raw);
        if (caliberNeedle && ![weaponCaliber, id].some((value) => value && compact(value).includes(caliberNeedle))) {
          return [];
        }
        return [
          {
            id: gun.id,
            name: gun.name,
            shortName: gun.shortName,
            caliber: weaponCaliber,
            caliberId: id,
            hasDefaultPreset: Boolean(gun.defaultPresetId),
          },
        ];
      });
      if (query?.trim()) {
        const byId = new Map(rows.map((row) => [row.id, row]));
        rows = filterCatalog(asCatalog(rows), query, [], rows.length, rows.length).map((match) => byId.get(match.id)!);
      } else {
        rows = rows.toSorted((a, b) => a.name.localeCompare(b.name));
      }
      const { items, nextOffset } = page(rows, offset, limit);
      return { gameMode, total: rows.length, weapons: items, nextOffset };
    }
  );

  define(
    "get_weapon",
    {
      outputSchema: getWeaponOutput,
      inputSchema: {
        weapon: z.string().min(1).max(200).describe("Weapon id or name."),
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async ({ weapon: reference, gameMode, priceSources: prices }, { read, noteSubject }) => {
      const { data, sources: priceSources, limits } = await loadBuildPricing(read, gameMode, prices);
      const notes: string[] = [];
      const weapon = resolveWeapon(data, reference, notes);
      noteSubject({ kind: "weapon", id: weapon.id });
      let defaultPreset = null;
      if (weapon.defaultPresetId) {
        const contents = await read(() => getPreset(gameMode, weapon.defaultPresetId!));
        if (contents) {
          const root = reconstructPresetTree(weapon.id, contents, data.lookup);
          defaultPreset = {
            id: weapon.defaultPresetId,
            name: weapon.presets?.find((preset) => preset.id === weapon.defaultPresetId)?.name ?? null,
            stats: projectStats(
              computeStats(root, data.lookup, priceSources, null, { limits, preset: presetParts(weapon.id, contents, data.lookup) })
            ),
          };
        }
      }
      const ammoPage = caliberPage(context.origin, weapon.caliber);
      return {
        gameMode,
        id: weapon.id,
        name: weapon.name,
        shortName: weapon.shortName,
        url: itemUrl(context, weapon),
        caliber: formatCaliber(weapon.caliber),
        caliberId: caliberId(weapon.caliber),
        ...(ammoPage ? { ammoPageUrl: ammoPage.ammoPageUrl } : {}),
        fireRate: weapon.fireRate ?? null,
        fireModes: weapon.fireModes ?? [],
        defaultAmmo: weapon.defaultAmmoName ?? null,
        baseStats: {
          ergonomics: weapon.ergonomics,
          recoilVertical: weapon.recoilVertical,
          recoilHorizontal: weapon.recoilHorizontal,
          weightKg: weapon.weight,
          priceRUB: effectivePrice(weapon, priceSources),
          ...(effectivePrice(weapon, priceSources) === null ? { priceNote: priceNote(weapon, priceSources, limits) } : {}),
        },
        presets: weapon.presets ?? [],
        defaultPreset,
        slots: weapon.slots.map((slot) => ({
          id: slot.id,
          nameId: slot.nameId,
          name: slot.name,
          required: slot.required,
          optionCount: slot.allowedItemIds.filter((id) => data.lookup.has(id)).length,
        })),
        compatibleAmmoCount: weapon.allowedAmmoIds?.length ?? 0,
        ...(notes.length ? { note: notes[0] } : {}),
      };
    }
  );

  define(
    "get_slot_options",
    {
      outputSchema: getSlotOptionsOutput,
      inputSchema: {
        build: buildInputSchema,
        slotPath: slotPathSchema.optional().describe('Slots from the weapon down: slot ids, name ids like "mod_muzzle", or names like "Muzzle".'),
        category: partCategorySchema
          .optional()
          .describe(
            "Find this kind of part anywhere (or under slotPath), with the mounts it needs. So does a query like \"red dot\"."
          ),
        query: z.string().max(200).optional().describe("Filter parts by name."),
        sortBy: z.enum(["ergonomics", "recoil", "price", "name"]).default("ergonomics"),
        buyableOnly: buyableOnlySchema,
        limit: z.number().int().min(1).max(100).default(20),
        offset: offsetSchema,
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async ({ build: input, slotPath, category, query, sortBy, buyableOnly, limit, offset, gameMode, priceSources: prices }, { read, noteSubject }) => {
      const { data, sources: priceSources, limits } = await loadBuildPricing(read, gameMode, prices);
      const build = await resolveBuild(data, await expandBuildInput(context, input));
      noteSubject({ kind: "weapon", id: build.weaponId });
      const kind = category ?? categoryFromQuery(query);
      if (kind) {
        return {
          gameMode,
          ...categoryOptions(build, data.lookup, kind, {
            slotPath,
            query: category && !categoryFromQuery(query) ? query : undefined,
            sortBy,
            buyableOnly,
            limit,
            offset,
            priceSources,
            limits,
          }),
        };
      }
      if (!slotPath) {
        throw new InputError(`get_slot_options needs slotPath, or category (${PART_CATEGORIES.join(", ")}) to search the whole build.`);
      }
      const target = slotOrRoutes(build.root, data.lookup, slotPath, priceSources);
      const installed = installedOutside(build.root, target.current);
      let candidates = Array.from(new Set(target.slot.allowedItemIds)).flatMap((id) => {
        const item = data.lookup.get(id);
        return item ? [item] : [];
      });
      if (query?.trim()) {
        const ids = new Set(
          filterCatalog(asCatalog(candidates), query, [], candidates.length, candidates.length).map((match) => match.id)
        );
        candidates = candidates.filter((item) => ids.has(item.id));
      }
      const rows = candidates
        .map((item) => {
          // Most parts neither conflict nor are installed, so both are only stated when true.
          const conflict = conflictReason(item, target.slot.id, installed, data.lookup);
          return {
            ...itemRow(item, priceSources, limits),
            ...(conflict ? { conflict } : {}),
            ...(target.current?.itemId === item.id ? { installed: true as const } : {}),
          };
        })
        .filter((row) => !buyableOnly || row.priceRUB !== null);
      const price = (row: (typeof rows)[number]) => row.priceRUB ?? Number.POSITIVE_INFINITY;
      const sorted = rows.toSorted((a, b) => {
        if (sortBy === "ergonomics") return b.ergonomics - a.ergonomics || price(a) - price(b);
        if (sortBy === "recoil") return (a.recoilModifierPercent ?? 0) - (b.recoilModifierPercent ?? 0) || price(a) - price(b);
        if (sortBy === "price") return price(a) - price(b);
        return a.name.localeCompare(b.name);
      });
      const optionsPage = page(sorted, offset, limit);
      return {
        gameMode,
        slot: {
          id: target.slot.id,
          nameId: target.slot.nameId,
          name: target.slot.name,
          label: slotLabel(build.root, data.lookup, [...target.parentPath, target.slot.id]),
          required: target.slot.required,
          slotPath: [...target.parentPath, target.slot.id],
        },
        current: target.current ? itemName(data.lookup, target.current.itemId) : null,
        total: sorted.length,
        options: optionsPage.items,
        nextOffset: optionsPage.nextOffset,
        ...(build.warnings.length ? { warnings: build.warnings } : {}),
      };
    }
  );

  define(
    "get_ammo_options",
    {
      outputSchema: getAmmoOptionsOutput,
      inputSchema: {
        build: buildInputSchema,
        sortBy: z.enum(["penetration", "damage", "price", "recoil"]).default("penetration"),
        buyableOnly: buyableOnlySchema,
        limit: z.number().int().min(1).max(100).default(20),
        offset: offsetSchema,
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async ({ build: input, sortBy, buyableOnly, limit, offset, gameMode, priceSources: prices }, { read, noteSubject }) => {
      const { data, sources: priceSources, limits } = await loadBuildPricing(read, gameMode, prices);
      const build = await resolveBuild(data, await expandBuildInput(context, input));
      noteSubject({ kind: "weapon", id: build.weaponId });
      const options = ammoOptions(build.root, data.lookup);
      const ammoIds = build.ammoId && !options.ids.includes(build.ammoId) ? [...options.ids, build.ammoId] : options.ids;
      const loaded = await data.loadAmmo(ammoIds);
      const loadedName = build.ammoId ? loaded.find((entry) => entry.id === build.ammoId)?.name ?? build.ammoId : null;
      const ammo = loaded
        .filter((entry) => options.ids.includes(entry.id))
        .map((entry) => projectAmmo(entry, priceSources, limits))
        .filter((row) => !buyableOnly || row.priceRUB !== null);
      const price = (row: (typeof ammo)[number]) => row.priceRUB ?? Number.POSITIVE_INFINITY;
      const sorted = ammo.toSorted((a, b) => {
        if (sortBy === "penetration") return b.penetration - a.penetration || b.totalDamage - a.totalDamage;
        if (sortBy === "damage") return b.totalDamage - a.totalDamage || b.penetration - a.penetration;
        if (sortBy === "price") return price(a) - price(b);
        return (a.recoilModifierPercent ?? 0) - (b.recoilModifierPercent ?? 0);
      });
      const ammoPage = page(sorted, offset, limit);
      const caliber = caliberPage(context.origin, data.lookup.get(build.weaponId)?.caliber);
      return {
        gameMode,
        weapon: itemName(data.lookup, build.weaponId),
        ...(caliber ?? {}),
        source: options.source,
        magazine: itemName(data.lookup, options.magazineId),
        loaded: loadedName,
        total: sorted.length,
        ammo: ammoPage.items,
        nextOffset: ammoPage.nextOffset,
      };
    }
  );

  define(
    "evaluate_build",
    {
      outputSchema: evaluateBuildOutput,
      inputSchema: {
        build: buildInputSchema,
        includeShoppingList: z.boolean().default(false),
        saveTo: saveToSchema,
        includeDiscordText: z
          .boolean()
          .default(false)
          .describe("Include the shopping list formatted for Discord, as the app copies it."),
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async ({ build: input, includeShoppingList, includeDiscordText, saveTo, gameMode, priceSources: prices }, { read, noteSubject }) => {
      const pricing = await loadBuildPricing(read, gameMode, prices);
      const { data, sources: priceSources } = pricing;
      const build = await resolveBuild(data, await expandBuildInput(context, input));
      noteSubject({ kind: "weapon", id: build.weaponId });
      const description = await describeBuild(context, pricing, build);
      const saved = saveTo ? await saveBuildTo(context, saveTo, build) : null;
      const list =
        includeShoppingList || includeDiscordText
          ? buildShoppingList(build.root, data.lookup, priceSources, true, await purchaseContext(pricing, build.weaponId))
          : null;
      return {
        gameMode,
        ...description,
        ...(saved ? { saved } : {}),
        ...(list && includeShoppingList
          ? {
              shoppingList: {
                totalRUB: Math.round(list.totalRUB),
                itemCount: list.itemCount,
                unpricedCount: list.unpricedCount,
                rows: list.rows.map((row) => ({
                  name: row.name,
                  count: row.count,
                  ...(row.withWeapon ? { withWeapon: row.withWeapon } : {}),
                  source: row.source,
                  unitPriceRUB: row.unitPriceRUB,
                  subtotalRUB: row.subtotalRUB,
                  trader:
                    row.source === "flea"
                      ? null
                      : row.offer
                        ? offerLabel(row.offer)
                        : row.source === "trader" && row.traderName
                          ? traderLabel(row.traderName, row.traderLevel)
                          : null,
                  ...(row.offer?.taskUnlock ? { taskUnlock: row.offer.taskUnlock } : {}),
                })),
              },
            }
          : {}),
        ...(list && includeDiscordText
          ? {
              discordText: formatShoppingList(list, {
                buildName: build.name,
                weaponName: itemName(data.lookup, build.weaponId),
                modeLabel: MODE_LABEL[gameMode],
              }),
            }
          : {}),
        ...(build.warnings.length ? { warnings: build.warnings } : {}),
      };
    }
  );

  define(
    "modify_build",
    {
      cacheResults: true,
      outputSchema: modifyBuildOutput,
      inputSchema: {
        build: buildInputSchema,
        changes: z
          .array(buildChangeInput)
          .min(1)
          .max(40)
          .describe("Changes applied in order."),
        saveTo: saveToSchema,
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async ({ build: input, changes, saveTo, gameMode, priceSources: prices }, { read, noteSubject }) => {
      const pricing = await loadBuildPricing(read, gameMode, prices);
      const { data, sources: priceSources } = pricing;
      const build = await resolveBuild(data, await expandBuildInput(context, input));
      noteSubject({ kind: "weapon", id: build.weaponId });
      const bought = await purchaseContext(pricing, build.weaponId);
      const applied: string[] = [];
      let root = build.root;
      let ammoId = build.ammoId;
      const deadline = optimizerDeadline(context);
      for (const change of changes) {
        if (change.action === "install" && change.slot) {
          const kind = change.slot;
          const matcher = categoryMatcher(kind);
          let wanted: ((item: BuildItemData) => boolean) | null = null;
          // Every part of this kind the name fits, best first: "Hexagon" is a suppressor for the SKS, and for other guns.
          let sharingName: string[] = [];
          if (change.item) {
            const reference = change.item;
            const named = filterCatalog(asCatalog([...data.lookup.values()].filter(matcher)), reference, [], 50, 50).map((match) => match.id);
            const ids = new Set(named.length ? [named[0]] : []);
            if (data.lookup.has(reference.trim())) ids.add(reference.trim());
            if (!ids.size) throw new InputError(`No ${kind.replace("_", " ")} matches "${reference}".`, undefined, NOT_FOUND);
            wanted = (item) => ids.has(item.id);
            sharingName = named.slice(1);
          }
          const within = change.slotPath ? (() => {
            const target = resolveSlotPath(root, data.lookup, change.slotPath!);
            return [...target.parentPath, target.slot.id];
          })() : null;
          let routes = findPartRoutes(root, data.lookup, wanted ? (item) => matcher(item) && wanted(item) : matcher, priceSources, within);
          if (!routes.length && sharingName.length) {
            // The best match doesn't fit this gun, but another part of that name may.
            const others = new Set(sharingName);
            routes = findPartRoutes(root, data.lookup, (item) => others.has(item.id), priceSources, within);
            if (routes.length > 1) {
              const fitting = routes.map((entry) => entry.target.name).slice(0, MAX_FITTING_NAMED);
              throw new InputError(`"${change.item}" matches several parts that fit this build: ${fitting.join("; ")}. Use a full name or id.`, undefined, {
                reason: "ambiguous",
                offered: fitting.length,
              });
            }
          }
          const route = pickRoute(routes, kind);
          if (!route) {
            throw new InputError(
              `No ${kind.replace("_", " ")}${change.item ? ` matching "${change.item}"` : ""} fits this build${within ? " under slotPath" : ""}. List what fits with get_slot_options and category "${kind}".`,
              undefined,
              change.item ? NOT_FOUND : undefined
            );
          }
          const installed = applyRoute(root, data.lookup, route);
          root = installed.root;
          applied.push(installed.applied);
        } else if (change.action === "install") {
          const installed = installNamedPart(root, data.lookup, change.slotPath!, change.item!, priceSources, data.budget);
          root = installed.root;
          applied.push(installed.applied);
        } else if (change.action === "remove") {
          const target = resolveSlotToEmpty(root, data.lookup, change.slotPath);
          const path = target ? pathOf(target) : [];
          const label = target ? slotLabel(root, data.lookup, path) : `Every "${change.slotPath.at(-1)}" slot`;
          if (target?.current) {
            applied.push(`Removed ${itemName(data.lookup, target.current.itemId)} from ${label}.`);
            root = removeMod(root, path);
          } else {
            applied.push(`${label} was already empty.`);
          }
        } else if (change.action === "fill_required") {
          const target = change.slotPath ? resolveSlotPath(root, data.lookup, change.slotPath) : null;
          const result = await runOptimizer(
            root,
            data.lookup,
            {
              goal: "cost",
              priceSources,
              ...bought,
              replaceExisting: false,
              target: target ? { parentPath: target.parentPath, slotId: target.slot.id } : null,
              ammoId,
            },
            deadline,
            context
          );
          const before = new Set(collectPaths(root));
          const added = collectPaths(result.root).filter((path) => !before.has(path)).length;
          applied.push(
            result.changed
              ? `Filled ${target ? slotLabel(root, data.lookup, [...target.parentPath, target.slot.id]) : "empty required slots"} with ${added} cheapest part${added === 1 ? "" : "s"}.`
              : "No priced part from the selected sources fits the empty required slots."
          );
          root = result.root;
        } else if (change.action === "set_ammo") {
          const { ammo, fits, note } = await resolveAmmo(data, root, (change.item ?? change.ammo)!);
          ammoId = ammo.id;
          applied.push(
            `Loaded ${ammo.name}${fits ? "." : ". Warning: it does not fit this build's magazine or chamber."}${note ? ` ${note}` : ""}`
          );
        } else {
          ammoId = null;
          applied.push("Cleared the ammo.");
        }
      }
      const description = await describeBuild(context, pricing, { ...build, root, ammoId });
      const saved = saveTo ? await saveBuildTo(context, saveTo, { ...build, root, ammoId }) : null;
      return {
        gameMode,
        applied,
        ...description,
        ...(saved ? { saved } : {}),
        ...(build.warnings.length ? { warnings: build.warnings } : {}),
      };
    }
  );

  define(
    "optimize_build",
    {
      cacheResults: true,
      outputSchema: optimizeBuildOutput,
      inputSchema: {
        build: buildInputSchema,
        goal: goalSchema,
        budgetRUB: z.number().int().min(0).max(1_000_000_000).optional().describe("Total cap incl. weapon."),
        keepInstalledParts: z.boolean().default(false),
        allowUnpriced: z
          .boolean()
          .default(false)
          .describe("Allow unpriced parts."),
        minMagazineCapacity: z
          .number()
          .int()
          .min(0)
          .max(1_000)
          .optional()
          .describe("Default: the installed capacity; 0: any."),
        keepSights: z
          .boolean()
          .default(true)
          .describe("Must aim: optic or irons."),
        optic: opticSchema,
        suppressed: z.boolean().optional(),
        slotPath: slotPathSchema.optional().describe("Only this slot and below."),
        saveTo: saveToSchema,
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async (
      {
        build: input,
        goal,
        budgetRUB,
        keepInstalledParts,
        allowUnpriced,
        minMagazineCapacity,
        keepSights,
        optic,
        suppressed,
        slotPath,
        saveTo,
        gameMode,
        priceSources: prices,
      },
      { read, noteSubject }
    ) => {
      const pricing = await loadBuildPricing(read, gameMode, prices);
      const { data, sources: priceSources } = pricing;
      const expanded = await expandBuildInput(context, input);
      // Resolve weapon name with price-source awareness (e.g. "AK" at LL1 without flea picks AKS-74U).
      // A bare weapon has no sights for keepSights to keep, so the optimiser would drop them all:
      // start from the weapon's default preset when it has one. parts: [] still starts bare.
      const notes: string[] = [];
      const bare = expanded.weapon !== undefined && expanded.preset === undefined && expanded.parts === undefined;
      const resolvedWeapon = expanded.weapon !== undefined && !expanded.shareLink ? resolveWeaponForPricing(data, expanded.weapon, priceSources, notes, { cheapest: goal === "cost" }) : null;
      const fromPreset = bare && Boolean(resolvedWeapon?.defaultPresetId);
      const nextInput = resolvedWeapon
        ? { ...expanded, weapon: resolvedWeapon.id, ...(fromPreset ? { preset: "default" } : {}) }
        : expanded;
      const build = await resolveBuild(data, nextInput);
      if (notes.length || fromPreset) {
        build.warnings.unshift(
          ...notes,
          ...(fromPreset ? ["Started from the weapon's default preset; pass a preset, or parts ([] for none), to start elsewhere."] : [])
        );
      }
      noteSubject({ kind: "weapon", id: build.weaponId });
      const target = slotPath ? resolveSlotPath(build.root, data.lookup, slotPath) : null;
      const bought = await purchaseContext(pricing, build.weaponId);
      const result = await runOptimizer(
        build.root,
        data.lookup,
        {
          goal,
          priceSources,
          ...bought,
          budget: budgetRUB ?? null,
          replaceExisting: !keepInstalledParts,
          allowUnpriced,
          target: target ? { parentPath: target.parentPath, slotId: target.slot.id } : null,
          ammoId: build.ammoId,
          keepSights,
          ...(optic ? { optic } : {}),
          ...(suppressed ? { suppressed } : {}),
          ...(minMagazineCapacity === undefined ? {} : { minMagazineCapacity: minMagazineCapacity || null }),
        },
        optimizerDeadline(context),
        context
      );
      const ammo = build.ammoId ? (await data.loadAmmo([build.ammoId]))[0] ?? null : null;
      const before = computeStats(build.root, data.lookup, priceSources, ammo, bought);
      const after = computeStats(result.root, data.lookup, priceSources, ammo, bought);
      // Optimising an optimised build replaces the goal in its name instead of stacking another.
      const name = input.name?.trim() || `${build.name.replace(GOAL_SUFFIX, "")} (${goal})`;
      const description = await describeBuild(context, pricing, { ...build, root: result.root, name });
      const weapon = data.lookup.get(build.weaponId);
      const weaponPrice = weapon ? effectivePrice(weapon, priceSources) : null;
      const cheapest = Math.round(result.costRUB);
      const unbuyable = unbuyableProblem(description, prices);
      // A build that can't be bought from the allowed sources has no honest total to compare.
      const withinBudget = result.withinBudget && !unbuyable;
      const overBudget = budgetRUB !== undefined && !result.withinBudget;
      const problems = [
        ...(unbuyable ? [unbuyable] : []),
        ...unmetProblems(result, { optic, suppressed }),
        ...(result.conflicts > 0 ? [`${result.conflicts} part conflict${result.conflicts === 1 ? "" : "s"} could not be resolved; see conflicts.`] : []),
        ...(description.problems ?? []),
      ];
      const saved = saveTo ? await saveBuildTo(context, saveTo, { ...build, root: result.root }) : null;
      return {
        gameMode,
        goal,
        ...(saved ? { saved } : {}),
        changed: result.changed,
        withinBudget,
        // So callers quote what is left instead of subtracting; 0 when over budget (see notice),
        // and absent when the build can't be bought, since its cost leaves parts out.
        ...(budgetRUB === undefined || unbuyable ? {} : { budgetLeftRUB: Math.max(0, budgetRUB - cheapest) }),
        ...(overBudget && !unbuyable
          ? {
              minimumCostRUB: cheapest,
              notice: `The budget of ${formatRoubles(budgetRUB)} can't be met: the cheapest build the optimiser found costs ${formatRoubles(cheapest)}${weaponPrice === null ? "" : ` (the weapon alone costs ${formatRoubles(weaponPrice)})`}. This is that build; raise the budget to at least ${formatRoubles(cheapest)}, or allow more price sources or trader levels.`,
            }
          : {}),
        ...(unbuyable ? { notice: `${unbuyable} withinBudget is false because costRUB leaves those out.` } : {}),
        remainingConflicts: result.conflicts,
        changes: diffBuildTrees(build.root, result.root, data.lookup)
          .filter((row) => row.status !== "same")
          .map((row) => ({
            slot: [...row.context, row.label].join(" / "),
            status: row.status,
            before: itemName(data.lookup, row.left),
            after: itemName(data.lookup, row.right),
          })),
        statChanges: statDeltas(before, after).map((delta) => ({
          stat: delta.label,
          before: round(delta.left, 2),
          after: round(delta.right, 2),
          change: delta.delta,
          verdict: delta.verdict,
        })),
        ...description,
        problems,
        ...(build.warnings.length ? { warnings: build.warnings } : {}),
      };
    }
  );

  define(
    "compare_builds",
    {
      outputSchema: compareBuildsOutput,
      inputSchema: {
        left: buildInputSchema,
        right: buildInputSchema,
        includeUnchangedSlots: z.boolean().default(false),
        gameMode: gameModeSchema,
        priceSources: priceSourcesSchema,
      },
    },
    async ({ left: leftInput, right: rightInput, includeUnchangedSlots, gameMode, priceSources: prices }, { read, noteSubject }) => {
      const pricing = await loadBuildPricing(read, gameMode, prices);
      const { data, sources: priceSources } = pricing;
      const [left, right] = await Promise.all([
        resolveBuild(data, await expandBuildInput(context, leftInput)),
        resolveBuild(data, await expandBuildInput(context, rightInput)),
      ]);
      noteSubject({ kind: "weapon", id: left.weaponId });
      const [leftBought, rightBought] = await Promise.all([
        purchaseContext(pricing, left.weaponId),
        purchaseContext(pricing, right.weaponId),
      ]);
      const ammoIds = [left.ammoId, right.ammoId].filter((id): id is string => Boolean(id));
      const ammo = new Map(
        (ammoIds.length ? await data.loadAmmo(ammoIds) : []).map((entry) => [entry.id, entry])
      );
      const leftStats = computeStats(left.root, data.lookup, priceSources, ammo.get(left.ammoId ?? "") ?? null, leftBought);
      const rightStats = computeStats(right.root, data.lookup, priceSources, ammo.get(right.ammoId ?? "") ?? null, rightBought);
      return {
        gameMode,
        left: { name: left.name, weapon: itemName(data.lookup, left.weaponId), ammo: ammo.get(left.ammoId ?? "")?.name ?? null },
        right: { name: right.name, weapon: itemName(data.lookup, right.weaponId), ammo: ammo.get(right.ammoId ?? "")?.name ?? null },
        stats: statDeltas(leftStats, rightStats).map((delta) => ({
          stat: delta.label,
          left: round(delta.left, 2),
          right: round(delta.right, 2),
          difference: delta.delta,
          better: delta.better,
          rightIs: delta.verdict,
        })),
        slots: diffBuildTrees(left.root, right.root, data.lookup)
          .filter((row) => includeUnchangedSlots || row.status !== "same")
          .map((row) => ({
            slot: [...row.context, row.label].join(" / "),
            status: row.status,
            left: itemName(data.lookup, row.left),
            right: itemName(data.lookup, row.right),
          })),
        ...(left.warnings.length || right.warnings.length
          ? { warnings: [...left.warnings.map((w) => `Left: ${w}`), ...right.warnings.map((w) => `Right: ${w}`)] }
          : {}),
      };
    }
  );
}
