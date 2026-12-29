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
  | { status: "ambiguous"; weapons: CatalogItem[] }
  /** It describes a calibre or maker and a class no weapon has ("9x39 SMG", "Glock rifle"); `near` are the weapons of that calibre or maker. */
  | { status: "none"; near: CatalogItem[] };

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
  /** First words of the name and short name, and the initials a name starts with ("bt" for B&T). */
  leading: ReadonlySet<string>;
  calibres: ReadonlySet<string>;
  /** Class and variant words, after the calibre ("sawed", "off", "shotgun"), what players call the class ("smg"), and their plurals. */
  classWords: ReadonlySet<string>;
}

/** The words a reference is read against. */
type WordsToRead = Pick<WeaponWords, "modelRuns" | "modelPhrases" | "modelNumbers" | "leading" | "calibres" | "classWords">;

const CALIBRE = /^(\d+(\.\d+)?x\d+\p{L}*|\.\d+\p{L}*|\d+(\.\d+)?(ga|mm)|\d+\.\d+)$/u;

/** Names players use that the game's don't hold, or that name one weapon whatever else is named after it. */
const NICKNAMES = new Map([
  ["m4", "m4a1"],
  ["g17", "glock 17"],
  ["g18", "glock 18c"],
  ["g18c", "glock 18c"],
  ["g19x", "glock 19x"],
  ["deagle", "desert eagle"],
  ["ak-47", "akm"],
  ["ak47", "akm"],
  ["ak 47", "akm"],
  ["aksu", "aks-74u"],
  ["krink", "aks-74u"],
  ["krinkov", "aks-74u"],
  ["fal", "sa58"],
  ["fn fal", "sa58"],
  ["makarov", "pm"],
  ["mosin nagant", "mosin"],
  ["r700", "m700"],
]);

/** Words of makers and models too common to name a weapon by themselves. */
const COMMON_WORDS = new Set(
  "a1 a3 accuracy armament armory arms assault auto company custom defense desert dynamics gen guns infantry international lone magnum mk mod model off pistol pro research s short smg sniper star super tech type ver weapons".split(" ")
);

/** Before a name, these say nothing of it. */
const ARTICLES = new Set("a an any my the".split(" "));

/** What players add to a model ("the M4 carbine"), whichever class the game gives the weapon. */
const EXTRA_WORDS = new Set([
  ...ARTICLES,
  ..."assault carbine dmr gun handgun launcher lmg machine marksman mg pistol revolver rifle shotgun smg sniper submachine weapon".split(" ").flatMap((word) => [word, `${word}s`]),
]);

/** The game's class names by what players call them. */
const CLASS_NAMES: readonly (readonly [RegExp, string])[] = [
  [/\bsubmachine gun\b/, "smg"],
  [/\blight machine gun\b/, "lmg"],
  [/\bmachine gun\b/, "mg"],
  [/\bmarksman rifle\b/, "dmr"],
  [/\bassault rifle\b/, "ar"],
  [/\bpistol\b/, "handgun"],
];
/** The names that are a class by themselves. "AR" isn't: it is also the AR-15's. */
const CLASS_ABBREVIATIONS = new Set(["smg", "smgs", "lmg", "lmgs", "mg", "mgs", "dmr", "dmrs", "handgun", "handguns"]);

const MAX_RUN = 5;
/** Longer references aren't weapon names, and matching them would only cost time. */
const MAX_UNITS = 12;

/**
 * Classes that have a part in them are one word: "MP-43 barrel" is a barrel, not the double-barrel
 * shotgun, and "MXLR lever" a lever. "Pump shotgun" is a pump-action one.
 */
const joinClasses = (text: string) =>
  text.replace(/double[\s-]+barrel/g, "doublebarrel").replace(/(?<!\p{L})(bolt|lever|pump)(?:[\s-]+action|(?=\s+(?:gun|carbine|rifle|shotgun|sniper)))/gu, "$1action");
