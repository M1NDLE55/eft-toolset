import type { BuildItemData, BuildNode } from "@/app/lib/types/gunBuilder";
import type { WeaponBuildObjective } from "@/app/lib/api/tarkov-server";
import { findQuestPage, questImages, type QuestWikiPageImage } from "@/app/lib/wiki/quest-wiki";
import { wikiSnapshotDate, type WikiPageRecord } from "@/app/lib/wiki/snapshot";
import { findConflicts } from "./conflicts";
import {
  checkRequirements,
  gunsmithStart,
  missScore,
  placeOneOf,
  taskPriorities,
  type GunsmithContext,
  type GunsmithSolution,
} from "./gunsmith";
import { effectivePrice } from "./price";
import type { PartLookup } from "./resolve";
import { carryOverChildren } from "./tree";

// Gunsmith builds from the wiki's shopping lists (data/wiki, read through the snapshot reader so the
// Worker can serve it): the lists, the notes around them, and the build they make on tarkov.dev's parts.

/** Where the wiki says a part is sold, cleaned up: "Peacekeeper / Mechanic", "LL2 (Barter) / LL3". */
export interface WikiPartSource {
  soldBy: string;
  loyaltyLevel: string;
  /** Each trader with its loyalty level, when the wiki's cell lines up with its traders. */
  offers: { trader: string; loyaltyLevel: string }[];
}

export interface WikiShoppingRow extends WikiPartSource {
  /** The Attachment cell. */
  name: string;
  /** The Icon cell, which some tables have: the same name, sometimes without the colour. */
  iconName: string | null;
  /** Rows under the same "You only need one of the below" heading share it; null for every other row. */
  alternativeGroup: string | null;
}

export interface WikiShoppingList {
  /** The weapon a multi-weapon task's list is for ("PP-19-01", "M700"); null for a task's only list. */
  label: string | null;
  rows: WikiShoppingRow[];
}

export interface GunsmithWikiPage {
  /** The build's notes, one per bullet: where the base weapon comes from, what to take off, and so on. */
  notes: string[];
  lists: WikiShoppingList[];
}

/** What the CC BY-NC-SA credit for wiki content needs. */
export interface WikiCredit {
  title: string;
  url: string;
  lastEdited: string;
  snapshotDate: string;
}

export interface GunsmithWiki extends WikiCredit, GunsmithWikiPage {
  /** The Inspect View and Modding Screen pictures, credited. */
  images: QuestWikiPageImage[];
}

const BUILD_HEADING = /^builds?$/i;
const CAPTION = /^(.*?)\s*(?:shopping list|shop\. list)$/i;
const IMAGE_LABEL = /(?:inspect view|insp\. view|modding screen|mod\. screen)$/i;

