import type { CatalogEntry, CatalogItem } from "@/app/lib/cache/types";
import { baseFinder, type FuzzyBudget, type RankedItem, searchCatalog, suggestNames } from "./filter-catalog";
import type { InputRejection } from "@/app/lib/input-error";
import { normalizeText } from "./normalize-text";
import { matchWeapon, spelledAsNames, weaponReferenceWords, withoutArticle } from "./weapon-reference";

export interface CatalogIndex {
  items: CatalogItem[];
  byId: Map<string, CatalogItem>;
  bySlug: Map<string, CatalogItem>;
  byName: Map<string, CatalogItem>;
  byShortName: Map<string, CatalogItem[]>;
}

export type MatchKind = "id" | "slug" | "name" | "shortName" | "search" | "fuzzy";

export interface ResolvedItem {
  item: CatalogItem;
  matchedBy: MatchKind;
  alternatives?: string[];
}

/** How a reference resolved: one item, several equally likely items, or nothing. */
export type ItemMatch =
  | (ResolvedItem & {
      status: "found";
      /** Set when other items matched as well and this one was assumed. */
      assumed?: string;
    })
  | { status: "ambiguous"; candidates: string[] }
  | {
      status: "none";
      suggestions: string[];
      /** Set when typo matching was skipped because the request's budget was spent. */
      skipped?: true;
    };

export interface MatchOptions {
  /** Shared by the references of one request, to bound typo matching across all of them. */
  budget?: FuzzyBudget;
  /**
   * An item's tarkov.dev types ("gun", "mods", ...), when the caller has them. With them, a short
   * name a weapon shares only with its own parts means the weapon (see weaponByShortName).
   */
  typesOf?: (item: CatalogItem) => readonly string[] | undefined;
}

const MAX_ALTERNATIVES = 5;
/** Names an ambiguous match lists at most. */
export const MAX_CANDIDATES = 8;
const SEARCH_POOL = 60;
/**
 * A one-word partial match resolves only when it matches this many distinct items or fewer,
 * counting variants, packs, and parts of an item as that item.
 */
const MAX_ONE_WORD_MATCHES = 1;

const catalogIndexes = new WeakMap<readonly CatalogEntry[], CatalogIndex>();

/** Indexes catalog entries by id, slug, name, and short name. Memoised per entries array. */
export function indexCatalog(entries: readonly CatalogEntry[]): CatalogIndex {
  const cached = catalogIndexes.get(entries);
  if (cached) return cached;
  const index = indexItems(
    entries.map<CatalogItem>(([id, name, shortName, , normalizedName]) => ({
      id,
      name,
      shortName,
      normalizedName,
      gridImageLink: null,
    }))
  );
  catalogIndexes.set(entries, index);
  return index;
}

/** Indexes items by id, slug, name, and short name, for matching against any list of items. */
export function indexItems(items: CatalogItem[]): CatalogIndex {
  const index: CatalogIndex = { items, byId: new Map(), bySlug: new Map(), byName: new Map(), byShortName: new Map() };
  for (const item of items) {
    index.byId.set(item.id, item);
    if (item.normalizedName) index.bySlug.set(item.normalizedName, item);
    const name = normalizeText(item.name);
    if (!index.byName.has(name)) index.byName.set(name, item);
    if (item.shortName) {
      const short = normalizeText(item.shortName);
      index.byShortName.set(short, [...(index.byShortName.get(short) ?? []), item]);
    }
  }
  return index;
}

function cleanReference(reference: string) {
  let value = reference.trim();
  const fromUrl = /\/item\/([^/?#]+)/.exec(value);
  if (fromUrl) {
    try {
      value = decodeURIComponent(fromUrl[1]);
    } catch {
      value = fromUrl[1];
    }
  }
  return value;
}

function exactMatch(index: CatalogIndex, value: string): ResolvedItem | null {
  const byId = index.byId.get(value);
  if (byId) return { item: byId, matchedBy: "id" };
  const bySlug = index.bySlug.get(value);
  if (bySlug) return { item: bySlug, matchedBy: "slug" };
  const byName = index.byName.get(normalizeText(value));
  if (byName) return { item: byName, matchedBy: "name" };
  return null;
}

function uniqueByName(items: readonly CatalogItem[]) {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.name) && seen.add(item.name));
}