const wordsIn = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const tokensIn = (text: string) => joinClasses(normalizeText(text)).split(/[\s(),]+/).filter(Boolean);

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
    const classTokens = tokens.slice(at).filter((token) => !CALIBRE.test(token)).flatMap(wordsIn);
    const className = classTokens.join(" ");
    const classWords = new Set(
      [...classTokens, ...CLASS_NAMES.filter(([pattern]) => pattern.test(className)).map(([, name]) => name)].flatMap((word) => [word, `${word}s`])
    );
    result = {
      weapon,
      name: normalizeText(weapon.name),
      model: new Set(model),
      shortWords,
      short: wordsIn(normalizeText(weapon.shortName ?? "")).join(""),
      modelRuns,
      modelPhrases,
      modelNumbers: new Set([...modelRuns].flatMap(modelNumbersOf)),
      leading: new Set([model[0], shortWords[0], ...(model[0]?.length === 1 && model[1]?.length === 1 ? [model[0] + model[1]] : [])].filter(Boolean)),
      calibres,
      classWords,
    };
  }
  parsed.set(weapon, result);
  return result;
}

/** Calibres and classes written apart or together, as the weapons' names have them. */
const SPELLINGS: readonly (readonly [RegExp, string])[] = [
  [/(\d)(?:\s+x\s*|\s*×\s*)(?=\d)/gi, "$1x"],
  // "9x 19", but not "19X 9mm", which is the Glock and its calibre, nor a sight's "1x 4x".
  [/(?<![\p{L}\d.])(?!19x)(\d+(?:\.\d+)?)x\s+(?=\d+(?![\dx]))/giu, "$1x"],
  [/(\d)[\s-]*(?:gauge|ga)(?![\p{L}\d])/giu, "$1ga"],
  [/(\d)\s+mm(?![\p{L}\d])/giu, "$1mm"],
  [/(?<![\p{L}\d.])\.?45\s*acp(?![\p{L}\d])/giu, ".45 ACP"],
  [/(?<!\p{L})sub[\s-]*machine[\s-]*gun/giu, "submachine gun"],
  [/(?<!\p{L})machinegun/giu, "machine gun"],
  [/(?<!\p{L})(hand|shot)[\s-]+gun/giu, "$1gun"],
];

/**
 * A reference as the game's names would spell it, without an article before it: "any 9 mm sub-machine
 * gun" is "9mm submachine gun", and no weapon of the "Knight's Armament Company".
 */
export function spelledAsNames(reference: string) {
  return withoutArticle(SPELLINGS.reduce((text, [pattern, spelling]) => text.replace(pattern, spelling), reference));
}

export function withoutArticle(reference: string) {
  const words = reference.trim().split(/\s+/);
  while (words.length > 1 && ARTICLES.has(normalizeText(words[0]))) words.shift();
  return words.join(" ");
}

/** The reference as words, however it is spelled: a calibre kept as one ("7.62x51"), with nicknames spelled out. */
export function weaponReferenceWords(reference: string) {
  const tokens = tokensIn(spelledAsNames(reference));
  const spelled: string[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const pair = NICKNAMES.get(`${tokens[at]} ${tokens[at + 1]}`);
    spelled.push(...tokensIn(pair ?? NICKNAMES.get(tokens[at]) ?? tokens[at]));
    if (pair) at++;
  }
  return spelled.flatMap((token) => (CALIBRE.test(token) ? [token] : wordsIn(token)));
}

/** True when a run of the reference is distinctive enough to say which weapon is meant. */
function names(run: string, words: WordsToRead) {
  if (COMMON_WORDS.has(run) || EXTRA_WORDS.has(run) || words.calibres.has(run)) return false;
  if (/^\d+$/.test(run)) return run.length >= 3;
  return run.length > 2 || /\d/.test(run) || (run.length === 2 && words.leading.has(run));
}

// What reading a reference as a weapon costs. The cheapest reading wins, and each kind outweighs any
// number of the kinds above it.
/** Words read as one that the weapon doesn't split there ("MP 5"): "2-15" is the ADAR 2-15 before the VPO-215. */
const JOINED = 1;
/** A word that is the weapon's class rather than its model's: "UZI PRO SMG" isn't the UZI PRO Pistol, also an SMG. */
const CLASS_WORD = 1;
/** A bare number read as the calibre ("Vector 45"): "PP-9" isn't every 9 mm PP. */
const BARE_CALIBRE = MAX_UNITS * (JOINED + CLASS_WORD) + 1;
const MODEL_NUMBER = MAX_UNITS * BARE_CALIBRE + 1;
/** A class the game doesn't give the weapon ("M4 carbine"). */
const EXTRA_WORD = MAX_UNITS * MODEL_NUMBER + 1;

