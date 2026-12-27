import type { CatalogItem } from "@/app/lib/cache/types";
import { normalizeText } from "./normalize-text";

/**
 * Reads a reference as a weapon's model the way players write it: "HK416" is the HK 416A5, "Colt M4"
 * the M4A1, "Kriss Vector 9mm" the 9x19 Vector. Weapon names all read "<maker and model> <calibre>
 * <class> (<variant>)", so the words before the calibre say which weapon it is, and the rest only
 * narrow it ("5.56", "rifle").
 */

export type WeaponMatch =
  /** `over` are the weapons it also fits, passed over because the reference is this one's plain name. */
  | { status: "found"; weapon: CatalogItem; over: CatalogItem[] }
  | { status: "ambiguous"; weapons: CatalogItem[] };

interface WeaponWords {
  weapon: CatalogItem;
  name: string;
  /** The model's words, from the name before the calibre. */
  model: ReadonlySet<string>;
  shortWords: readonly string[];
  short: string;
  /** Every run of adjacent model or short name words, joined: "ak", "74", "ak74". */
  modelRuns: ReadonlySet<string>;
  /** The same runs with their words apart: "ak 74". */
  modelPhrases: ReadonlySet<string>;
  /**
   * The runs that are model numbers, without their variant letters: "m4" for "m4a1" and "hk416" for
   * "hk416a5", but not "m4" for "m45a1".
   */
  modelNumbers: ReadonlySet<string>;
  /** First words of the name and short name. */
  leading: ReadonlySet<string>;
  calibres: ReadonlySet<string>;
  /** Class and variant words, after the calibre ("sawed", "off", "shotgun"). */
  classWords: ReadonlySet<string>;
}

const CALIBRE = /^(\d+(\.\d+)?x\d+\p{L}*|\.\d+\p{L}*|\d+(ga|mm)|\d+\.\d+)$/u;

/** Names players use that the game's don't hold, or that name one weapon whatever else is named after it. */
const NICKNAMES: Record<string, string> = {
  m4: "m4a1",
  g17: "glock 17",
  g18: "glock 18c",
  g18c: "glock 18c",
  g19x: "glock 19x",
  deagle: "desert eagle",
  aksu: "aks-74u",
  fal: "sa58",
  "fn fal": "sa58",
  "mosin nagant": "mosin",
  r700: "m700",
};

/** Words of makers and models too common to name a weapon by themselves. */
const COMMON_WORDS = new Set(
  "a1 a3 accuracy armament armory arms assault auto company custom defense desert dynamics gen guns infantry international lone magnum mk mod model off pistol pro research short smg sniper star super tech type ver weapons".split(" ")
);

/** What players add to a model ("the M4 carbine"), whichever class the game gives the weapon. */
const EXTRA_WORDS = new Set("a my the assault carbine dmr gun lmg machine marksman pistol revolver rifle shotgun smg sniper submachine weapon".split(" "));

const MAX_RUN = 5;
/** Longer references aren't weapon names, and matching them would only cost time. */
const MAX_UNITS = 12;

const wordsIn = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const tokensIn = (text: string) => normalizeText(text).split(/[\s(),]+/).filter(Boolean);

function addRuns(words: readonly string[], runs: Set<string>, phrases: Set<string>) {
  for (let start = 0; start < words.length; start++) {
    let run = "";
    for (let end = start; end < Math.min(words.length, start + MAX_RUN); end++) {
      run += words[end];
      runs.add(run);
      phrases.add(words.slice(start, end + 1).join(" "));
      // The M1911 is "1911" too.
      if (/^m\d{3}/.test(run)) runs.add(run.slice(1));
    }
  }
}

/** A run without the one or two variant characters after its number, when it has them. */
function modelNumbersOf(run: string) {
  return [1, 2].flatMap((length) => {
    const number = run.slice(0, -length);
    if (!/\d$/.test(number) || !/^\p{L}/u.test(run.slice(-length))) return [];
    // "416" names the 416A5; one or two digits name nothing.
    return /^\d{1,2}$/.test(number) ? [] : [number];
  });
}