/**
 * Finds the item an id, slug, item page URL, name, or short name refers to.
 *
 * Exact ids, slugs, and names win. A short name several items share, or a search whose best
 * matches tie, resolves only when the tied items are variants, packs, presets, or parts of
 * one item that also matches ("btc" names both halves of a Physical Bitcoin, so it means the
 * Physical Bitcoin; "m855" names the round and its ammo packs), and, given item types, a short
 * name a weapon shares only with its own parts means the weapon ("AK-74"), as does a weapon's
 * model however players write it ("HK416", "Colt M4"; see weaponNamed). Otherwise a one-word or short
 * name reference is ambiguous and returns the candidates instead of guessing ("red" is a
 * keycard and two flares), as is one word found inside more than one distinct item
 * ("injector", "folder"). A multi-word search tie takes the best-ranked match, unless it is one of several weapons. With no match at all,
 * words may be a typo off ("graphics crad"), flagged as fuzzy, or extra words may surround
 * a name ("RB-BK marked room key"), which is used when it is the only one.
 */
export function matchItemReference(index: CatalogIndex, reference: string, options: MatchOptions = {}): ItemMatch {
  const value = cleanReference(reference);
  if (!value) return { status: "none", suggestions: [] };
  const exact = exactMatch(index, value);
  if (exact) return { status: "found", ...exact };

  const normalized = normalizeText(value).replace(/\s+/g, " ");
  const sharingShortName = uniqueByName(index.byShortName.get(normalized) ?? []);
  // "any rifle" is a rifle, and "9 x 19 PST" a round, but "The Ninth" is in the name of a magazine.
  const spelled = spelledAsNames(value);
  if (normalizeText(spelled) !== normalized && !sharingShortName.length && !index.items.some((item) => ` ${textOf(item)} `.includes(` ${normalized} `))) {
    const match = matchItemReference(index, spelled, options);
    if (match.status === "none" ? match.skipped : !(match.status === "found" && match.matchedBy === "fuzzy")) return match;
    // Written apart, a calibre may still find a part: "5.56 mm" is in "5.56x45 228mm barrel".
    const bare = withoutArticle(value);
    if (normalizeText(bare) === normalizeText(spelled)) return match;
    const apart = matchAsWritten(index, bare, options);
    return apart.status === "none" ? match : apart;
  }
  return matchAsWritten(index, value, options);
}

