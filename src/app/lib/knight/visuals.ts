// Knight's visual cards: built from the raw MCP data a tool already fetched, sent to the page beside
// the reply, never to the model. A tool's content string is the same with or without them, so they
// cost no tokens. Every card is checked again (sanitizeVisuals) before it is sent or stored.
import { mapConfigs } from "../maps/maps-config.ts";
import { decodePlanSharePayload } from "../maps/share.ts";
import type {
  KnightVisual,
  KnightVisualAmmoChart,
  KnightVisualBuild,
  KnightVisualItem,
  KnightVisualItemList,
  KnightVisualMap,
  KnightVisualMapPin,
  KnightVisualQuest,
  KnightVisualQuestProgress,
  KnightVisualWeapon,
} from "./api-types.ts";
import { rewriteDevOrigins, SITE } from "./links.ts";
import { MAX_VISUALS_BYTES, MAX_VISUALS_PER_MESSAGE } from "./visual-merge.ts";
import type { GameMode } from "./prompt.ts";

/** Item and part pictures from data the server already holds in memory: no MCP call, no fetch. */
export interface KnightAssetLookup {
  itemImage(ref: { id?: string; name?: string }, gameMode: GameMode): Promise<string | undefined>;
  partImage(id: string, gameMode: GameMode): Promise<string | undefined>;
}

export { MAX_VISUALS_BYTES, MAX_VISUALS_PER_MESSAGE };

const IMAGE_PREFIX = "https://assets.tarkov.dev/";
const MAX_URL_LENGTH = 4000;
const LIMITS = { rounds: 30, parts: 25, pins: 40, objectives: 15, rows: 12, availableQuests: 8, route: 60, problems: 8, tasks: 8, quests: 12, bosses: 12, maps: 8, neededItems: 12, neededQuests: 10 };

// ---------- sanitizing ----------

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => !!value && typeof value === "object" && !Array.isArray(value);

const str = (value: unknown, max = 200): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? (trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed) : undefined;
};
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
/** A number, null kept as null (the card shows "no price"), anything else dropped. */
const numOrNull = (value: unknown): number | null | undefined => (value === null ? null : num(value));
const bool = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);
const strOrNull = (value: unknown, max = 200): string | null | undefined => (value === null ? null : str(value, max));
const strs = (value: unknown, maxItems: number, max = 120): string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const out = value.map((entry) => str(entry, max)).filter((entry): entry is string => !!entry).slice(0, maxItems);
  return out.length ? out : undefined;
};
const objs = (value: unknown, maxItems: number): Obj[] => (Array.isArray(value) ? value.filter(isObj).slice(0, maxItems) : []);

/** Leaves out undefined fields so the JSON stays small. */
function compact<T extends object>(value: T): T {
  const record = value as Obj;
  for (const key of Object.keys(record)) if (record[key] === undefined) delete record[key];
  return value;
}

/**
 * A link the page may render: a site path, the site, or the origin this chat runs on (made a path,
 * so a stored card's link still works when read back without that origin). Nothing else.
 */
