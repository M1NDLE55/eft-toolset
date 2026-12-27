// The current season as tarkov.dev publishes it (pvp-season/season and season_en), and the sums the
// season page's modifier picker does. No imports, so the browser gets only this.

export interface RawSeasonPerk {
  id: string;
  /** Translation keys. */
  name?: string | null;
  description?: string | null;
  /** Null for the global modifiers. */
  points?: number | null;
  exclusiveToPerks?: string[] | null;
  imageLink?: string | null;
}

export interface RawSeason {
  id?: string | null;
  name?: string | null;
  /** Not used: Season 2's is months before it started (CURRENT_SEASON in seasonal-market.ts has the start). */
  start?: number | null;
  end?: number | null;
  imageLink?: string | null;
  perks?: { common?: RawSeasonPerk[] | null; personal?: RawSeasonPerk[] | null } | null;
}

export interface SeasonModifier {
  id: string;
  /** Null when tarkov.dev has no English for it yet. */
  name: string | null;
  /** One entry per line; empty when tarkov.dev has no English for it yet. */
  description: string[];
  image: string | null;
}

export interface PersonalModifier extends SeasonModifier {
  /** Negative for a modifier that costs points, positive for one that gives them; null when not listed. */
  points: number | null;
  /** Ids of the personal modifiers it can't be combined with. */
  excludes: string[];
}

export interface Season {
  /** When it ends, in milliseconds, or null when tarkov.dev doesn't say. */
  end: number | null;
  image: string | null;
  global: SeasonModifier[];
  personal: PersonalModifier[];
}

/** The latest time a Date can hold. */
const MAX_TIME = 8.64e15;

/** The English for a key, or null without one: the key itself is never shown. */
function textOf(key: string | null | undefined, translations: Record<string, string>) {
  const text = key && Object.hasOwn(translations, key) ? translations[key].trim() : "";
  return text && text !== key ? text : null;
}

/** The season for the page, or null when the file lists no modifiers. `imageUrl` returns a link only if it's safe to load. */
export function projectSeason(
  raw: RawSeason,
  translations: Record<string, string>,
  imageUrl: (link: unknown) => string | null
): Season | null {
  const modifier = (perk: RawSeasonPerk): SeasonModifier => ({
    id: perk.id,
    name: textOf(perk.name, translations),
    description: (textOf(perk.description, translations) ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    image: imageUrl(perk.imageLink),
  });
  const unique = (perks: RawSeasonPerk[] | null | undefined) => Array.from(new Map((perks ?? []).map((perk) => [perk.id, perk])).values());
  const common = unique(raw.perks?.common);
  const personal = unique(raw.perks?.personal);
  if (common.length + personal.length === 0) return null;

  // An exclusion counts both ways, though tarkov.dev sometimes lists it on one side only.
  const excludes = new Map(personal.map((perk) => [perk.id, new Set<string>()]));
  for (const perk of personal) {
    for (const other of perk.exclusiveToPerks ?? []) {
      if (other === perk.id || !excludes.has(other)) continue;
      excludes.get(perk.id)!.add(other);
      excludes.get(other)!.add(perk.id);
    }
  }
  const end = raw.end ?? null;
  return {
    end: end !== null && end > 0 && end <= MAX_TIME ? end : null,
    image: imageUrl(raw.imageLink),
    global: common.map(modifier),
    personal: personal.map((perk) => ({ ...modifier(perk), points: perk.points ?? null, excludes: Array.from(excludes.get(perk.id)!) })),
  };
}

/** The sum of the picked modifiers' points. */
export function pointsTotal(modifiers: readonly PersonalModifier[], picked: ReadonlySet<string>) {
  return modifiers.reduce((sum, modifier) => sum + (picked.has(modifier.id) ? (modifier.points ?? 0) : 0), 0);
}

/** The picked modifiers that rule this one out. */
export function blockersOf(modifier: PersonalModifier, picked: ReadonlySet<string>) {
  return modifier.excludes.filter((id) => picked.has(id));
}

/** Points with their sign: "+6", "−2", "0". */
export function formatPoints(points: number) {
  return points > 0 ? `+${points}` : points < 0 ? `−${Math.abs(points)}` : "0";
}