/** Adjacent words of a reference read as one, worked out once for every weapon it is compared with. */
interface Run {
  end: number;
  text: string;
  phrase: string;
  /** What joining them costs when the weapon's own name doesn't split there. */
  joined: number;
}

/** The runs starting at each word of a reference. */
function runsOf(units: readonly string[]): Run[][] {
  return units.map((_, start) => {
    const runs: Run[] = [];
    for (let end = start + 1; end <= Math.min(units.length, start + MAX_RUN); end++) {
      const words = units.slice(start, end);
      runs.push({ end, text: words.join(""), phrase: words.join(" "), joined: (words.length - 1) * JOINED });
    }
    return runs;
  });
}

/**
 * The cheapest readings of the whole reference as this weapon: one where a word names it, and one that
 * only describes it ("9x19 pistol"). Infinity when a word doesn't fit.
 */
function costOf(runs: readonly Run[][], words: WordsToRead) {
  // The cheapest reading of the units from each position on, by whether one of them names the weapon.
  const from = Array.from({ length: runs.length + 1 }, () => ({ named: Infinity, unnamed: Infinity }));
  from[runs.length].unnamed = 0;
  for (let start = runs.length - 1; start >= 0; start--) {
    const here = from[start];
    for (const { end, text, phrase, joined } of runs[start]) {
      const rest = from[end];
      if (rest.named === Infinity && rest.unnamed === Infinity) continue;
      const isModel = words.modelRuns.has(text);
      let cost = Infinity;
      // "SMG" alone is a class even where the model has it: "UZI SMG" is the UZI, "UZI PRO SMG" the one named so.
      if (isModel && !(words.classWords.has(text) && isClass(text))) cost = 0;
      else if (words.classWords.has(text)) cost = CLASS_WORD;
      else if (words.calibres.has(text)) cost = /^\d+$/.test(text) ? BARE_CALIBRE : 0;
      else if (words.modelNumbers.has(text)) cost = MODEL_NUMBER;
      else if (EXTRA_WORDS.has(text)) cost = EXTRA_WORD;
      if (cost === Infinity) continue;
      const naming = (isModel || cost === MODEL_NUMBER) && names(text, words);
      if (!words.modelPhrases.has(phrase)) cost += joined;
      here.named = Math.min(here.named, cost + (naming ? Math.min(rest.named, rest.unnamed) : rest.named));
      if (!naming) here.unnamed = Math.min(here.unnamed, cost + rest.unnamed);
    }
  }
  return from[0];
}

const weaponsByRun = new WeakMap<readonly CatalogItem[], Map<string, WeaponWords[]>>();