/** How players write a calibre: "7.62x51" as "7.62" or "762", "9x19" as "9mm", ".45" as "45". */
function calibreNames(token: string) {
  const bare = token.replace(/\p{L}+$/u, (unit, at: number) => (token.slice(0, at).includes("x") || token.startsWith(".") ? "" : unit));
  const bore = bare.split("x")[0].replace(/(ga|mm)$/, "");
  const names = [token, bare, bore, `${bare}mm`, `${bore}mm`, ...(token.endsWith("ga") ? [`${bore}g`, `${bore}gauge`] : [])];
  return names.flatMap((name) => [name, name.replaceAll(".", "")]);
}

const parsed = new WeakMap<CatalogItem, WeaponWords | null>();

/** Null for a "weapon" whose name has no calibre after its model: the hand flares. */
function weaponWords(weapon: CatalogItem): WeaponWords | null {
  const known = parsed.get(weapon);
  if (known !== undefined) return known;
  const tokens = tokensIn(weapon.name);
  const at = tokens.findIndex((token) => CALIBRE.test(token));
  let result: WeaponWords | null = null;
  if (at > 0) {
    const model = tokens.slice(0, at).flatMap(wordsIn);
    const shortTokens = tokensIn(weapon.shortName ?? "");
    const shortWords = shortTokens.filter((token) => !CALIBRE.test(token)).flatMap(wordsIn);
    const modelRuns = new Set<string>();
    const modelPhrases = new Set<string>();
    addRuns(model, modelRuns, modelPhrases);
    addRuns(shortWords, modelRuns, modelPhrases);
    const calibres = new Set([...tokens.slice(at), ...shortTokens].filter((token) => CALIBRE.test(token)).flatMap(calibreNames));
    const classWords = new Set(tokens.slice(at).filter((token) => !CALIBRE.test(token)).flatMap(wordsIn));
    result = {
      weapon,
      name: normalizeText(weapon.name),
      model: new Set(model),
      shortWords,
      short: wordsIn(normalizeText(weapon.shortName ?? "")).join(""),
      modelRuns,
      modelPhrases,
      modelNumbers: new Set([...modelRuns].flatMap(modelNumbersOf)),
      leading: new Set([model[0], shortWords[0]].filter(Boolean)),
      calibres,
      classWords,
    };
  }
  parsed.set(weapon, result);
  return result;
}

/** The reference as words, a calibre kept as one ("7.62x51"), with nicknames spelled out. */
export function weaponReferenceWords(reference: string) {
  const tokens = tokensIn(reference);
  const phrase = tokens.join(" ");
  return tokensIn(NICKNAMES[phrase] ?? phrase)
    .flatMap((token) => tokensIn(NICKNAMES[token] ?? token))
    .flatMap((token) => (CALIBRE.test(token) ? [token] : wordsIn(token)));
}

/** True when a run of the reference is distinctive enough to say which weapon is meant. */
function names(run: string, words: WeaponWords) {
  if (COMMON_WORDS.has(run) || EXTRA_WORDS.has(run) || words.calibres.has(run)) return false;
  if (/^\d+$/.test(run)) return run.length >= 3;
  return run.length > 2 || /\d/.test(run) || (run.length === 2 && words.leading.has(run));
}

// What reading a reference as a weapon costs. The cheapest reading wins, and each kind outweighs any
// number of the kinds above it.
/** Words read as one that the weapon doesn't split there ("MP 5"): "2-15" is the ADAR 2-15 before the VPO-215. */
const JOINED = 1;
/** A bare number read as the calibre ("Vector 45"): "PP-9" isn't every 9 mm PP. */
const BARE_CALIBRE = MAX_UNITS * JOINED + 1;
const MODEL_NUMBER = MAX_UNITS * BARE_CALIBRE + 1;
/** A class the game doesn't give the weapon ("M4 carbine"). */
const EXTRA_WORD = MAX_UNITS * MODEL_NUMBER + 1;