/** `kindFirst` for a reference whose calibre was put in full (withFullCalibre), which nothing has as it was written. */
function matchAsWritten(index: CatalogIndex, value: string, options: MatchOptions, kindFirst = false): ItemMatch {
  const normalized = normalizeText(value).replace(/\s+/g, " ");
  const sharingShortName = uniqueByName(index.byShortName.get(normalized) ?? []);
  const { typesOf } = options;
  // Many parts carry their weapon's name as their short name: "UMP" is a stock's, "M3" a charging
  // handle's. So a short name that no other kind of item has may still name a weapon.
  const [only] = sharingShortName;
  if (sharingShortName.length === 1 && !typesOf?.(only)?.includes("mods")) return { status: "found", item: only, matchedBy: "shortName" };
  const weapon = typesOf ? weaponByShortName(sharingShortName, typesOf, value) : null;
  if (weapon) return weapon;
  let weapons: string[] = [];
  if (typesOf && sharingShortName.every((item) => isWeaponOrPart(typesOf(item)))) {
    const named = weaponNamed(index, value, typesOf);
    if (named && !named.contested) return named.match;
    weapons = named?.weapons ?? [];
  }
  if (sharingShortName.length === 1) return { status: "found", item: only, matchedBy: "shortName" };
  const unspaced = sharingShortName.length ? [] : unspacedHolders(index, normalized);
  const unspacedWeapon = typesOf ? weaponByUnspacedShortName(unspaced, typesOf, value) : null;
  if (unspacedWeapon) return unspacedWeapon;
  if (unspaced.length && !namedAsWritten(index, normalized, unspaced, typesOf)) {
    if (unspaced.length === 1) return { status: "found", item: unspaced[0], matchedBy: "shortName" };
    return { status: "ambiguous", candidates: unspaced.slice(0, MAX_CANDIDATES).map((item) => item.name) };
  }

  const numbers = numbersIn(normalized);
  const round = roundNamed(index, normalized, typesOf);
  const search = searchCatalog(index.items, round?.search ?? normalized, {
    fuzzy: true,
    limit: SEARCH_POOL,
    budget: options.budget,
    ...(round ? { filter: (item) => textOf(item).startsWith(round.calibre) } : numbers.length ? { filter: (item) => !cutsNumber(textOf(item), numbers) } : {}),
  });
  if (search.matches.length === 0 || search.fuzzy) {
    const inFull = withFullCalibre(index, normalized);
    if (inFull) return typeof inFull === "string" ? matchAsWritten(index, inFull, options, true) : { status: "ambiguous", candidates: inFull.slice(0, MAX_CANDIDATES).map((item) => item.name) };
  }
  if (search.matches.length === 0) {
    const contained = containedNameMatch(index, value);
    if (contained) return contained;
    if (search.skipped) return { status: "none", suggestions: [], skipped: true };
    return { status: "none", suggestions: suggestNames(index.items, value) };
  }
  const matches = kindFirst ? sameKindFirst(search.matches, normalized) : search.matches;
  const pool = matches.map((match) => match.item);
  const headOf = headFinder(pool, typesOf);
  const matchedBy = search.fuzzy ? "fuzzy" : "search";

  // The items with the best claim: every item sharing the short name, or the top-scoring tie.
  const contenders =
    sharingShortName.length > 1
      ? sharingShortName
      : matches.filter((match) => match.score === matches[0].score).map((match) => match.item);
  const resolved = uniqueByName(contenders.map(headOf));
  const oneWord = !normalized.includes(" ");

  // One word that only partly matches several distinct items ("injector", "folder") names none
  // of them, even when one ranks higher: "folder" starts one item's name, but the player may
  // mean the Intelligence folder just as well.
  if (oneWord && sharingShortName.length === 0) {
    const distinct = uniqueByName(pool.map(headOf));
    // Unless only one of them has it as a whole word: "ump" is the UMP, not every pump-action.
    const isWhole = wholeWordTest(normalized);
    const whole = distinct.filter((item) => isWhole(normalizeText(item.name)) || isWhole(normalizeText(item.shortName ?? "")));
    const single = distinct.length === 1 ? distinct[0] : whole.length === 1 ? whole[0] : null;
    // "57" is a word of the SFN-57 suppressor, and "5-7" the short name of a pistol's parts.
    const rivals = single ? unspaced.filter((item) => item.name !== single.name && (!isPart(item, typesOf) || isPart(single, typesOf))) : [];
    if (single && rivals.length) {
      return { status: "ambiguous", candidates: [single, ...rivals].slice(0, MAX_CANDIDATES).map((item) => item.name) };
    }
    if (distinct.length > MAX_ONE_WORD_MATCHES && whole.length === 1) {
      return { status: "found", item: whole[0], matchedBy, alternatives: alternativesTo(whole[0], pool) };
    }
    if (distinct.length > MAX_ONE_WORD_MATCHES) {
      // Weapons it names lead, ahead of the parts and other items that hold the word.
      return { status: "ambiguous", candidates: candidatesWith(unspaced, [...weapons.slice(0, MAX_CANDIDATES / 2), ...distinct.map((item) => item.name)]) };
    }
  }

  if (resolved.length === 1) {
    const [item] = resolved;
    const others = contenders.filter((contender) => contender.name !== item.name).map((contender) => contender.name);
    return {
      status: "found",
      item,
      matchedBy: normalizeText(item.shortName ?? "") === normalized ? "shortName" : matchedBy,
      alternatives: alternativesTo(item, pool),
      ...(others.length
        ? { assumed: `"${value}" also matches ${others.join(", ")}; chose ${item.name}, which they are variants or parts of.` }
        : {}),
    };
  }
  if (sharingShortName.length > 1) {
    // Weapons and other family heads come first, then the rest of the short name's holders.
    return {
      status: "ambiguous",
      candidates: uniqueByName([...familyHeads(index, normalized), ...resolved])
        .slice(0, MAX_CANDIDATES)
        .map((item) => item.name),
    };
  }
  if (oneWord) {
    return { status: "ambiguous", candidates: resolved.slice(0, MAX_CANDIDATES).map((item) => item.name) };
  }
  // Weapons that fit it equally are never guessed between, unless the others only add to the first's
  // name: "RSP-30 Yellow" is the yellow flare, not the special yellow one.
  const isWeapon = (item: CatalogItem) => Boolean(typesOf?.(item)?.includes("gun"));
  const firstWords = wordsOf(resolved[0].name);
  const addsToFirst = (item: CatalogItem) => {
    const words = new Set(wordsOf(item.name));
    return firstWords.every((word) => words.has(word));
  };
  const tied = isWeapon(resolved[0]) ? resolved.filter((item, at) => at === 0 || (isWeapon(item) && !addsToFirst(item))) : [];
  if (tied.length > 1) return { status: "ambiguous", candidates: tied.slice(0, MAX_CANDIDATES).map((item) => item.name) };
  return { status: "found", item: resolved[0], matchedBy, alternatives: alternativesTo(resolved[0], pool) };
}