function safeLink(value: unknown, allowedOrigin?: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const link = value.trim();
  if (!link || link.length > MAX_URL_LENGTH || /[\s"'<>\\`]/.test(link)) return undefined;
  if (link.startsWith("/") && !link.startsWith("//")) return link;
  let parsed: URL;
  try {
    parsed = new URL(link);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  if (parsed.username || parsed.password) return undefined;
  if (parsed.origin === SITE) return link;
  if (allowedOrigin && parsed.origin === allowedOrigin.replace(/\/+$/, "")) return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  return undefined;
}

/** Pictures come from tarkov.dev's asset host only. */
function safeImage(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 500 || !value.startsWith(IMAGE_PREFIX) || /[\s"'<>\\`]/.test(value)) return undefined;
  return value;
}

type Sanitizer = (value: Obj, origin?: string) => KnightVisual | null;

const SANITIZERS: Record<KnightVisual["kind"], Sanitizer> = {
  ammo_chart(value, origin) {
    const rounds = objs(value.rounds, LIMITS.rounds)
      .map((round) => {
        const name = str(round.name, 120);
        const damage = num(round.damage);
        const penetration = num(round.penetration);
        if (!name || damage === undefined || penetration === undefined) return null;
        return compact({
          name,
          shortName: str(round.shortName, 60) ?? name,
          damage,
          projectiles: Math.max(1, Math.round(num(round.projectiles) ?? 1)),
          penetration,
          armorDamagePercent: num(round.armorDamagePercent),
          priceRUB: numOrNull(round.priceRUB),
          source: strOrNull(round.source, 60),
          fleaBanned: bool(round.fleaBanned),
        });
      })
      .filter((round) => round !== null);
    const caliber = str(value.caliber, 80);
    if (!caliber || !rounds.length) return null;
    return compact<KnightVisualAmmoChart>({ kind: "ammo_chart", caliber, weaponName: str(value.weaponName, 120), url: safeLink(value.url, origin), rounds });
  },

  item(value, origin) {
    const name = str(value.name, 160);
    if (!name) return null;
    return compact<KnightVisualItem>({
      kind: "item",
      name,
      shortName: str(value.shortName, 60),
      url: safeLink(value.url, origin),
      image: safeImage(value.image),
      slots: num(value.slots),
      fleaPriceRUB: numOrNull(value.fleaPriceRUB),
      fleaNetRUB: numOrNull(value.fleaNetRUB),
      fleaFeeRUB: numOrNull(value.fleaFeeRUB),
      fleaForeign: foreignPrice(value.fleaForeign),
      bestTraderName: strOrNull(value.bestTraderName, 60),
      bestTraderRUB: numOrNull(value.bestTraderRUB),
      bestSellSource: strOrNull(value.bestSellSource, 60),
      bestSellRUB: numOrNull(value.bestSellRUB),
      perSlotRUB: numOrNull(value.perSlotRUB),
      change48hPercent: numOrNull(value.change48hPercent),
      fleaStatus: strOrNull(value.fleaStatus, 40),
      neededTotal: num(value.neededTotal),
      neededFir: num(value.neededFir),
      wikiQuests: strs(value.wikiQuests, LIMITS.neededQuests),
      neededQuests: strs(value.neededQuests, LIMITS.neededQuests),
      completedQuests: strs(value.completedQuests, LIMITS.neededQuests),
      progressKnown: bool(value.progressKnown),
    });
  },

  item_list(value, origin) {
    const rows = objs(value.rows, LIMITS.rows)
      .map((row) => {
        const name = str(row.name, 160);
        if (!name) return null;
        return compact({
          name,
          shortName: str(row.shortName, 60),
          url: safeLink(row.url, origin),
          image: safeImage(row.image),
          count: Math.max(1, Math.round(num(row.count) ?? 1)),
          unitSellRUB: numOrNull(row.unitSellRUB),
          lineSellRUB: numOrNull(row.lineSellRUB),
          unitBuyRUB: numOrNull(row.unitBuyRUB),
          lineBuyRUB: numOrNull(row.lineBuyRUB),
          neededTotal: num(row.neededTotal),
          neededFir: num(row.neededFir),
          wikiQuests: strs(row.wikiQuests, LIMITS.neededQuests),
        });
      })
      .filter((row) => row !== null);
    if (!rows.length) return null;
    return compact<KnightVisualItemList>({ kind: "item_list", totalSellRUB: numOrNull(value.totalSellRUB), totalBuyRUB: numOrNull(value.totalBuyRUB), rows });
  },

  build(value, origin) {
    const name = str(value.name, 160);
    const weaponName = str(value.weaponName, 160);
    if (!name || !weaponName) return null;
    const parts = objs(value.parts, LIMITS.parts)
      .map((part) => {
        const partName = str(part.name, 160);
        const slot = str(part.slot, 60);
        if (!partName || !slot) return null;
        return compact({ slot, name: partName, priceRUB: numOrNull(part.priceRUB), source: strOrNull(part.source, 60), image: safeImage(part.image) });
      })
      .filter((part) => part !== null);
    const ammo = isObj(value.ammo) && str(value.ammo.name, 120)
      ? compact({ name: str(value.ammo.name, 120)!, damage: numOrNull(value.ammo.damage), penetration: numOrNull(value.ammo.penetration), priceRUB: numOrNull(value.ammo.priceRUB), source: strOrNull(value.ammo.source, 60) })
      : undefined;
    return compact<KnightVisualBuild>({
      kind: "build",
      name,
      weaponName,
      caliber: str(value.caliber, 80),
      weaponImage: safeImage(value.weaponImage),
      shareUrl: safeLink(value.shareUrl, origin),
      weaponUrl: safeLink(value.weaponUrl, origin),
      costRUB: numOrNull(value.costRUB),
      budgetLeftRUB: numOrNull(value.budgetLeftRUB),
      ergonomics: numOrNull(value.ergonomics),
      recoilVertical: numOrNull(value.recoilVertical),
      recoilHorizontal: numOrNull(value.recoilHorizontal),
      weightKg: numOrNull(value.weightKg),
      ammo,
      parts,
      problems: strs(value.problems, LIMITS.problems, 240),
      requiredTasks: strs(value.requiredTasks, LIMITS.tasks),
    });
  },

  weapon(value, origin) {
    const name = str(value.name, 160);
    if (!name) return null;
    return compact<KnightVisualWeapon>({
      kind: "weapon",
      name,
      shortName: str(value.shortName, 60),
      caliber: str(value.caliber, 80),
      fireRate: numOrNull(value.fireRate),
      image: safeImage(value.image),
      url: safeLink(value.url, origin),
      ammoPageUrl: safeLink(value.ammoPageUrl, origin),
      ergonomics: numOrNull(value.ergonomics),
      recoilVertical: numOrNull(value.recoilVertical),
      recoilHorizontal: numOrNull(value.recoilHorizontal),
      weightKg: numOrNull(value.weightKg),
      priceRUB: numOrNull(value.priceRUB),
    });
  },

  map(value, origin) {
    const mapKey = str(value.mapKey, 60);
    const mapName = str(value.mapName, 80);
    if (!mapKey || !mapName || !/^[a-z0-9-]+$/i.test(mapKey)) return null;
    const pins = objs(value.pins, LIMITS.pins)
      .map((pin) => {
        const kind = pin.kind;
        const label = str(pin.label, 80);
        const x = num(pin.x);
        const z = num(pin.z);
        if ((kind !== "extract" && kind !== "boss" && kind !== "transit" && kind !== "waypoint") || !label || x === undefined || z === undefined) return null;
        return compact<KnightVisualMapPin>({ kind, label, x, z, detail: str(pin.detail, 120) });
      })
      .filter((pin) => pin !== null);
    const route = objs(value.route, LIMITS.route)
      .map((point) => (num(point.x) !== undefined && num(point.z) !== undefined ? { x: num(point.x)!, z: num(point.z)! } : null))
      .filter((point) => point !== null);
    const bosses = objs(value.bosses, LIMITS.bosses)
      .map((boss) => (str(boss.name, 80) && num(boss.spawnChance) !== undefined ? { name: str(boss.name, 80)!, spawnChance: num(boss.spawnChance)! } : null))
      .filter((boss) => boss !== null);
    const quests = objs(value.quests, LIMITS.quests)
      .map((quest) => (str(quest.id, 80) && str(quest.name, 120) ? compact({ id: str(quest.id, 80)!, name: str(quest.name, 120)!, trader: str(quest.trader, 40) }) : null))
      .filter((quest) => quest !== null);
    const planKind = value.planKind === "sketch" || value.planKind === "raid" ? value.planKind : undefined;
    return compact<KnightVisualMap>({
      kind: "map",
      mapKey,
      mapName,
      title: str(value.title, 120),
      planKind,
      url: safeLink(value.url, origin),
      shareUrl: safeLink(value.shareUrl, origin),
      route: route.length ? route : undefined,
      pins,
      bosses: bosses.length ? bosses : undefined,
      quests: quests.length ? quests : undefined,
      extractCount: num(value.extractCount),
      routeDistance: numOrNull(value.routeDistance),
    });
  },

  quest(value, origin) {
    const name = str(value.name, 160);
    if (!name) return null;
    const objectives = objs(value.objectives, LIMITS.objectives)
      .map((objective) => (str(objective.description, 240) ? compact({ description: str(objective.description, 240)!, done: bool(objective.done), optional: bool(objective.optional) }) : null))
      .filter((objective) => objective !== null);
    const neededItems = objs(value.neededItems, LIMITS.neededItems)
      .map((item) => (str(item.name, 160) && num(item.count) !== undefined ? compact({ name: str(item.name, 160)!, count: num(item.count)!, fir: bool(item.fir) }) : null))
      .filter((item) => item !== null);
    return compact<KnightVisualQuest>({
      kind: "quest",
      name,
      trader: str(value.trader, 40),
      url: safeLink(value.url, origin),
      minLevel: numOrNull(value.minLevel),
      maps: strs(value.maps, LIMITS.maps, 60),
      kappa: bool(value.kappa),
      lightkeeper: bool(value.lightkeeper),
      faction: strOrNull(value.faction, 20),
      state: str(value.state, 20),
      objectives,
      neededItems: neededItems.length ? neededItems : undefined,
    });
  },

  quest_progress(value, origin) {
    const completedCount = num(value.completedCount);
    if (completedCount === undefined) return null;
    const availableQuests = objs(value.availableQuests, LIMITS.availableQuests)
      .map((quest) => (str(quest.name, 120) ? compact({ name: str(quest.name, 120)!, trader: str(quest.trader, 40), maps: strs(quest.maps, LIMITS.maps, 60) }) : null))
      .filter((quest) => quest !== null);
    return compact<KnightVisualQuestProgress>({
      kind: "quest_progress",
      level: numOrNull(value.level),
      faction: strOrNull(value.faction, 20),
      completedCount,
      totalCount: numOrNull(value.totalCount),
      availableCount: numOrNull(value.availableCount),
      objectivesDoneCount: num(value.objectivesDoneCount),
      kappaDone: num(value.kappaDone),
      kappaTotal: num(value.kappaTotal),
      availableQuests,
      url: safeLink(value.url, origin),
    });
  },
};

const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * Cards fit to send or store: known kinds only, every field checked, pictures from
 * assets.tarkov.dev only, links to the site (or `allowedOrigin`) only, lists capped; at most
 * MAX_VISUALS_PER_MESSAGE cards, dropping from the end until they fit in MAX_VISUALS_BYTES.
 */
export function sanitizeVisuals(raw: unknown, allowedOrigin?: string): KnightVisual[] {
  if (!Array.isArray(raw)) return [];
  const out: KnightVisual[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_VISUALS_PER_MESSAGE) break;
    if (!isObj(entry) || typeof entry.kind !== "string" || !Object.hasOwn(SANITIZERS, entry.kind)) continue;
    try {
      const visual = SANITIZERS[entry.kind as KnightVisual["kind"]](entry, allowedOrigin);
      if (visual) out.push(visual);
    } catch {
      // A malformed card is left out.
    }
  }
  while (out.length && utf8Bytes(out) > MAX_VISUALS_BYTES) out.pop();
  return out;
}

// ---------- extracting ----------

export interface VisualSession {
  gameMode: GameMode;
  /** The site origin links point at (dev origins are rewritten to it). */
  site: string;
  assets?: KnightAssetLookup;
}

const FLEA_MARKET = "Flea Market";

/** Builds the card a tool's raw result shows, or null. Best effort: never throws. */
export async function extractVisual(toolName: string, args: Record<string, unknown>, rawData: unknown, session: VisualSession): Promise<KnightVisual | null> {
  try {
    if (!isObj(rawData) || !Object.keys(rawData).length) return null;
    if (rawData.status === "pending_confirmation" || "error" in rawData || "actionId" in rawData) return null;
    // Several matches and none picked: nothing to show yet.
    if ((Array.isArray(rawData.candidates) || Array.isArray(rawData.fuzzyMatches)) && !text(rawData.name) && !Array.isArray(rawData.rows)) return null;
    const visual = await extract(toolName, args ?? {}, rawData, session);
    return visual ? (sanitizeVisuals([visual], session.site)[0] ?? null) : null;
  } catch {
    return null;
  }
}

async function extract(toolName: string, args: Obj, data: Obj, session: VisualSession): Promise<KnightVisual | null> {
  switch (toolName) {
    case "get_item":
      return itemVisual(data, session);
    case "price_items":
      return itemListVisual(data, session);
    case "build_gun":
      return buildVisual(args, data, session);
    case "weapon_and_ammo":
      if (args.action === "ammo") return ammoVisual(data, session);
      if (args.action === "weapon") return weaponVisual(data, session);
      return null;
    case "map_details":
      return mapVisual(data, session);
    case "raid_plan":
      if (args.action === "create") return planCreateVisual(data, session);
      if (args.action === "read") return planReadVisual(data, session);
      return null;
    case "quests":
      if (args.action === "get") return questVisual(data, session);
      if (args.action === "progress") return progressVisual(data, session);
      return null;
  }
  return null;
}

const link = (value: unknown, session: VisualSession) => (typeof value === "string" ? rewriteDevOrigins(value, session.site) : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

async function lookup(fn: (() => Promise<string | undefined>) | undefined): Promise<string | undefined> {
  if (!fn) return undefined;
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

/** Needed counts: the player's own (neededByYou) when signed in, else everyone's. */
function neededCounts(data: Obj): { neededTotal?: number; neededFir?: number } {
  const mine = isObj(data.neededByYou) ? data.neededByYou : null;
  const all = isObj(data.needed) ? data.needed : null;
  const source = mine ?? all;
  if (!source) return {};
  return { neededTotal: num(source.total), neededFir: num(source.foundInRaid) };
}

/** A flea price in another currency, as get_item's fleaSale or a stored visual gives it. */
function foreignPrice(value: unknown): KnightVisualItem["fleaForeign"] {
  if (!isObj(value)) return undefined;
  const amount = num(value.amount ?? value.lowestListing);
  const currency = value.currency === "EUR" || value.currency === "USD" ? value.currency : undefined;
  return amount !== undefined && currency ? { amount, currency } : undefined;
}

async function itemVisual(data: Obj, session: VisualSession): Promise<KnightVisual | null> {
  const name = text(data.name);
  if (!name) return null;
  const sellTo = objs(data.sellTo, 20);
  const flea = sellTo.find((offer) => offer.vendor === FLEA_MARKET);
  const trader = sellTo.find((offer) => typeof offer.vendor === "string" && offer.vendor !== FLEA_MARKET);
  const bestSell = isObj(data.bestSell) ? data.bestSell : null;
  const fleaPrice = num(flea?.priceRUB) ?? null;
  const fee = num(data.fleaListingFeeRUB) ?? null;
  const mine = isObj(data.neededByYou) ? data.neededByYou : null;
  const id = text(data.id);
  const wikiQuests = objs(isObj(data.wikiQuests) ? data.wikiQuests.quests : undefined, LIMITS.neededQuests).flatMap((quest) => text(quest.name) ?? []);
  return {
    kind: "item",
    name,
    shortName: text(data.shortName),
    url: link(data.url, session),
    image: await lookup(session.assets && (() => session.assets!.itemImage({ id, name }, session.gameMode))),
    slots: num(data.slots),
    fleaPriceRUB: fleaPrice,
    fleaFeeRUB: fee,
    fleaNetRUB: fleaPrice !== null && fee !== null ? fleaPrice - fee : null,
    ...(foreignPrice(data.fleaSale) ? { fleaForeign: foreignPrice(data.fleaSale) } : {}),
    bestTraderName: text(trader?.vendor) ?? null,
    bestTraderRUB: num(trader?.priceRUB) ?? null,
    bestSellSource: text(bestSell?.vendor) ?? null,
    bestSellRUB: num(bestSell?.priceRUB) ?? null,
    perSlotRUB: numOrNull(bestSell?.perSlotRUB) ?? null,
    change48hPercent: numOrNull(data.change48hPercent) ?? null,
    fleaStatus: isObj(data.flea) ? (text(data.flea.status) ?? null) : null,
    ...neededCounts(data),
    ...(wikiQuests.length ? { wikiQuests } : {}),
    ...(mine
      ? {
          neededQuests: objs(mine.quests, LIMITS.neededQuests).map((quest) => text(quest.name)).filter((entry): entry is string => !!entry),
          completedQuests: strs(mine.completedQuests, LIMITS.neededQuests),
          progressKnown: bool(mine.progressKnown),
        }
      : {}),
  };
}

async function itemListVisual(data: Obj, session: VisualSession): Promise<KnightVisual | null> {
  const rows = objs(data.rows, LIMITS.rows).filter((row) => text(row.name));
  if (!rows.length) return null;
  const visual: KnightVisualItemList = {
    kind: "item_list",
    totalSellRUB: numOrNull(data.totalRUB) ?? null,
    totalBuyRUB: numOrNull(data.buyTotalRUB) ?? null,
    rows: await Promise.all(
      rows.map(async (row) => {
        const name = text(row.name)!;
        const sell = isObj(row.bestSell) ? row.bestSell : null;
        const buy = isObj(row.cheapestBuy) ? row.cheapestBuy : null;
        return {
          name,
          url: link(row.url, session),
          image: await lookup(session.assets && (() => session.assets!.itemImage({ name }, session.gameMode))),
          count: num(row.count) ?? 1,
          unitSellRUB: num(sell?.priceRUB) ?? null,
          lineSellRUB: numOrNull(row.totalRUB) ?? null,
          unitBuyRUB: num(buy?.priceRUB) ?? null,
          lineBuyRUB: numOrNull(row.buyTotalRUB) ?? null,
          ...neededCounts(row),
          ...(Array.isArray(row.wikiQuests) ? { wikiQuests: strs(row.wikiQuests, LIMITS.neededQuests) } : {}),
        };
      })
    ),
  };
  return visual;
}

/** "8×25" (pellets × damage each) or a plain number. */
export function parseDamage(value: unknown, totalDamage?: unknown): { damage: number; projectiles: number } | null {
  if (typeof value === "number" && Number.isFinite(value)) return { damage: value, projectiles: 1 };
  if (typeof value === "string") {
    const match = /^\s*(\d+)\s*[×x*]\s*(\d+(?:\.\d+)?)\s*$/i.exec(value);
    if (match) return { projectiles: Number(match[1]), damage: Number(match[2]) };
    const plain = Number(value);
    if (value.trim() && Number.isFinite(plain)) return { damage: plain, projectiles: 1 };
  }
  const total = num(totalDamage);
  return total !== undefined ? { damage: total, projectiles: 1 } : null;
}

/** Where a row's price comes from: the trader, the flea market or a barter. */
function priceSourceOf(row: Obj): string | null {
  if (text(row.source)) return row.source === "flea" ? FLEA_MARKET : row.source === "trader" ? (text(row.trader) ?? "Trader") : String(row.source);
  const price = num(row.priceRUB);
  if (price === undefined) return null;
  if (num(row.traderPriceRUB) === price) return text(row.trader) ?? "Trader";
  if (num(row.fleaPriceRUB) === price) return FLEA_MARKET;
  if (isObj(row.barter) && num(row.barter.priceRUB) === price) return `${text(row.barter.trader) ?? "Trader"} barter`;
  return null;
}

function ammoVisual(data: Obj, session: VisualSession): KnightVisual | null {
  const rows = objs(data.ammo, LIMITS.rounds);
  const rounds = rows
    .map((row) => {
      const name = text(row.name);
      const damage = parseDamage(row.damage, row.totalDamage);
      const penetration = num(row.penetration);
      if (!name || !damage || penetration === undefined) return null;
      return {
        name,
        shortName: text(row.shortName) ?? name,
        damage: damage.damage,
        projectiles: damage.projectiles,
        penetration,
        armorDamagePercent: num(row.armorDamagePercent),
        priceRUB: numOrNull(row.priceRUB) ?? null,
        source: priceSourceOf(row),
      };
    })
    .filter((round) => round !== null);
  const caliber = text(data.caliber) ?? text(rows[0]?.caliber);
  if (!caliber || !rounds.length) return null;
  return { kind: "ammo_chart", caliber, weaponName: text(data.weapon), url: link(data.ammoPageUrl, session), rounds };
}

async function weaponVisual(data: Obj, session: VisualSession): Promise<KnightVisual | null> {
  const name = text(data.name);
  if (!name) return null;
  const id = text(data.id);
  const base = isObj(data.baseStats) ? data.baseStats : {};
  const preset = isObj(data.defaultPreset) && isObj(data.defaultPreset.stats) ? data.defaultPreset.stats : null;
  const stats = preset ?? base;
  const image =
    (id ? await lookup(session.assets && (() => session.assets!.partImage(id, session.gameMode))) : undefined) ??
    (await lookup(session.assets && (() => session.assets!.itemImage({ id, name }, session.gameMode))));
  return {
    kind: "weapon",
    name,
    shortName: text(data.shortName),
    caliber: text(data.caliber),
    fireRate: numOrNull(data.fireRate) ?? null,
    image,
    url: link(data.url, session),
    ammoPageUrl: link(data.ammoPageUrl, session),
    ergonomics: numOrNull(stats.ergonomics) ?? null,
    recoilVertical: numOrNull(stats.recoilVertical) ?? null,
    recoilHorizontal: numOrNull(stats.recoilHorizontal) ?? null,
    weightKg: numOrNull(stats.weightKg) ?? null,
    priceRUB: numOrNull(base.priceRUB) ?? null,
  };
}

async function buildVisual(args: Obj, data: Obj, session: VisualSession): Promise<KnightVisual | null> {
  const weapon = isObj(data.weapon) ? data.weapon : null;
  const weaponName = text(weapon?.name);
  if (!weapon || !weaponName) return null;
  const stats = isObj(data.stats) ? data.stats : {};
  const cost = num(stats.costRUB);
  const budget = typeof args.budgetRUB === "number" && Number.isInteger(args.budgetRUB) && args.budgetRUB > 0 ? args.budgetRUB : undefined;
  const budgetLeft = num(data.budgetLeftRUB) ?? (budget !== undefined && cost !== undefined ? Math.max(0, budget - cost) : undefined);
  const ammo = isObj(data.ammo) && text(data.ammo.name) ? data.ammo : null;
  const ammoDamage = ammo ? parseDamage(ammo.damage, ammo.totalDamage) : null;
  const weaponId = text(weapon.id);
  const parts = objs(data.parts, LIMITS.parts).filter((part) => text(part.name) && text(part.slot));
  return {
    kind: "build",
    name: text(data.name) ?? weaponName,
    weaponName,
    caliber: text(weapon.caliber),
    weaponImage: weaponId ? await lookup(session.assets && (() => session.assets!.partImage(weaponId, session.gameMode))) : undefined,
    shareUrl: link(data.shareLink, session),
    weaponUrl: link(weapon.url, session),
    costRUB: cost ?? null,
    budgetLeftRUB: budgetLeft ?? (budget !== undefined ? null : undefined),
    ergonomics: numOrNull(stats.ergonomics) ?? null,
    recoilVertical: numOrNull(stats.recoilVertical) ?? null,
    recoilHorizontal: numOrNull(stats.recoilHorizontal) ?? null,
    weightKg: numOrNull(stats.weightKg) ?? null,
    ammo: ammo
      ? { name: text(ammo.name)!, damage: ammoDamage ? ammoDamage.damage * ammoDamage.projectiles : null, penetration: numOrNull(ammo.penetration) ?? null, priceRUB: numOrNull(ammo.priceRUB) ?? null, source: priceSourceOf(ammo) }
      : undefined,
    parts: await Promise.all(
      parts.map(async (part) => {
        const itemId = text(part.itemId);
        return {
          slot: text(part.slot)!,
          name: text(part.name)!,
          priceRUB: numOrNull(part.priceRUB) ?? null,
          source: part.comesWithWeapon === true ? "With weapon" : priceSourceOf(part),
          image: itemId ? await lookup(session.assets && (() => session.assets!.partImage(itemId, session.gameMode))) : undefined,
        };
      })
    ),
    problems: strs(data.problems, LIMITS.problems, 240),
    requiredTasks: objs(data.requiredTasks, LIMITS.tasks).map((task) => text(task.name)).filter((name): name is string => !!name),
  };
}

const percent = (chance: number) => `${Math.round(chance * 100)}%`;

function mapVisual(data: Obj, session: VisualSession): KnightVisual | null {
  const mapKey = text(data.key);
  const mapName = text(data.name);
  if (!mapKey || !mapName) return null;
  const pins: KnightVisualMapPin[] = [];
  const pin = (kind: KnightVisualMapPin["kind"], entry: Obj, label: string | undefined, detail?: string) => {
    const x = num(entry.x);
    const z = num(entry.z);
    if (label && x !== undefined && z !== undefined && pins.length < LIMITS.pins) pins.push({ kind, label, x, z, ...(detail ? { detail } : {}) });
  };
  for (const boss of objs(data.bosses, LIMITS.bosses)) {
    for (const location of objs(boss.locations, 10)) {
      const chance = num(location.chance);
      pin("boss", location, text(boss.name), [text(location.name), chance !== undefined ? percent(chance) : undefined].filter(Boolean).join(" "));
    }
  }
  const extracts = objs(data.extracts, 60);
  for (const extract of extracts) pin("extract", extract, text(extract.name), text(extract.faction));
  for (const transit of objs(data.transits, 20)) pin("transit", transit, text(transit.name));
  // Nothing to show (a boss that doesn't spawn here, say): no card rather than an empty map.
  if (!pins.length) return null;
  const bosses = objs(data.bosses, LIMITS.bosses)
    .map((boss) => (text(boss.name) && num(boss.spawnChance) !== undefined ? { name: text(boss.name)!, spawnChance: num(boss.spawnChance)! } : null))
    .filter((boss) => boss !== null);
  return {
    kind: "map",
    mapKey,
    mapName,
    url: link(data.url, session),
    pins,
    ...(bosses.length ? { bosses } : {}),
    ...(Array.isArray(data.extracts) ? { extractCount: data.extracts.length } : {}),
  };
}

function planQuests(value: unknown) {
  return objs(value, LIMITS.quests)
    .map((quest) => (text(quest.id) && text(quest.name) ? { id: text(quest.id)!, name: text(quest.name)!, ...(text(quest.trader) ? { trader: text(quest.trader)! } : {}) } : null))
    .filter((quest) => quest !== null);
}

/** The #p= payload of a plan share link. */
function planPayload(shareLink: string): string | null {
  const hash = shareLink.indexOf("#");
  if (hash < 0) return null;
  return new URLSearchParams(shareLink.slice(hash + 1)).get("p");
}

/** A map's key from its name or key as create_raid_plan reports it ("Customs"). */
function mapKeyOf(value: unknown): string | undefined {
  const name = text(value)?.toLowerCase();
  return name ? mapConfigs.find((config) => config.key === name || config.name.toLowerCase() === name)?.key : undefined;
}

async function planCreateVisual(data: Obj, session: VisualSession): Promise<KnightVisual | null> {
  const shareLink = text(data.shareLink);
  const payload = shareLink ? planPayload(shareLink) : null;
  const planUrl = link(data.planUrl ?? data.url, session);
  if (!payload) {
    // A saved plan without its share link still gets a card: its map and its page.
    const mapKey = mapKeyOf(data.map);
    if (!planUrl || !mapKey) return null;
    return {
      kind: "map",
      mapKey,
      mapName: text(data.map) ?? mapKey,
      ...(text(data.name) ? { title: text(data.name) } : {}),
      planKind: data.kind === "raid" ? "raid" : "sketch",
      url: planUrl,
      route: [],
      pins: [],
      quests: planQuests(data.quests),
      routeDistance: num(data.routeDistanceMeters) ?? null,
    };
  }
  const plan = await decodePlanSharePayload(payload);
  if (!plan.mapKey) return null;
  const pins: KnightVisualMapPin[] = plan.notes
    .slice(0, LIMITS.pins)
    .map((note) => ({ kind: "waypoint" as const, label: text(note.title) ?? "Note", x: note.position.x, z: note.position.z, ...(text(note.body) ? { detail: text(note.body)!.slice(0, 120) } : {}) }));
  // An auto route ends at its extract (and the reverse run's, with bothSides): pin them.
  const auto = isObj(data.auto) ? data.auto : null;
  const alternate = auto && isObj(auto.alternateRoute) ? auto.alternateRoute : null;
  for (const extract of [auto?.extract, alternate?.extract]) {
    if (!isObj(extract) || num(extract.x) === undefined || num(extract.z) === undefined || !text(extract.name)) continue;
    const at = { x: num(extract.x)!, z: num(extract.z)! };
    if (pins.some((pin) => pin.kind === "extract" && Math.abs(pin.x - at.x) < 1 && Math.abs(pin.z - at.z) < 1)) continue;
    const detail = [text(extract.availability), text(extract.side)].filter(Boolean).join(", ");
    pins.unshift({ kind: "extract", label: text(extract.name)!, ...at, ...(detail ? { detail } : {}) });
  }
  pins.splice(LIMITS.pins);
  const shareUrl = link(shareLink, session);
  return {
    kind: "map",
    mapKey: plan.mapKey,
    mapName: text(data.map) ?? plan.mapKey,
    title: text(data.name) ?? plan.name,
    planKind: data.kind === "raid" ? "raid" : "sketch",
    url: planUrl,
    shareUrl: shareUrl && shareUrl.length <= MAX_URL_LENGTH ? shareUrl : undefined,
    route: plan.route.slice(0, LIMITS.route).map((point) => ({ x: point.position.x, z: point.position.z })),
    pins,
    quests: planQuests(data.quests),
    routeDistance: num(data.routeDistanceMeters) ?? null,
  };
}

function planReadVisual(data: Obj, session: VisualSession): KnightVisual | null {
  const map = isObj(data.map) ? data.map : null;
  const mapKey = text(map?.key);
  if (!mapKey) return null;
  const route = objs(data.route, LIMITS.route)
    .map((point) => (num(point.x) !== undefined && num(point.z) !== undefined ? { x: num(point.x)!, z: num(point.z)! } : null))
    .filter((point) => point !== null);
  const pins: KnightVisualMapPin[] = objs(data.notes, LIMITS.pins)
    .map((note) => (num(note.x) !== undefined && num(note.z) !== undefined ? { kind: "waypoint" as const, label: text(note.title) ?? "Note", x: num(note.x)!, z: num(note.z)!, ...(text(note.body) ? { detail: text(note.body)!.slice(0, 120) } : {}) } : null))
    .filter((pin) => pin !== null);
  return {
    kind: "map",
    mapKey,
    mapName: text(map?.name) ?? mapKey,
    title: text(data.name),
    planKind: data.kind === "raid" ? "raid" : "sketch",
    url: link(data.url, session),
    route,
    pins,
    quests: planQuests(data.quests),
    routeDistance: num(data.routeDistanceMeters) ?? null,
  };
}

function questVisual(data: Obj, session: VisualSession): KnightVisual | null {
  const name = text(data.name);
  if (!name) return null;
  return {
    kind: "quest",
    name,
    trader: text(data.trader),
    url: link(data.url, session),
    minLevel: numOrNull(data.minLevel) ?? null,
    maps: strs(data.maps, LIMITS.maps, 60),
    kappa: bool(data.kappa),
    lightkeeper: bool(data.lightkeeper),
    faction: text(data.faction) ?? null,
    state: text(data.state),
    objectives: objs(data.objectives, LIMITS.objectives)
      .filter((objective) => text(objective.description))
      .map((objective) => ({ description: text(objective.description)!, ...(typeof objective.done === "boolean" ? { done: objective.done } : {}), ...(objective.optional === true ? { optional: true } : {}) })),
    neededItems: objs(data.neededItems, LIMITS.neededItems)
      .filter((item) => text(item.name) && num(item.count) !== undefined)
      .map((item) => ({ name: text(item.name)!, count: num(item.count)!, fir: item.foundInRaid === true })),
  };
}

function progressVisual(data: Obj, session: VisualSession): KnightVisual | null {
  const completedCount = num(data.completedCount);
  if (completedCount === undefined) return null;
  const counts = isObj(data.counts) ? data.counts : null;
  const totals = counts ? [counts.available, counts.locked, counts.completed, counts.failed].map(num) : [];
  const kappa = isObj(data.kappa) ? data.kappa : null;
  return {
    kind: "quest_progress",
    level: numOrNull(data.level) ?? null,
    faction: text(data.faction) ?? null,
    completedCount,
    totalCount: totals.length && totals.every((entry) => entry !== undefined) ? totals.reduce((sum, entry) => sum! + entry!, 0)! : null,
    availableCount: num(counts?.available) ?? null,
    objectivesDoneCount: num(data.objectivesDoneCount),
    kappaDone: num(kappa?.completed),
    kappaTotal: num(kappa?.total),
    availableQuests: objs(data.availableQuests, LIMITS.availableQuests)
      .filter((quest) => text(quest.name))
      .map((quest) => ({ name: text(quest.name)!, ...(text(quest.trader) ? { trader: text(quest.trader)! } : {}), ...(strs(quest.maps, LIMITS.maps, 60) ? { maps: strs(quest.maps, LIMITS.maps, 60)! } : {}) })),
    url: `${session.site.replace(/\/+$/, "")}/quests`,
  };
}