/** The weapons by each run that could name them. Memoised per list. */
function runIndex(weapons: readonly CatalogItem[]) {
  let index = weaponsByRun.get(weapons);
  if (!index) {
    index = new Map();
    for (const weapon of weapons) {
      const words = weaponWords(weapon);
      if (!words) continue;
      for (const run of new Set([...words.modelRuns, ...words.modelNumbers])) {
        if (!names(run, words)) continue;
        const named = index.get(run);
        if (named) named.push(words);
        else index.set(run, [words]);
      }
    }
    weaponsByRun.set(weapons, index);
  }
  return index;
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

const makerOf = (words: WeaponWords) => [...words.model][0];

const makerWords = new WeakMap<WeaponWords, ReadonlySet<string>>();

/**
 * The words before the model: "kel tec" of the Kel-Tec RFB, "tdi kriss" of the KRISS Vector. The model
 * starts where the short name does, or at its number when the short name is another ("Mk 43 Mod 1").
 */
function makersOf(words: WeaponWords) {
  let makers = makerWords.get(words);
  if (!makers) {
    const model = [...words.model];
    const at = model.findIndex((word) => words.shortWords.includes(word));
    const end = at === -1 ? model.findIndex((word) => /\d/.test(word)) : at;
    const maker = model.slice(0, Math.max(end, 1));
    // "Kel-Tec" is "KelTec" too, and "Knight's" is "Knights".
    makers = new Set([...maker, maker.join(""), ...(maker[1] === "s" ? [`${maker[0]}s`] : [])].filter((word) => !isClass(word)));
    makerWords.set(words, makers);
  }
  return makers;
}

const NO_WORDS: ReadonlySet<string> = new Set();

const classVocabularies = new WeakMap<readonly CatalogItem[], WordsToRead>();

/** Every calibre and class word of the weapons, as if one weapon had them all. Memoised per list. */
function classVocabulary(weapons: readonly CatalogItem[]): WordsToRead {
  let vocabulary = classVocabularies.get(weapons);
  if (!vocabulary) {
    const all = weapons.flatMap((weapon) => weaponWords(weapon) ?? []);
    vocabulary = asDescribed({
      calibres: new Set(all.flatMap((words) => [...words.calibres])),
      classWords: new Set(all.flatMap((words) => [...words.classWords])),
    });
    classVocabularies.set(weapons, vocabulary);
  }
  return vocabulary;
}

/** A weapon's calibre and class without its model, which describes nothing: "AR-type" isn't the Type 20. */
const asDescribed = ({ calibres, classWords }: Pick<WeaponWords, "calibres" | "classWords">): WordsToRead => ({
  calibres,
  classWords,
  modelRuns: NO_WORDS,
  modelPhrases: NO_WORDS,
  modelNumbers: NO_WORDS,
  leading: NO_WORDS,
});

/** Words that say nothing of a class, though "gun" does after "machine". */
const FILLER = new Set([...ARTICLES, "gun", "guns", "weapon", "weapons"]);
const isFiller = (units: readonly string[], at: number) => FILLER.has(units[at]) && !/^(sub)?machine$/.test(units[at - 1] ?? "");

/** True when a reference has the weapon's maker and nothing of its model: "SIG rifle", "IWI 9x19 SMG". */
function namesOnlyMaker(units: readonly string[], words: WeaponWords, { calibres, classWords }: WordsToRead) {
  const makers = makersOf(words);
  if (words.model.size < 2 || !units.some((unit) => makers.has(unit))) return false;
  return units.every((unit) => {
    if (makers.has(unit)) return true;
    // A class even where the model has it: "IWI 9x19 pistol" isn't the UZI PRO Pistol, an SMG. But the
    // Auto Assault-12 is no assault weapon: there the word is its model's.
    if (isClass(unit)) return unit !== "assault" || !words.model.has(unit) || words.classWords.has(unit);
    return words.model.has(unit) ? COMMON_WORDS.has(unit) : calibres.has(unit) || classWords.has(unit);
  });
}

const RIFLE = /^(rifle|carbine)s?$/;

/**
 * Which of these weapons are of every class and calibre asked for. Class words in a model don't count, as
 * in matchDescription: the UZI PRO SMG is one of three "IWI SMGs". Players call rifles carbines and
 * carbines rifles, so either will do when none is closer.
 */
function ofClass(units: readonly string[], weapons: readonly WeaponWords[]) {
  const having = (eitherRifle: boolean) =>
    weapons.filter((words) =>
      units.every((unit, at) => {
        if (isFiller(units, at) || makersOf(words).has(unit) || words.classWords.has(unit)) return true;
        if (isClass(unit)) return eitherRifle && RIFLE.test(unit) && [...words.classWords].some((word) => RIFLE.test(word));
        return words.model.has(unit) || words.calibres.has(unit);
      })
    );
  const exact = having(false);
  return exact.length ? exact : having(true);
}

const withoutFinishes = (fits: readonly WeaponWords[]) =>
  fits.filter(
    (words, at) => !fits.some((base) => words.name.startsWith(`${base.name} (`)) && fits.findIndex((other) => other.name === words.name) === at
  );

const ambiguousBetween = (fits: readonly WeaponWords[]): WeaponMatch => ({
  status: "ambiguous",
  weapons: fits.map((words) => words.weapon).sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name)),
});

const isClass = (unit: string) => EXTRA_WORDS.has(unit) || unit === "ar" || unit === "ars";

/** Descriptions are short ("7.62x51 bolt-action sniper rifle"), and every weapon is compared with them. */
const MAX_DESCRIPTION = 6;

/**
 * The weapons a reference describes by calibre and class, when it names none: "9x19 pistol" is every one
 * of them, not whichever ranks first. One word ("rifle", "9x19") describes too much to be a weapon's,
 * unless it can only be a class ("SMG") or says it is a gun's ("9x19 gun").
 */