/**
 * What an item in the pool counts as: the item it is a variant, pack, preset or part of, when that is
 * there too. A preset is named after its item, even one whose name ends in a bracket ("ECLiPSE RBAV-AF
 * plate carrier (Ranger Green) Default"), which baseFinder reads no further than its last word.
 */
function headFinder(pool: readonly CatalogItem[], typesOf: MatchOptions["typesOf"]) {
  const baseIn = baseFinder(pool);
  const isPreset = (item: CatalogItem) => Boolean(typesOf?.(item)?.includes("preset"));
  const owners = typesOf ? pool.filter((item) => !isPreset(item)).sort((a, b) => b.name.length - a.name.length) : [];
  return (item: CatalogItem) => {
    const owned = isPreset(item) ? (owners.find((owner) => item.name.startsWith(`${owner.name} `)) ?? item) : item;
    return baseIn(owned) ?? owned;
  };
}

/** Parts named in a weapon match's note; the rest are counted. */
const MAX_NAMED_PARTS = 3;

/**
 * The weapon among items sharing a short name, when the others are all weapon parts. The game
 * gives many parts their weapon's short name ("AK-74" is the rifle and its muzzle brake, "M4A1" the
 * rifle, its upper receiver and its front sight), and a caller who names one means the weapon.
 * Anything else sharing the name (a keycard, a flare, a second weapon) leaves it ambiguous.
 */
function weaponByShortName(
  holders: readonly CatalogItem[],
  typesOf: NonNullable<MatchOptions["typesOf"]>,
  value: string
): ItemMatch | null {
  const weapons = holders.filter((item) => typesOf(item)?.includes("gun"));
  if (weapons.length !== 1) return null;
  const [weapon] = weapons;
  const parts = holders.filter((item) => item !== weapon);
  if (!parts.every((item) => typesOf(item)?.includes("mods"))) return null;
  const named = parts.slice(0, MAX_NAMED_PARTS).map((item) => item.name);
  const more = parts.length - named.length;
  return {
    status: "found",
    item: weapon,
    matchedBy: "shortName",
    alternatives: parts.slice(0, MAX_ALTERNATIVES).map((item) => item.name),
    assumed: `"${value}" is also the short name of ${named.join(", ")}${more > 0 ? ` and ${more} more part${more === 1 ? "" : "s"}` : ""}; chose the weapon, ${weapon.name}.`,
  };
}

const isWeaponOrPart = (types: readonly string[] | undefined) => Boolean(types?.includes("gun") || types?.includes("mods"));

const weaponLists = new WeakMap<CatalogIndex, WeakMap<NonNullable<MatchOptions["typesOf"]>, CatalogItem[]>>();

/** The index's weapons, listed once for the lookups of one request. */
function weaponsIn(index: CatalogIndex, typesOf: NonNullable<MatchOptions["typesOf"]>) {
  let lists = weaponLists.get(index);
  if (!lists) weaponLists.set(index, (lists = new WeakMap()));
  let weapons = lists.get(typesOf);
  if (!weapons) lists.set(typesOf, (weapons = index.items.filter((item) => typesOf(item)?.includes("gun"))));
  return weapons;
}

const itemTexts = new WeakMap<CatalogItem, string>();

/** An item's name and short name, normalised once. */
function textOf(item: CatalogItem) {
  let text = itemTexts.get(item);
  if (text === undefined) itemTexts.set(item, (text = `${normalizeText(item.name)} ${normalizeText(item.shortName ?? "")}`));
  return text;
}

