import { normalizeText } from "./normalize-text";

/**
 * A quest name as names are compared: case, accents, apostrophes and punctuation are ignored, and
 * "Pt. 1", "pt1" and "p.1" read as "part 1", so "Chemical Part 1" is "Chemical - Part 1" exactly.
 */
export function questNameKey(value: string) {
  return normalizeText(value)
    .replace(/['’‘`´]/g, "")
    .replace(/[-–\u2014:.,;"“”!?()[\]/\\#]+/g, " ")
    .replace(/\b(?:pt|p)\s*(?=\d)/g, "part ")
    .replace(/\bpart(?=\d)/g, "part ")
    .replace(/\s+/g, " ")
    .trim();
}
