import { normalizeText } from "./normalize-text";

/**
 * A quest name as names are compared: case, accents, apostrophes and punctuation are ignored, and
 * "Pt. 1", "pt1" and "p.1" read as "part 1", so "Chemical Part 1" is "Chemical - Part 1" exactly.
 * Only for a part's one or two digits ending the word: "P226R" and "P226" are the pistol, not "part 226".
 */
export function questNameKey(value: string) {
  return normalizeText(value)
    .replace(/['’‘`´]/g, "")
    .replace(/[-–\u2014:.,;"“”!?()[\]/\\#]+/g, " ")
    .replace(/\b(?:pt|p)\s*(?=\d{1,2}\b)/g, "part ")
    .replace(/\bpart(?=\d)/g, "part ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A zone quest's mode tag, as its key ends ("Surprise [PVE ZONE]"): not part of the quest's name. */
const ZONE_TAG = / pv[ep] zone$/;

/** Prefer exact names, then whole words ("Part 1" before "Part 10"), then substrings.
 * A zone quest's name is exact without its mode tag too: "Surprise" is Surprise [PVE ZONE], not
 * also Surprise Gift [PVE ZONE]. Callers resolve ties by faction or map. Normalize each candidate just once. */
export function questNameMatches<T extends { name: string }>(quests: readonly T[], wanted: string) {
  const exact: T[] = [];
  const whole: T[] = [];
  const partial: T[] = [];
  for (const quest of quests) {
    const name = questNameKey(quest.name);
    if (name === wanted || name.replace(ZONE_TAG, "") === wanted) exact.push(quest);
    else if (name.includes(wanted)) {
      if (` ${name} `.includes(` ${wanted} `)) whole.push(quest);
      else partial.push(quest);
    }
  }
  return { exact: exact.length > 0, matches: exact.length ? exact : whole.length ? whole : partial };
}

export function questStem(word: string) {
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  return word;
}

/** Numeric tokens must match exactly, even when the rest of the name is approximate. */
export function matchQuestStems(given: string[], words: string[]) {
  return given.every((token) => words.some((word) => {
    if (word === token) return true;
    if (/^\d+$/.test(token) || /^\d+$/.test(word)) return false;
    return Math.min(word.length, token.length) >= 4 && (word.startsWith(token) || token.startsWith(word));
  }));
}