/**
 * The weapon a reference names by its model (matchWeapon), ahead of the parts named after it: "HK G3"
 * is the rifle, not its bipod. Several weapons it fits equally are the candidates, without their
 * parts. Contested when something other than a weapon, part or preset has those words in its name too
 * ("Spear" is a rifle, and a maker of plate carriers), so the search decides. A calibre and class no
 * weapon has ("9x39 SMG") is none, rather than whichever weapon or part looks closest.
 */
function weaponNamed(index: CatalogIndex, value: string, typesOf: NonNullable<MatchOptions["typesOf"]>) {
  const found = matchWeapon(weaponsIn(index, typesOf), value);
  if (!found) return null;
  // As written and with nicknames spelled out: "Makarov" is the PM, and "PM" is in its rounds' names.
  const isWhole = [...new Set([...weaponReferenceWords(value), ...wordsOf(value)])].map(wholeWordTest);
  // "9mm BT" is a round, not the B&T guns', whose name is spelled another way. "9mm PM" is the Makarov.
  const matched = found.status === "found" ? [found.weapon] : found.status === "ambiguous" ? found.weapons : [];
  const isSpelledSo = wordsOf(value).some((word) => /^\p{L}/u.test(word) && matched.some((weapon) => wholeWordTest(word)(textOf(weapon))));
  const isRound = !isSpelledSo && Boolean(roundNamed(index, normalizeText(value).replace(/\s+/g, " "), typesOf));
  const contested = isRound || index.items.some((item) => {
    const types = typesOf(item);
    if (isWeaponOrPart(types) || types?.includes("preset")) return false;
    return isWhole.every((test) => test(textOf(item)));
  });
  const namesOf = (items: readonly CatalogItem[], limit: number) => items.slice(0, limit).map((item) => item.name);
  if (found.status === "ambiguous") {
    const candidates = namesOf(found.weapons, MAX_CANDIDATES);
    return { contested, weapons: candidates, match: { status: "ambiguous", candidates } satisfies ItemMatch };
  }
  if (found.status === "none") return { contested, weapons: [], match: { status: "none", suggestions: namesOf(found.near, MAX_ALTERNATIVES) } satisfies ItemMatch };
  const { weapon, over } = found;
  const inFull = withoutSeparators(normalizeText(weapon.shortName ?? "")) === withoutSeparators(normalizeText(value));
  const passedOver = over.length ? `, not ${namesOf(over, MAX_NAMED_PARTS).join(" or ")}` : "";
  const match = {
    status: "found",
    item: weapon,
    matchedBy: inFull ? "shortName" : "search",
    alternatives: namesOf(over, MAX_ALTERNATIVES),
    // Its own short name, spaced or hyphenated differently, assumes nothing.
    ...(inFull && !over.length ? {} : { assumed: `Read "${value}" as the weapon ${weapon.name}${passedOver}.` }),
  } satisfies ItemMatch;
  return { contested, weapons: [weapon.name], match };
}

const unspacedShortNames = new WeakMap<CatalogIndex, Map<string, CatalogItem[]>>();
const withoutSeparators = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The items whose short name a reference is without its hyphens, spaces or dots ("AK74" for the AK-74),
 * a variant counting as the item it is one of.
 */
function unspacedHolders(index: CatalogIndex, normalized: string): CatalogItem[] {
  const key = withoutSeparators(normalized);
  // Only a reference with no separators of its own is a short name written without them.
  if (!key || key !== normalized) return [];
  let byKey = unspacedShortNames.get(index);
  if (!byKey) {
    byKey = new Map();
    for (const [short, items] of index.byShortName) {
      const unspaced = withoutSeparators(short);
      if (unspaced !== short) byKey.set(unspaced, [...(byKey.get(unspaced) ?? []), ...items]);
    }
    unspacedShortNames.set(index, byKey);
  }
  const holders = byKey.get(key) ?? [];
  const baseIn = baseFinder(holders);
  return uniqueByName(holders.map((item) => baseIn(item) ?? item));
}

/** The weapon among those holders, as its short name written in full would resolve: alone, or with only its parts. */
function weaponByUnspacedShortName(
  holders: readonly CatalogItem[],
  typesOf: NonNullable<MatchOptions["typesOf"]>,
  value: string
): ItemMatch | null {
  const [only] = holders;
  if (holders.length === 1) return typesOf(only)?.includes("gun") ? { status: "found", item: only, matchedBy: "shortName" } : null;
  return weaponByShortName(holders, typesOf, value);
}

