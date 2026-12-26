/**
 * Readable names for mobs tarkov.dev hasn't translated yet, keyed by the untranslated text it gives
 * (or the mob id, if even that is missing). Only that exact text is replaced, so tarkov.dev's own
 * translation wins as soon as it arrives. The game's items spell the boss "Povodyr" ("Povodyr's map").
 */
const UNTRANSLATED_MOB_NAMES: Readonly<Record<string, string>> = {
  bossPovadyr: "Povodyr",
  "bossPovadyr Guard": "Povodyr Guard",
  followerPovadyr: "Povodyr Guard",
  "bossPovadyrPhantom Guard": "Povodyr Phantom Guard",
  followerPovadyrPhantom: "Povodyr Phantom Guard",
  untarPatrolman: "UNTAR Patrolman",
  untarQRF: "UNTAR QRF",
  untarSecurity: "UNTAR Security",
  untarSniper: "UNTAR Sniper",
};

/**
 * A mob's name to show: a readable stand-in for one tarkov.dev left untranslated, or a camel-case id
 * ("infectedScreamer") as words ("Infected screamer"). Translated names are kept as they are.
 */
export function readableMobName(name: string) {
  if (Object.hasOwn(UNTRANSLATED_MOB_NAMES, name)) return UNTRANSLATED_MOB_NAMES[name];
  if (!/^[a-z]+(?:[A-Z][a-z]+)+$/.test(name)) return name;
  const words = name.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