function matchDescription(weapons: readonly CatalogItem[], reference: readonly string[]): WeaponMatch | null {
  const units = reference.filter((_, at) => !isFiller(reference, at));
  // "9x19 gun" is every weapon of the calibre, not the submachine guns.
  const isAnyClass = reference.some((unit) => /^(gun|weapon)s?$/.test(unit)) && units.length > 0 && !units.some(isClass);
  if (units.length > MAX_DESCRIPTION || (units.length < 2 && !isAnyClass && !CLASS_ABBREVIATIONS.has(units[0]))) return null;
  const runs = runsOf(units);
  if (!(isAnyClass || units.some(isClass)) || costOf(runs, classVocabulary(weapons)).unnamed >= EXTRA_WORD) return null;
  const all = weapons.flatMap((weapon) => weaponWords(weapon) ?? []);
  const describedBy = (read: readonly Run[][]) => withoutFinishes(all.filter((words) => costOf(read, asDescribed(words)).unnamed < EXTRA_WORD));
  let fits = describedBy(runs);
  // "9x19 rifle" is the carbines, when no rifle is of the calibre (see ofClass).
  if (!fits.length) fits = describedBy(runsOf(units.map((unit) => (RIFLE.test(unit) ? (unit.startsWith("rifle") ? "carbine" : "rifle") : unit))));
  if (!fits.length) {
    const calibres = runs.flat().map((run) => run.text).filter((text) => classVocabulary(weapons).calibres.has(text));
    const near = calibres.length ? withoutFinishes(all.filter((words) => calibres.some((calibre) => words.calibres.has(calibre)))) : [];
    return { status: "none", near: near.map((words) => words.weapon) };
  }
  return fits.length === 1 ? { status: "found", weapon: fits[0].weapon, over: [] } : ambiguousBetween(fits);
}

/** No weapon named is of the class asked for, unless other names start with it: "MP SMG" is the MP5 and the MP7, not the MP-133 shotgun. */
function noneOfClass(weapons: readonly CatalogItem[], reference: string, near: readonly WeaponWords[]): WeaponMatch {
  const starting = weaponsStarting(weapons, reference).flatMap((weapon) => weaponWords(weapon) ?? []);
  // One is a lookalike: the USP is no "U.S. pistol".
  return starting.length > 1 ? ambiguousBetween(withoutFinishes(starting)) : { status: "none", near: near.map((words) => words.weapon) };
}

/** The weapon a reference names, several it fits equally, or null when it isn't a weapon's name. */
export function matchWeapon(weapons: readonly CatalogItem[], reference: string): WeaponMatch | null {
  const units = weaponReferenceWords(reference);
  if (!units.length || units.length > MAX_UNITS) return null;
  const runs = runsOf(units);
  const index = runIndex(weapons);
  const named = new Set(runs.flat().flatMap((run) => index.get(run.text) ?? []));
  const vocabulary = classVocabulary(weapons);
  const onlyMaker = (words: WeaponWords) => namesOnlyMaker(units, words, vocabulary);
  const costs = [...named].map((words) => ({ words, cost: costOf(runs, words).named }));
  const cheapest = Math.min(...costs.map((entry) => entry.cost));
  let fits = cheapest === Infinity ? [] : costs.filter((entry) => entry.cost === cheapest).map((entry) => entry.words);
  // "M4 carbine" is the M4, whatever the game calls it, but "Glock rifle" isn't any Glock.
  if (units.some(isClass) && fits.every(onlyMaker)) {
    const makers = [...named].filter(onlyMaker);
    fits = ofClass(units, makers);
    if (makers.length && !fits.length) return noneOfClass(weapons, reference, withoutFinishes(makers));
  }
  if (!fits.length) return matchDescription(weapons, units);

  // A short name in full wins ("SKS 7.62x39" is the SKS, not the OP-SKS), and a colour or finish is
  // the weapon it is a version of.
  const inFull = fits.filter((words) => words.short === units.filter((unit) => !EXTRA_WORDS.has(unit) && !(CALIBRE.test(unit) && words.calibres.has(unit))).join(""));
  if (inFull.length) fits = inFull;
  fits = withoutFinishes(fits);

  const plain = fits.filter((words) => (words.shortWords.includes(makerOf(words)) || !onlyMaker(words)) && fits.every((other) => other === words || isPlainNameOf(words, other)));
  const chosen = plain[0] ?? (fits.length === 1 ? fits[0] : null);
  if (chosen) return { status: "found", weapon: chosen.weapon, over: fits.filter((words) => words !== chosen).map((words) => words.weapon) };
  // One model called another class is still that model, but "AK pistol" isn't any of the AKs.
  const classes = units.filter((unit, at) => isClass(unit) && !isFiller(units, at));
  if (cheapest >= EXTRA_WORD && classes.length && !ofClass(classes, fits).length) return noneOfClass(weapons, reference, fits);
  return ambiguousBetween(fits);
}