/** The candidates for a word, always with the items whose short name it is without its separators. */
function candidatesWith(holders: readonly CatalogItem[], names: readonly string[]) {
  const listed = [...new Set(names)].slice(0, MAX_CANDIDATES);
  const missing = holders.map((item) => item.name).filter((name) => !listed.includes(name)).slice(0, MAX_CANDIDATES / 2);
  return [...listed.slice(0, MAX_CANDIDATES - missing.length), ...missing];
}

const isPart = (item: CatalogItem, typesOf: MatchOptions["typesOf"]) => Boolean(typesOf?.(item)?.includes("mods"));

/**
 * True when other items have the word whole, as written, so it isn't a short name missing its
 * separators: "MSA" is a headset's maker, not the note from "Ms. A.". Weapon parts have no such claim on
 * an item that isn't one: "F1" is the F-1 grenade, whichever pistol grips "F1 Firearms" makes.
 */
function namedAsWritten(index: CatalogIndex, word: string, holders: readonly CatalogItem[], typesOf: MatchOptions["typesOf"]) {
  const isWhole = wholeWordTest(word);
  const names = new Set(holders.map((item) => item.name));
  const onlyParts = holders.every((item) => isPart(item, typesOf));
  return index.items.some((item) => !names.has(item.name) && (onlyParts || !isPart(item, typesOf)) && isWhole(textOf(item)));
}

const wordsOf = (text: string) => normalizeText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Matches in order, but those whose names end as a longer reference does first: a part's name ends with
 * what it is, so "UZI 9mm barrel" is a barrel rather than the barrel retaining nut.
 */
function sameKindFirst(matches: readonly RankedItem[], normalized: string) {
  const kind = /\s(\p{L}{3,})$/u.exec(normalized)?.[1];
  const isKind = (match: RankedItem) => normalizeText(match.item.name.replace(/\s*\([^)]*\)$/, "")).endsWith(` ${kind}`);
  if (!kind || !matches.length || isKind(matches[0])) return matches;
  return [...matches.filter(isKind), ...matches.filter((match) => !isKind(match))];
}

/** The most words read for model numbers and calibres: longer references are no names. */
const MAX_NUMBERS = 8;

/** The words of a longer reference that end in a number, or are a size ("9mm"). One word alone may be the start of a name. */
function numbersIn(normalized: string) {
  const words = normalized.split(" ");
  return words.length > 1 ? words.filter((word) => /\d(mm)?$/.test(word)).slice(0, MAX_NUMBERS) : [];
}

/**
 * True when a model number is only in the text as part of another: "M4 sight" isn't the M45A1's, nor
 * "G3 mount" the G36's or "M4 mount" the CompM4's. Nor is "9mm" in "409mm".
 */
function cutsNumber(text: string, numbers: readonly string[]) {
  return numbers.some((number) => {
    let at = text.indexOf(number);
    if (at === -1) return false;
    const before = number.endsWith("mm") ? /[\d.]/ : /^\p{L}/u.test(number) ? /\p{L}/u : null;
    for (; at !== -1; at = text.indexOf(number, at + 1)) {
      const isWhole = !/\d/.test(text[at + number.length] ?? "") && !before?.test(text[at - 1] ?? "");
      if (isWhole) return false;
    }
    return true;
  });
}

const DOTLESS_CALIBRES = new Map(["12.7", "4.6", "5.45", "5.56", "5.7", "5.8", "6.8", "7.62", "9.3"].map((bore) => [bore.replace(".", ""), bore]));

/** "9" is a calibre only before a round's name ("9 BT"): elsewhere it is a model's ("PP 9"). */
function calibreStart(word: string, at: number) {
  const [, bore, unit] = /^(\d+(?:\.\d+)?(?:x\d+)?)(mm|ga)?$/.exec(word) ?? [];
  if (!bore) return null;
  if (unit === "ga") return `${bore}/70`;
  if (bore.includes("x")) return bore;
  if (!unit && !bore.includes(".") && !DOTLESS_CALIBRES.has(bore) && at > 0) return null;
  return `${DOTLESS_CALIBRES.get(bore) ?? bore}x`;
}

/**
 * The round a reference names by its calibre, as the start of rounds' names and as words to search them
 * by: "5.56mm M855" is the 5.56x45mm one, "9mm PS" no 7.62x39mm PS, and "12ga slug" a 12/70. Null when
 * no round fits, or something else has the words as they are ("30mm mount").
 */