/** The cheapest reading of the whole reference as this weapon, or Infinity when a word doesn't fit or none names it. */
function costOf(units: readonly string[], words: WeaponWords) {
  // The cheapest reading of the units from each position on, by whether one of them names the weapon.
  const from = Array.from({ length: units.length + 1 }, () => ({ named: Infinity, unnamed: Infinity }));
  from[units.length].unnamed = 0;
  for (let start = units.length - 1; start >= 0; start--) {
    const here = from[start];
    let run = "";
    for (let end = start; end < Math.min(units.length, start + MAX_RUN); end++) {
      run += units[end];
      const rest = from[end + 1];
      const joined = words.modelPhrases.has(units.slice(start, end + 1).join(" ")) ? 0 : (end - start) * JOINED;
      const isModel = words.modelRuns.has(run);
      let cost = Infinity;
      if (isModel || words.classWords.has(run)) cost = joined;
      else if (words.calibres.has(run)) cost = joined + (/^\d+$/.test(run) ? BARE_CALIBRE : 0);
      else if (words.modelNumbers.has(run)) cost = joined + MODEL_NUMBER;
      else if (EXTRA_WORDS.has(run)) cost = joined + EXTRA_WORD;
      if (cost === Infinity) continue;
      const naming = (isModel || (cost >= MODEL_NUMBER && cost < EXTRA_WORD)) && names(run, words);
      here.named = Math.min(here.named, cost + (naming ? Math.min(rest.named, rest.unnamed) : rest.named));
      if (!naming) here.unnamed = Math.min(here.unnamed, cost + rest.unnamed);
    }
  }
  return from[0].named;
}

const within = (words: Iterable<string>, others: ReadonlySet<string>) => [...words].every((word) => others.has(word));

/**
 * True when what both weapons are called means the first: its model is all in the other's, which adds
 * to it (SCAR-H and SCAR-H X-17, AS VAL and AS VAL MOD.4). Not when the other goes by that plain name
 * (the Saiga-12K ver.10 is "Saiga-12K"), or the first is known as a variant itself (the MP-43 that is
 * "Sawed-off").
 */
function isPlainNameOf(plain: WeaponWords, other: WeaponWords) {
  return (
    plain.model.size < other.model.size &&
    within(plain.model, other.model) &&
    !within(other.shortWords, plain.model) &&
    !plain.shortWords.some((word) => plain.classWords.has(word))
  );
}

/** The weapon a reference names, several it fits equally, or null when it isn't a weapon's name. */
export function matchWeapon(weapons: readonly CatalogItem[], reference: string): WeaponMatch | null {
  const units = weaponReferenceWords(reference);
  if (!units.length || units.length > MAX_UNITS) return null;
  const costs = weapons.flatMap((weapon) => {
    const words = weaponWords(weapon);
    return words ? [{ words, cost: costOf(units, words) }] : [];
  });
  const cheapest = Math.min(...costs.map((entry) => entry.cost));
  if (cheapest === Infinity) return null;
  let fits = costs.filter((entry) => entry.cost === cheapest).map((entry) => entry.words);

  // A short name in full wins ("SKS 7.62x39" is the SKS, not the OP-SKS), and a colour or finish is
  // the weapon it is a version of.
  const inFull = fits.filter((words) => words.short === units.filter((unit) => !EXTRA_WORDS.has(unit) && !(CALIBRE.test(unit) && words.calibres.has(unit))).join(""));
  if (inFull.length) fits = inFull;
  fits = fits.filter((words) => !fits.some((base) => words.name.startsWith(`${base.name} (`)));
  fits = fits.filter((words, index) => fits.findIndex((other) => other.name === words.name) === index);

  const plain = fits.filter((words) => fits.every((other) => other === words || isPlainNameOf(words, other)));
  const chosen = plain[0] ?? (fits.length === 1 ? fits[0] : null);
  if (chosen) return { status: "found", weapon: chosen.weapon, over: fits.filter((words) => words !== chosen).map((words) => words.weapon) };
  return {
    status: "ambiguous",
    weapons: fits.map((words) => words.weapon).sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name)),
  };
}