function cells(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** Splits names the wiki's table ran together: "PeacekeeperMechanic" → ["Peacekeeper", "Mechanic"]. */
export function splitTraders(raw: string): string[] {
  return raw
    .replace(/([a-z])(?=[A-Z])/g, "$1\u0000")
    .split("\u0000")
    .map((name) => name.trim())
    .filter(Boolean);
}

/** Splits loyalty levels run together the same way: "LL2 (Barter); LL3LL2 (Barter)" → two traders' levels. */
export function splitLoyaltyLevels(raw: string): string[] {
  return raw
    .split(/(?<=[^\s;])(?=LL\d)/)
    .map((level) => level.trim())
    .filter(Boolean);
}

export function partSource(soldByRaw: string, loyaltyRaw: string): WikiPartSource {
  const traders = splitTraders(soldByRaw);
  const levels = splitLoyaltyLevels(loyaltyRaw);
  const aligned = levels.length === traders.length;
  return {
    soldBy: traders.join(" / "),
    loyaltyLevel: levels.join(" / "),
    offers: traders.map((trader, index) => ({
      trader,
      loyaltyLevel: aligned ? levels[index] : traders.length === 1 ? levels.join(" / ") : "",
    })),
  };
}

/**
 * The notes and shopping lists of a Gunsmith task's wiki page. The lists sit after the "Build" or
 * "Builds" heading, each under a "… Shopping List" or "… Shop. List" caption; "You only need one of
 * the below" rows start a group of alternatives, and "OR" rows separate its members.
 */
export function parseGunsmithWikiPage(page: Pick<WikiPageRecord, "sections">): GunsmithWikiPage {
  const notes: string[] = [];
  const lists: WikiShoppingList[] = [];
  let inBuild = false;
  for (const section of page.sections) {
    const heading = section.heading.trim();
    if (/^guide$/i.test(heading)) {
      // "Note: Despite the quest specifying a CMMG Mk3 handguard, any is currently accepted."
      for (const line of section.text.split("\n")) {
        const note = /^\s*Note:\s*(.+)$/i.exec(line);
        if (note) notes.push(note[1].trim());
      }
      continue;
    }
    if (BUILD_HEADING.test(heading)) inBuild = true;
    else if (section.level <= 2) inBuild = false;
    if (!inBuild) continue;
    let caption: string | null = null;
    let list: WikiShoppingList | null = null;
    let columns = { name: -1, icon: -1, soldBy: -1, loyalty: -1 };
    let group: string | null = null;
    for (const raw of section.text.split("\n")) {
      const line = raw.trimEnd();
      if (line.trim().startsWith("|")) {
        const row = cells(line);
        const name = row.findIndex((cell) => /^attachment$/i.test(cell));
        if (name >= 0) {
          columns = {
            name,
            icon: row.findIndex((cell) => /^icon$/i.test(cell)),
            soldBy: row.findIndex((cell) => /^sold by$/i.test(cell)),
            loyalty: row.findIndex((cell) => /^loyalty level$/i.test(cell)),
          };
          list = { label: caption, rows: [] };
          lists.push(list);
          caption = null;
          group = null;
          continue;
        }
        if (!list) continue;
        if (row.length === 1 && /colspan/i.test(row[0])) {
          const text = row[0].replace(/^.*?\//, "").trim();
          if (!/^or$/i.test(text)) group = text;
          continue;
        }
        const partName = row[columns.name];
        if (!partName) continue;
        list.rows.push({
          name: partName,
          iconName: columns.icon >= 0 ? (row[columns.icon] ?? null) : null,
          ...partSource(row[columns.soldBy] ?? "", columns.loyalty >= 0 ? (row[columns.loyalty] ?? "") : ""),
          alternativeGroup: group,
        });
        continue;
      }
      list = null;
      const text = line.trim().replace(/:$/, "");
      const captioned = CAPTION.exec(text);
      if (captioned) {
        caption = captioned[1].trim() || null;
        continue;
      }
      if (!text || IMAGE_LABEL.test(text) || /^notes?$/i.test(text)) continue;
      const bullet = /^(\s*)[-*]\s+(.+)$/.exec(line);
      if (!bullet) continue;
      const note = bullet[2].trim();
      // A nested bullet qualifies the one above it: "The green brown variant can not be used."
      if (bullet[1].length > 0 && notes.length > 0) notes[notes.length - 1] = `${notes[notes.length - 1]} ${note}`;
      else notes.push(note);
    }
  }
  return { notes, lists };
}

/** A Gunsmith task's wiki page, parsed, with its credited pictures; null when there is none. */
export async function readGunsmithWiki(task: { wikiLink: string | null; name: string }): Promise<GunsmithWiki | null> {
  try {
    const page = await findQuestPage(task.wikiLink, task.name);
    if (!page) return null;
    const parsed = parseGunsmithWikiPage(page);
    if (parsed.lists.length === 0 && parsed.notes.length === 0) return null;
    return {
      title: page.title,
      url: page.url,
      lastEdited: page.lastEdited,
      snapshotDate: await wikiSnapshotDate(),
      ...parsed,
      images: await questImages(page),
    };
  } catch (error) {
    console.warn("Gunsmith wiki page could not be read:", error instanceof Error ? error.message : error);
    return null;
  }
}

// --- Matching the wiki's names to tarkov.dev's parts ---

/** Names compared without case, punctuation, quote style or spacing: `"Big Stick"`, `#423`, `AK-12`. */
export function nameKey(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const TRAILING_NOTE = /\s*\([^()]*\)\s*$/;

interface NameIndex {
  exact: Map<string, string[]>;
  /** By the name without a trailing "(Black)" or "(FDE)": tarkov.dev sometimes leaves the colour off. */
  bare: Map<string, string[]>;
}

const nameIndexes = new WeakMap<PartLookup, NameIndex>();

function nameIndex(lookup: PartLookup): NameIndex {
  let index = nameIndexes.get(lookup);
  if (index) return index;
  index = { exact: new Map(), bare: new Map() };
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    if (!key) return;
    const ids = map.get(key);
    if (!ids) map.set(key, [id]);
    else if (!ids.includes(id)) ids.push(id);
  };
  for (const item of lookup.values()) {
    if (item.isWeapon) continue;
    add(index.exact, nameKey(item.name), item.id);
    add(index.bare, nameKey(item.name.replace(TRAILING_NOTE, "")), item.id);
  }
  nameIndexes.set(lookup, index);
  return index;
}

const reachables = new WeakMap<PartLookup, Map<string, Set<string>>>();

/** Every part that can go somewhere on the weapon, through any chain of parts. */
export function compatibleParts(lookup: PartLookup, weaponId: string): Set<string> {
  let byWeapon = reachables.get(lookup);
  if (!byWeapon) reachables.set(lookup, (byWeapon = new Map()));
  const cached = byWeapon.get(weaponId);
  if (cached) return cached;
  const seen = new Set<string>();
  const stack = [weaponId];
  while (stack.length > 0) {
    const item = lookup.get(stack.pop()!);
    for (const slot of item?.slots ?? []) {
      for (const id of slot.allowedItemIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        stack.push(id);
      }
    }
  }
  byWeapon.set(weaponId, seen);
  return seen;
}

/**
 * The tarkov.dev part a wiki row names: by its name, else its icon's name, else without the colour
 * in brackets. Among several, a part that fits the weapon and can be bought wins.
 */
export function matchWikiPart(
  row: Pick<WikiShoppingRow, "name" | "iconName">,
  lookup: PartLookup,
  weaponId: string | null,
  context?: Pick<GunsmithContext, "sources">
): string | null {
  const index = nameIndex(lookup);
  const names = [row.name, ...(row.iconName && row.iconName !== row.name ? [row.iconName] : [])];
  const candidates =
    names.map((name) => index.exact.get(nameKey(name))).find((ids) => ids?.length) ??
    names.map((name) => index.bare.get(nameKey(name.replace(TRAILING_NOTE, "")))).find((ids) => ids?.length) ??
    names.map((name) => index.bare.get(nameKey(name))).find((ids) => ids?.length) ??
    [];
  if (candidates.length <= 1) return candidates[0] ?? null;
  const fits = weaponId ? compatibleParts(lookup, weaponId) : null;
  const rank = (id: string) => {
    const item = lookup.get(id) as BuildItemData;
    return (fits && !fits.has(id) ? 2 : 0) + (context && effectivePrice(item, context.sources) === null ? 1 : 0);
  };
  return [...candidates].sort((a, b) => rank(a) - rank(b))[0];
}

/** Which of a page's lists is for this weapon: the one its caption names, else the one whose parts fit it best. */
export function listForWeapon(lists: readonly WikiShoppingList[], weapon: BuildItemData, lookup: PartLookup): WikiShoppingList | null {
  if (lists.length <= 1) return lists[0] ?? null;
  const names = [weapon.name, weapon.shortName].map(nameKey);
  const fits = compatibleParts(lookup, weapon.id);
  let best = null as { list: WikiShoppingList; score: number } | null;
  for (const list of lists) {
    const label = list.label ? nameKey(list.label) : "";
    const named = label && names.some((name) => name.includes(label) || label.includes(name)) ? 1_000 : 0;
    const fitting = list.rows.filter((row) => {
      const id = matchWikiPart(row, lookup, weapon.id);
      return id !== null && fits.has(id);
    }).length;
    const score = named + fitting;
    if ((named || fitting > 0) && (!best || score > best.score)) best = { list, score };
  }
  return best?.list ?? null;
}

// --- Assembling the build ---

interface Placed {
  node: BuildNode;
  path: string[];
}

function walk(root: BuildNode, visit: (node: BuildNode, path: string[]) => void, path: string[] = []) {
  visit(root, path);
  for (const [slotId, child] of Object.entries(root.slots)) walk(child, visit, [...path, slotId]);
}

function replaceAt(root: BuildNode, path: readonly string[], next: BuildNode | null): BuildNode {
  if (path.length === 0) return next ?? root;
  const [slotId, ...rest] = path;
  const child = root.slots[slotId];
  if (!child) return root;
  const slots = { ...root.slots };
  if (rest.length === 0) {
    if (next) slots[slotId] = next;
    else delete slots[slotId];
  } else slots[slotId] = replaceAt(child, rest, next);
  return { ...root, slots };
}

function holds(node: BuildNode, ids: ReadonlySet<string>): boolean {
  return ids.has(node.itemId) || Object.values(node.slots).some((child) => holds(child, ids));
}

const contains = (root: BuildNode, id: string) => holds(root, new Set([id]));

/** How many wiki parts sit above each one: a part goes in after every listed part that could hold it. */
function depths(ids: readonly string[], lookup: PartLookup) {
  const set = new Set(ids);
  const holders = new Map<string, string[]>();
  for (const id of ids) {
    holders.set(
      id,
      ids.filter((other) => other !== id && (lookup.get(other)?.slots ?? []).some((slot) => slot.allowedItemIds.includes(id)))
    );
  }
  const memo = new Map<string, number>();
  const depth = (id: string, trail: Set<string>): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    let value = 0;
    for (const holder of holders.get(id) ?? []) {
      if (!set.has(holder) || trail.has(holder)) continue;
      value = Math.max(value, 1 + depth(holder, new Set([...trail, id])));
    }
    memo.set(id, value);
    return value;
  };
  return new Map(ids.map((id) => [id, depth(id, new Set())]));
}

interface InstallResult {
  root: BuildNode;
  /** Listed parts that couldn't be fitted. */
  unplaced: string[];
  /** Listed parts that wanted a slot another listed part already holds: alternatives of each other. */
  collisions: [string, string][];
}

/**
 * Installs the listed parts on the weapon: parts that hold other listed parts go first; each goes
 * where a listed part can hold it if it can, else in an empty slot, else in place of a part that
 * isn't listed (keeping what that part held where it fits). Listed parts are never replaced.
 */
export function installWikiParts(base: BuildNode, ids: readonly string[], objective: WeaponBuildObjective, context: GunsmithContext): InstallResult {
  const { lookup } = context;
  const wanted = [...new Set(ids)].filter((id) => lookup.has(id));
  const order = depths(wanted, lookup);
  const pending = [...wanted].sort((a, b) => order.get(a)! - order.get(b)!);
  const listed = new Set(wanted);
  const locked = new Set<string>([base.itemId]);
  const collisions: [string, string][] = [];
  let root = base;
  for (const id of pending) if (contains(root, id)) locked.add(id);
  const tryPlace = (id: string, recordCollisions: boolean) => {
    let best = null as { place: Placed & { slotId: string; occupied: BuildNode | undefined }; score: number } | null;
    const blockedBy: string[] = [];
    walk(root, (node, path) => {
      const item = lookup.get(node.itemId);
      for (const slot of item?.slots ?? []) {
        if (!slot.allowedItemIds.includes(id)) continue;
        const occupied = node.slots[slot.id];
        if (occupied && holds(occupied, locked)) {
          if (listed.has(occupied.itemId)) blockedBy.push(occupied.itemId);
          continue;
        }
        const score = (listed.has(node.itemId) ? 0 : 10) + (occupied ? 3 : 0);
        if (!best || score < best.score) best = { place: { node, path, slotId: slot.id, occupied }, score };
      }
    });
    if (!best) {
      if (recordCollisions) for (const other of blockedBy) collisions.push([id, other]);
      return false;
    }
    const { place } = best;
    const item = lookup.get(id) as BuildItemData;
    const next = place.occupied
      ? carryOverChildren(place.occupied, lookup.get(place.occupied.itemId), item)
      : { itemId: id, slots: {} };
    root = replaceAt(root, place.path, { ...place.node, slots: { ...place.node.slots, [place.slotId]: next } });
    locked.add(id);
    return true;
  };
  let left = pending.filter((id) => !locked.has(id));
  for (let round = 0; round < 4 && left.length > 0; round++) {
    const next = left.filter((id) => !tryPlace(id, false));
    if (next.length === left.length) break;
    left = next;
  }
  // Still unplaced: a listed part may need a part the list leaves out (a mount, an adapter).
  const priorities = taskPriorities(objective);
  left = left.filter((id) => {
    if (tryPlace(id, true)) return false;
    const placed = placeOneOf(root, context, new Set([id]), locked, priorities, true, 2);
    if (!placed) return true;
    root = placed;
    return false;
  });
  // A listed part that was carried off with a part it replaced, or knocked out of a slot.
  left = [...left, ...wanted.filter((id) => !left.includes(id) && !contains(root, id))];
  root = dropConflicts(root, lookup, locked);
  return { root, unplaced: left, collisions };
}

/** Removes parts that aren't listed but conflict with listed ones (or with each other). */
function dropConflicts(root: BuildNode, lookup: PartLookup, locked: ReadonlySet<string>) {
  let current = root;
  for (let round = 0; round < 12; round++) {
    const conflict = findConflicts(current, lookup).find(
      (entry) => !holds(entry.other.node, locked) || !holds(entry.source.node, locked)
    );
    if (!conflict) break;
    const loser = !holds(conflict.other.node, locked) ? conflict.other : conflict.source;
    if (loser.path.length === 0) break;
    current = replaceAt(current, loser.path, null);
  }
  return current;
}

/**
 * Takes off parts the list doesn't name, one at a time, while that brings the build closer to the
 * task: the RSASS's magazine, the PKP's bipod, a heavy preset part. Required slots stay filled.
 */
function pruneForTask(root: BuildNode, objective: WeaponBuildObjective, context: GunsmithContext, keep: ReadonlySet<string>) {
  const { lookup } = context;
  let current = root;
  let check = checkRequirements(current, objective, context);
  for (let round = 0; round < 10 && !check.passes; round++) {
    let best = null as { root: BuildNode; check: typeof check; score: number } | null;
    walk(current, (node, path) => {
      if (path.length === 0 || holds(node, keep)) return;
      const parent = path.slice(0, -1).reduce<BuildNode>((at, slotId) => at.slots[slotId], current);
      const slot = lookup.get(parent.itemId)?.slots.find((entry) => entry.id === path[path.length - 1]);
      if (slot?.required) return;
      const trimmed = replaceAt(current, path, null);
      const result = checkRequirements(trimmed, objective, context);
      const score = missScore(result);
      if (!best || score < best.score) best = { root: trimmed, check: result, score };
    });
    if (!best || best.score >= missScore(check)) break;
    current = best.root;
    check = best.check;
  }
  return { root: current, check };
}

export interface WikiBuild {
  root: BuildNode;
  check: ReturnType<typeof checkRequirements>;
  /** Wiki part sources by tarkov.dev item id, for every row that matched a part. */
  partSources: Record<string, WikiPartSource>;
  /** Rows whose name matched no tarkov.dev part. */
  unmatched: string[];
  /** Matched parts that couldn't be fitted (names). */
  unplaced: string[];
}

const MAX_COMBINATIONS = 64;

function unpricedCount(root: BuildNode, context: GunsmithContext) {
  let count = 0;
  walk(root, (node, path) => {
    const item = path.length > 0 ? context.lookup.get(node.itemId) : undefined;
    if (item && effectivePrice(item, context.sources) === null) count += 1;
  });
  return count;
}

/**
 * The wiki's build on tarkov.dev's parts: the list's parts installed on the preset (or the bare
 * weapon), with one of each set of alternatives (a "you only need one" group, or listed parts that
 * want the same slot, like the M4A1's three magazines) chosen so the build passes, can be bought and
 * costs least. Returns null when no row matches a part.
 */
export function assembleWikiBuild(
  list: WikiShoppingList,
  objective: WeaponBuildObjective,
  presetRoot: BuildNode | null,
  context: GunsmithContext
): WikiBuild | null {
  const { lookup } = context;
  const partSources: Record<string, WikiPartSource> = {};
  const unmatched: string[] = [];
  const ids: string[] = [];
  const groups = new Map<string, string[]>();
  for (const row of list.rows) {
    const id = matchWikiPart(row, lookup, objective.weaponId, context);
    if (!id) {
      unmatched.push(row.name);
      continue;
    }
    partSources[id] ??= { soldBy: row.soldBy, loyaltyLevel: row.loyaltyLevel, offers: row.offers };
    if (!ids.includes(id)) ids.push(id);
    if (row.alternativeGroup) groups.set(row.alternativeGroup, [...(groups.get(row.alternativeGroup) ?? []), id]);
  }
  if (ids.length === 0) return null;
  const base = presetRoot ?? { itemId: objective.weaponId, slots: {} };

  // Alternatives: the wiki's groups, joined with parts that turn out to want the same slot.
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  for (const members of groups.values()) for (const id of members.slice(1)) join(id, members[0]);
  const probe = installWikiParts(base, ids, objective, context);
  for (const [a, b] of probe.collisions) join(a, b);
  const sets = new Map<string, string[]>();
  for (const id of ids) sets.set(find(id), [...(sets.get(find(id)) ?? []), id]);
  const fixed = [...sets.values()].filter((members) => members.length === 1).flat();
  const choices = [...sets.values()].filter((members) => members.length > 1);

  const combinations: string[][] = [[]];
  for (const members of choices) {
    const grown: string[][] = [];
    for (const combination of combinations) for (const id of members) grown.push([...combination, id]);
    combinations.splice(0, combinations.length, ...grown.slice(0, MAX_COMBINATIONS));
  }
  const keep = new Set([objective.weaponId, ...objective.containsAll]);
  let best = null as { build: WikiBuild; rank: number[] } | null;
  for (const chosen of combinations) {
    const wanted = [...fixed, ...chosen];
    const installed = installWikiParts(base, wanted, objective, context);
    const kept = new Set([...keep, ...wanted]);
    const { root, check } = pruneForTask(installed.root, objective, context, kept);
    const rank = [check.passes ? 0 : 1, missScore(check), installed.unplaced.length, unpricedCount(root, context), check.stats.costRUB ?? Infinity];
    if (!best || compareRanks(rank, best.rank) < 0) {
      best = {
        rank,
        build: { root, check, partSources, unmatched, unplaced: installed.unplaced.map((id) => lookup.get(id)?.name ?? id) },
      };
    }
  }
  return best!.build;
}

function compareRanks(a: readonly number[], b: readonly number[]) {
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

export interface ResolvedGunsmithBuild {
  /** A build that passes every check the data can make, or null. */
  build: BuildNode | null;
  /** Where to start in the gun builder: the preset with the required parts, or the closer miss. */
  start: BuildNode;
  check: ReturnType<typeof checkRequirements>;
  source: "wiki" | "optimizer" | null;
  /** The wiki's build, passing or not; null without a list for the weapon. */
  wiki: WikiBuild | null;
}

/**
 * The wiki's build when it passes: it's a tested build and needs no search. Otherwise (no list for
 * the weapon, or the game changed under it) the optimiser's, when that passes; failing both, the
 * closer attempt's checks, with the wiki's build to start from when that's the closer one.
 */
export async function resolveGunsmithBuild(
  objective: WeaponBuildObjective,
  presetRoot: BuildNode | null,
  context: GunsmithContext,
  list: WikiShoppingList | null,
  solve: () => Promise<GunsmithSolution>
): Promise<ResolvedGunsmithBuild> {
  const wiki = list ? assembleWikiBuild(list, objective, presetRoot, context) : null;
  if (wiki?.check.passes) {
    return { build: wiki.root, start: gunsmithStart(objective, presetRoot, context), check: wiki.check, source: "wiki", wiki };
  }
  const solution = await solve();
  if (solution.build) return { build: solution.build, start: solution.start, check: solution.check, source: "optimizer", wiki };
  if (wiki && missScore(wiki.check) < missScore(solution.check)) {
    return { build: null, start: wiki.root, check: wiki.check, source: null, wiki };
  }
  return { build: null, start: solution.start, check: solution.check, source: null, wiki };
}