function roundNamed(index: CatalogIndex, normalized: string, typesOf: MatchOptions["typesOf"]) {
  const words = normalized.split(" ");
  if (words.length < 2 || words.length > MAX_NUMBERS) return null;
  const at = words.findIndex((word, position) => calibreStart(word, position));
  if (at === -1) return null;
  const others = words.filter((_, other) => other !== at);
  const areWhole = others.map(wholeWordTest);
  const hasWhole = (text: string) => areWhole.every((test) => test(text));
  const has = (text: string) => others.every((word) => text.includes(word));
  const named = (calibre: string) => ({ calibre, search: words.map((word, other) => (other === at ? calibre : word)).join(" ") });
  // Grenades have theirs as it is written: "40mm VOG-25 grenade".
  if (index.items.some((item) => textOf(item).startsWith(`${words[at]} `) && typesOf?.(item)?.includes("ammo") && hasWhole(textOf(item)))) return named(words[at]);
  const calibre = calibreStart(words[at], at)!;
  const isCalibre = wholeWordTest(words[at]);
  const texts = index.items.map(textOf);
  const asWritten = texts.filter(isCalibre);
  // "9mm magazine" fits too many parts to take one, so only rounds, whose names start with it.
  const rounds = texts.filter((text) => text.startsWith(calibre));
  // Whole words come first, whichever way the calibre is read.
  const isRound = !asWritten.some(hasWhole) && (rounds.some(hasWhole) || (!asWritten.some(has) && rounds.some(has)));
  return isRound ? named(calibre) : null;
}

/**
 * A reference that nothing has as written, with its calibre in full: "UZI 9mm barrel" is "UZI 9x19
 * barrel". When what it fits has several, as "9mm magazine" does, those items.
 */
function withFullCalibre(index: CatalogIndex, normalized: string): string | CatalogItem[] | null {
  const words = normalized.split(" ");
  if (words.length < 2 || words.length > MAX_NUMBERS) return null;
  for (const [at, word] of words.entries()) {
    const calibre = word.endsWith("mm") || DOTLESS_CALIBRES.has(word) ? calibreStart(word, at) : null;
    if (!calibre) continue;
    const others = words.filter((_, other) => other !== at);
    const numbers = numbersIn(others.join(" "));
    const calibres = new Set<string>();
    const fits = index.items.filter((item) => {
      const text = textOf(item);
      const start = text.indexOf(calibre);
      if (start === -1 || /[\d.]/.test(text[start - 1] ?? "") || !others.every((other) => text.includes(other)) || cutsNumber(text, numbers)) return false;
      const [size] = /^\d*/.exec(text.slice(start + calibre.length))!;
      if (size) calibres.add(calibre + size);
      return Boolean(size);
    });
    if (calibres.size === 1) return words.map((other, position) => (position === at ? [...calibres][0] : other)).join(" ");
    if (fits.length) return uniqueByName(fits);
  }
  return null;
}

const nameWordSets = new WeakMap<CatalogIndex, { item: CatalogItem; words: ReadonlySet<string> }[]>();

/** Fewest words a name needs to be found inside a longer reference; one word is too loose ("red"). */
const MIN_CONTAINED_WORDS = 2;
const MAX_ECHO = 100;

/**
 * For a reference nothing matched: the item whose name's words are all in it, so extra words
 * don't stop a match ("RB-BK marked room key" is the RB-BK marked key). The name must hold at
 * least two words and half of the reference's; the item with the most such words wins, and a
 * tie between different items returns them as candidates rather than a guess.
 */
function containedNameMatch(index: CatalogIndex, value: string): ItemMatch | null {
  const words = new Set(wordsOf(value));
  if (words.size < MIN_CONTAINED_WORDS) return null;
  let names = nameWordSets.get(index);
  if (!names) {
    names = uniqueByName(index.items)
      .map((item) => ({ item, words: new Set(wordsOf(item.name)) }))
      .filter((entry) => entry.words.size >= MIN_CONTAINED_WORDS);
    nameWordSets.set(index, names);
  }
  let best = 0;
  let hits: CatalogItem[] = [];
  for (const entry of names) {
    const size = entry.words.size;
    if (size < best || size * 2 < words.size || size > words.size) continue;
    if (![...entry.words].every((word) => words.has(word))) continue;
    if (size > best) {
      best = size;
      hits = [];
    }
    hits.push(entry.item);
  }
  if (hits.length > 1) return { status: "ambiguous", candidates: hits.slice(0, MAX_CANDIDATES).map((item) => item.name) };
  if (hits.length === 0) return null;
  const reference = value.length > MAX_ECHO ? `${value.slice(0, MAX_ECHO - 1)}…` : value;
  return {
    status: "found",
    item: hits[0],
    matchedBy: "search",
    assumed: `No item matches "${reference}"; using ${hits[0].name}, whose name's words are all in it.`,
  };
}