/**
 * The weapons whose models start with each word of a reference, as a broad one is meant: "AK" is the
 * AKS-74U and the AKM too, "AK 5.45" those of that calibre, "9x19" every weapon of it. Letters and the
 * number after them are one word: "MP 7" isn't the MP-18 7.62x54R, nor "M 16" the Mk 16.
 */
export function weaponsStarting(weapons: readonly CatalogItem[], reference: string): CatalogItem[] {
  const units: string[] = [];
  for (const unit of weaponReferenceWords(reference)) {
    const last = units.at(-1) ?? "";
    // "U.S." is one word too, not the weapons that start with a U and an S.
    if ((/^\d+$/.test(unit) && /^\p{L}+$/u.test(last)) || (/^\p{L}$/u.test(last) && /^\p{L}$/u.test(unit))) units[units.length - 1] += unit;
    else units.push(unit);
  }
  if (!units.length || units.length > MAX_UNITS) return [];
  return weapons.filter((weapon) => {
    const words = weaponWords(weapon);
    if (!words) return false;
    const model = [...words.modelRuns];
    return units.every(
      (unit) =>
        words.classWords.has(unit) ||
        // The UZI PRO Pistol is an SMG, so "9x19 pistol" isn't it.
        (!isClass(unit) && model.some((run) => run.startsWith(unit))) ||
        (!/^\d+$/.test(unit) && words.calibres.has(unit))
    );
  });
}

/**
 * The weapons a reference that must be a weapon's describes, when it doesn't name one: "9 mm" is every
 * weapon of the calibre, as "9 mm gun" is, though among other items it is a round's, and "weapon" is any.
 */
export function weaponsDescribed(weapons: readonly CatalogItem[], reference: string): CatalogItem[] {
  if (matchWeapon(weapons, reference)) return [];
  const units = weaponReferenceWords(reference);
  if (units.length && units.every((unit) => FILLER.has(unit))) return withoutFinishes(weapons.flatMap((weapon) => weaponWords(weapon) ?? [])).map((words) => words.weapon);
  // Among weapons "AR" is the class, not the start of "Arms".
  const isAssaultRifle = units.length > 0 && units.every((unit) => /^ars?$/.test(unit));
  const described = matchWeapon(weapons, isAssaultRifle ? "assault rifle" : `${reference} gun`);
  return described?.status === "ambiguous" ? described.weapons : [];
}

/** A model's words without their last number or letters: "mp5sd" is "mp5", then "mp". One letter names nothing. */
function modelStems(unit: string) {
  const parts = unit.match(/\p{L}+|[^\p{L}]+/gu) ?? [];
  return parts.map((_, at) => parts.slice(0, parts.length - 1 - at).join("")).filter((stem) => stem.length > 1).slice(0, MAX_RUN);
}

/**
 * The weapons to suggest for a reference that names none: those the most of its adjacent words name
 * ("suppressed M4" is the M4A1, "AK-15" the AKs), else those a word names without its ending ("MP5SD"
 * is the MP5s). Empty for a weapon the game has nothing like ("Galil").
 */
export function weaponsNear(weapons: readonly CatalogItem[], reference: string): CatalogItem[] {
  const units = weaponReferenceWords(reference);
  if (!units.length || units.length > MAX_UNITS || matchWeapon(weapons, reference)) return [];
  const read = (texts: readonly string[]) => {
    const near = texts.flatMap((text) => {
      const match = matchWeapon(weapons, text);
      if (match?.status === "found") return [match.weapon];
      if (match) return match.status === "ambiguous" ? match.weapons : [];
      return /^ars?$/.test(text) ? weaponsDescribed(weapons, text) : [];
    });
    return [...new Set(near)];
  };
  for (let length = Math.min(units.length, MAX_RUN); length > 0; length--) {
    const near = read(units.flatMap((_, start) => (start + length <= units.length ? [units.slice(start, start + length).join(" ")] : [])));
    if (near.length) return near;
  }
  const stems = units.map(modelStems);
  for (let cut = 0; cut < Math.max(...stems.map((all) => all.length)); cut++) {
    const near = read(stems.flatMap((all) => all[cut] ?? []));
    if (near.length) return near;
  }
  return [];
}