/** Tests whether normalised text has the word as a whole word, not inside a longer one. */
function wholeWordTest(word: string) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u");
  return (text: string) => pattern.test(text);
}

const familyHeadNames = new WeakMap<CatalogIndex, ReadonlySet<string>>();

/**
 * Names that head a family of catalogue items: other items are named after them plus a
 * suffix (weapon presets such as "Mosin 7.62x54R bolt-action rifle (Sniper) Default", or
 * colour variants), and they are not themselves named after another item.
 */
function familyHeadSet(index: CatalogIndex): ReadonlySet<string> {
  let heads = familyHeadNames.get(index);
  if (!heads) {
    const names = [...new Set(index.items.map((item) => item.name))].sort();
    // Names extending another sort right after it, so one pass finds every family.
    const extended = new Set<string>();
    const extension = new Set<string>();
    const stack: string[] = [];
    for (const name of names) {
      while (stack.length && !name.startsWith(`${stack[stack.length - 1]} `)) stack.pop();
      if (stack.length) {
        extended.add(stack[stack.length - 1]);
        extension.add(name);
      }
      stack.push(name);
    }
    heads = new Set([...extended].filter((name) => !extension.has(name)));
    familyHeadNames.set(index, heads);
  }
  return heads;
}

const MAX_FAMILY_HEADS = 4;

/**
 * Family heads a short reference most plausibly means, best first: the short name is the
 * word, the word is a whole word of the name, or the short name is the word plus a letter or
 * two (SVDS for SVD, MP7A1 for MP7). Parts often carry a short name that is also a weapon's
 * ("Mosin" is a magazine and a pistol grip; "SVD" two magazines), and these put the weapons
 * (the Mosin rifles, the SVDS) among the candidates.
 */
function familyHeads(index: CatalogIndex, word: string): CatalogItem[] {
  const heads = familyHeadSet(index);
  const isWhole = wholeWordTest(word);
  const rankOf = (item: CatalogItem) => {
    const short = normalizeText(item.shortName ?? "");
    if (short === word) return 0;
    if (isWhole(normalizeText(item.name))) return 1;
    if (short.startsWith(word) && /^[\p{L}\p{N}]{1,2}$/u.test(short.slice(word.length))) return 2;
    return -1;
  };
  return uniqueByName(index.items.filter((item) => heads.has(item.name)))
    .map((item) => ({ item, rank: rankOf(item) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
    .slice(0, MAX_FAMILY_HEADS)
    .map((entry) => entry.item);
}

function alternativesTo(item: CatalogItem, pool: readonly CatalogItem[]) {
  return pool
    .filter((other) => other.name !== item.name)
    .slice(0, MAX_ALTERNATIVES)
    .map((other) => other.name);
}

/** How an unmatched reference was refused, for the log: the kind, and how many names came back. */
export function rejectionOf(match: Exclude<ItemMatch, { status: "found" }>): InputRejection {
  return match.status === "ambiguous"
    ? { reason: "ambiguous", offered: match.candidates.length }
    : { reason: "not_found", offered: match.suggestions.length };
}

/**
 * The single item a reference most likely means, or null. Ambiguous references return the
 * first candidate as a search match; use matchItemReference to tell them apart.
 */
export function resolveItemReference(index: CatalogIndex, reference: string): ResolvedItem | null {
  const match = matchItemReference(index, reference);
  if (match.status === "none") return null;
  if (match.status === "ambiguous") {
    const [first, ...rest] = match.candidates;
    const item = index.byName.get(normalizeText(first));
    return item ? { item, matchedBy: "search", alternatives: rest } : null;
  }
  return { item: match.item, matchedBy: match.matchedBy, ...(match.alternatives ? { alternatives: match.alternatives } : {}) };
}
