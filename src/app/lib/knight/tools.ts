// Knight's tools: 13 slim tools the model sees, mapped onto the site's MCP tools. Game mode comes
// from the player's toggle, never from the model. Every MCP call goes through the confirmation
// gate (confirm.ts): destructive ones become cards and do not run.
import { MAX_RAID_QUESTS } from "../maps/plan-kind.ts";
import { stripPlaceAnnotation } from "../maps/place-label.ts";
import type { ConfirmationCard } from "../mcp/action-policy.ts";
import type { KnightVisual } from "./api-types.ts";
import { gatedCall, MemoryPendingActionStore, type McpCaller, type PendingActionStore, type PendingResult } from "./confirm.ts";
import { LinkBook, longLinkKind, rewriteDevOrigins, URL_PATTERN } from "./links.ts";
import type { GameMode } from "./prompt.ts";
import { addVisual } from "./visual-merge.ts";
import { extractVisual, sanitizeVisuals, type KnightAssetLookup } from "./visuals.ts";

// ---------- tool schemas (what the model sees) ----------

type Schema = Record<string, unknown>;
const str = (description?: string): Schema => (description ? { type: "string", description } : { type: "string" });
const strs = (description?: string): Schema => ({ type: "array", items: { type: "string" }, ...(description ? { description } : {}) });
const int = (description?: string): Schema => ({ type: "integer", ...(description ? { description } : {}) });
const intOrNull = (description: string): Schema => ({ type: ["integer", "null"], description });
const bool = (description?: string): Schema => ({ type: "boolean", ...(description ? { description } : {}) });
const oneOf = (values: readonly string[], description?: string): Schema => ({ type: "string", enum: values, ...(description ? { description } : {}) });
const fn = (name: string, description: string, properties: Record<string, Schema>, required: string[] = []) => ({
  type: "function" as const,
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const EDIT_OPS = ["add_waypoint", "move_waypoint", "delete_waypoint", "add_note", "move_note", "set_note_text", "delete_note", "delete_drawing", "show_layer", "hide_layer", "rename", "add_quest", "remove_quest"] as const;
const RECORD_TYPES = ["build", "item_group", "raid_plan"] as const;
const OPTICS = ["none", "red_dot", "holo", "lpvo", "scope"] as const;
const SIDES = ["north", "south", "east", "west"] as const;

export const KNIGHT_TOOLS = [
  fn("get_item", "One item: flea/trader prices, best sell, flea fee, per slot, 48h change, quest and hideout needs (FIR counts), neededByYou, wikiNotes (other uses).", {
    item: str("As the player wrote it."),
    include: { type: "array", items: oneOf(["barters", "crafts"]) },
  }, ["item"]),
  fn("price_items", "Several items with counts: per row and overall totalRUB (sell) and buyTotalRUB (cost), neededByYou, wikiNotes. Quote totals; never add or multiply.", {
    items: { type: "array", items: { type: "object", properties: { item: str(), count: int() }, required: ["item", "count"], additionalProperties: false } },
  }, ["items"]),
  fn("build_gun", "Builds, prices and loads buyable ammo on a gun (or changes a saved build); returns stats, parts, problems, withinBudget, link. saveName saves it new; overwriteBuildId replaces a saved build (needs the player's confirmation).", {
    weapon: str("Omit to edit the last build."),
    goal: oneOf(["balanced", "recoil", "ergonomics", "cost"]),
    budgetRUB: intOrNull("Total cap, e.g. 300000; null if none."),
    traderLevel: intOrNull("All traders' LL 1-4; null: any."),
    flea: bool("false: traders only."),
    usePlayerLevel: bool("true only when asked for 'my level/traders'."),
    suppressed: bool(),
    optic: oneOf(OPTICS),
    ammo: str("Only if the player named one."),
    base: str("Saved build or link; changes without it edit the last build."),
    changes: { type: "array", items: { type: "object", properties: { action: oneOf(["install", "remove", "set_ammo"]), slot: str("Slot or suppressor, red dot, holo, scope (no item needed)."), item: str() }, required: ["action"], additionalProperties: false }, description: "Edit base instead of optimising." },
    saveName: str(),
    overwriteBuildId: str("Saved build name or id."),
  }),
  fn("weapon_and_ammo", "weapon: stats, caliber, slots. ammo: rounds that fit, priced, with the ammo page. slot: parts for a slot or kind (red dot, suppressor...), mounts handled. compare: two weapons' defaults.", {
    action: oneOf(["weapon", "ammo", "slot", "compare"]),
    weapon: str(),
    base: str("slot: build link or saved build."),
    other: str("compare: second weapon."),
    slot: str("red dot, scope, suppressor, muzzle, stock, grip, magazine..."),
    sortBy: oneOf(["penetration", "damage", "price", "recoil", "ergonomics"]),
    traderLevel: intOrNull("Trader LL cap; null if none."),
    flea: bool("false: traders only."),
  }, ["action", "weapon"]),
  fn("map_details", "Compass, extracts (availability, side), transits, bosses (chance, escorts), hazards, switches, stashes. boss: that boss only; bossElsewhere names its real maps. No map: list maps.", {
    map: str(),
    boss: str(),
    sections: { type: "array", items: oneOf(["extracts", "transits", "bosses", "areas", "hazards", "switches", "locks", "spawns", "lootContainers"]) },
    loot: strs("Container types: safe, jacket..."),
  }),
  fn("lookup_term", "Jargon, nicknames, callouts and bosses (FIR, Big Red, Goons) mapped to items, maps and places.", { terms: strs() }, ["terms"]),
  fn("wiki_page", "Community EFT Wiki snapshot: quest guides, boss behaviour, mechanics. Unknown titles return candidates.", { page: str(), sections: strs("Headings to read.") }, ["page"]),
  fn("quests", "list: find quests (query, trader, map, state, kappa). get: one quest's objectives, items, rewards, state. progress: level, faction, completed, available, itemsNeeded.", {
    action: oneOf(["list", "get", "progress"]),
    quest: str(),
    query: str(),
    trader: str(),
    map: str(),
    state: oneOf(["available", "locked", "completed", "failed"]),
    kappa: bool(),
    itemsNeeded: bool(),
  }, ["action"]),
  fn("update_quests", "Change the player's quest progress. complete and tick run (tick finds the objective itself: no lookup first); uncomplete, untick, lowering level, faction change and reset need their confirmation.", {
    action: oneOf(["complete", "uncomplete", "tick", "untick", "set_level", "set_faction", "reset"]),
    quests: strs(),
    objective: str("tick/untick: number (1 = first) or words from it."),
    level: int(),
    faction: oneOf(["USEC", "BEAR"]),
  }, ["action"]),
  fn("raid_plan", "create: quests/openQuests make a briefing. autoRoute or run options add routing. plan: name, id or link.", {
    action: oneOf(["create", "read", "edit", "duplicate", "manage"]),
    map: str(),
    name: str(),
    quests: strs(),
    openQuests: bool("Open map quests (max 12)."),
    autoRoute: bool("false disables all routing."),
    route: strs("Place names in order."),
    loot: strs("stash, highValue, quick, safe..."),
    startSide: oneOf(SIDES),
    startPlace: str(),
    endPlace: str(),
    avoid: strs(),
    maxDistanceMeters: int(),
    bothSides: bool(),
    layers: strs(),
    notes: { type: "array", items: { type: "object", properties: { place: str(), x: { type: "number" }, z: { type: "number" }, text: str() }, required: ["text"], additionalProperties: false } },
    save: bool(),
    plan: str(),
    ops: { type: "array", items: { type: "object", properties: { op: oneOf(EDIT_OPS), quest: str(), place: str(), near: str("Target the waypoint/note nearest this place."), title: str(), body: str(), layer: str(), name: str() }, required: ["op"], additionalProperties: false } },
    manage: oneOf(["rename", "delete", "leave", "set_role", "remove_member", "transfer", "set_allow_copy"]),
    member: str(),
    role: oneOf(["editor", "viewer"]),
    allowCopy: bool(),
  }, ["action"]),
  fn("library", "The player's saved builds, item groups and raid plans. list; save_group (new, or add/remove items); save_build (build link or weapon); price (an item group's value; no name: all, most valuable first); delete; allow_copy. Records by name.", {
    action: oneOf(["list", "save_group", "save_build", "price", "delete", "allow_copy"]),
    type: oneOf(RECORD_TYPES),
    name: str(),
    items: strs(),
    add: strs(),
    remove: strs(),
    build: str("Build link or {{build_link_N}}."),
    allowCopy: bool(),
  }, ["action"]),
  fn("links", "share: /s/ view/copy link (or plan invite) for a saved record. import: the /data import link for items (with name) and build links; any 'import link' is this. list, open, copy (save from a link), revoke.", {
    action: oneOf(["share", "list", "open", "copy", "revoke", "import"]),
    type: oneOf(RECORD_TYPES),
    name: str("Saved record's name."),
    access: oneOf(["view", "copy", "invite"]),
    role: oneOf(["editor", "viewer"]),
    link: str(),
    items: strs("import: the group's items."),
    builds: strs("import: build links."),
  }, ["action"]),
  fn("data_status", "How fresh prices and game data are.", {}),
];

const KNIGHT_TOOL_NAMES = KNIGHT_TOOLS.map((tool) => tool.function.name);

// ---------- session ----------

export interface KnightSession {
  gameMode: GameMode;
  mcp: McpCaller;
  store: PendingActionStore;
  owner?: string;
  links: LinkBook;
  pending: ConfirmationCard[];
  flags: { buildReturned: boolean; wikiRan: boolean };
  /** Cards for the page, from tool results; never sent to the model. */
  visuals: KnightVisual[];
  /** Item and part pictures for those cards; without it they go without. */
  assets?: KnightAssetLookup;
  /** The player's level and faction from their quest progress: build_gun's flea and trader defaults. */
  playerLevel?: number | null;
  playerFaction?: string | null;
  /** The level the mode's flea market opens at, from its data; null falls back to FLEA_LEVEL. */
  fleaUnlockLevel?: number | null;
  /** The last build build_gun returned (the real link), so "make it suppressed" edits it. */
  lastBuildLink?: string;
  /** That build's weapon, when known: changes for another weapon start fresh instead. */
  lastBuildWeapon?: string;
  /** That build's price sources and budget: follow-up edits that leave them out keep them. */
  lastBuildConstraints?: BuildConstraints;
  /** A build this turn priced flea parts (at their 24h average), so the reply carries the cost note. */
  usedFleaBuild?: boolean;
}

/** A build's flea, trader cap (null: any), budget (null: none) and goal, as the next edit inherits them. */
export interface BuildConstraints {
  flea?: boolean;
  traderLevel?: number | null;
  budgetRUB?: number | null;
  /** optimize_build's goal for it (balanced, recoil, ergonomics, cost): a follow-up repeating it still edits. */
  goal?: string;
}

export interface SessionOptions {
  gameMode: GameMode;
  mcp: McpCaller;
  store?: PendingActionStore;
  owner?: string;
  site?: string;
  assets?: KnightAssetLookup;
  playerLevel?: number | null;
  playerFaction?: string | null;
  fleaUnlockLevel?: number | null;
  lastBuildLink?: string;
  usedFleaBuild?: boolean;
}

export function createSession(options: SessionOptions): KnightSession {
  return {
    gameMode: options.gameMode,
    mcp: options.mcp,
    store: options.store ?? new MemoryPendingActionStore(),
    owner: options.owner,
    links: new LinkBook(options.site),
    pending: [],
    flags: { buildReturned: false, wikiRan: false },
    visuals: [],
    ...(options.assets ? { assets: options.assets } : {}),
    playerLevel: options.playerLevel ?? null,
    playerFaction: options.playerFaction ?? null,
    fleaUnlockLevel: options.fleaUnlockLevel ?? null,
    ...(options.lastBuildLink ? { lastBuildLink: options.lastBuildLink } : {}),
    usedFleaBuild: options.usedFleaBuild === true,
  };
}

// ---------- MCP results ----------

export interface McpOutcome {
  ok: boolean;
  data: any;
  text: string;
  errorCode?: string;
}

/** Any MCP result shape (CallToolResult, {isError, text}, a plain object or string) as one shape. */
export function normalizeMcpResult(raw: unknown): McpOutcome {
  if (typeof raw === "string") return { ok: true, data: parseJson(raw), text: raw };
  if (!raw || typeof raw !== "object") return { ok: true, data: raw ?? null, text: JSON.stringify(raw ?? null) };
  const value = raw as Record<string, any>;
  if (Array.isArray(value.content) || "isError" in value) {
    const text = typeof value.text === "string" ? value.text : (value.content ?? []).filter((part: any) => part?.type === "text").map((part: any) => part.text).join("\n");
    const isError = value.isError === true;
    const data = value.structuredContent ?? parseJson(text);
    return { ok: !isError, data, text, ...(isError ? { errorCode: errorCodeOf(text, value.errorCode) } : {}) };
  }
  return { ok: true, data: value, text: JSON.stringify(value) };
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorCodeOf(text: string, given?: unknown): string {
  if (typeof given === "string") return given;
  const code = /"code"\s*:\s*"([a-z_]+)"/.exec(text)?.[1];
  return code ?? (/-32602|Input validation error|Invalid arguments/.test(text) ? "invalid_input" : "tool_error");
}

type Call = ({ staged: false } & McpOutcome) | { staged: true; pending: PendingResult };

class ToolInputError extends Error {}

/**
 * The server turned the call away before running it (its concurrency cap, or every optimiser slot
 * taken: code "busy", retryable): safe to send again.
 */
export const isBusy = (raw: unknown) => /service is busy|optimi[sz]er is busy|"code"\s*:\s*"busy"/i.test(typeof raw === "string" ? raw : JSON.stringify(raw ?? "").slice(0, 600));
/** An optimiser run takes a few seconds, so the later waits are longer. */
const BUSY_WAITS = [300, 900, 2000];

/** session.mcp, sending a call again (three times at most) when the server says it is busy. */
function busyRetry(mcp: McpCaller): McpCaller {
  return async (tool, args) => {
    let result = await mcp(tool, args);
    for (const wait of BUSY_WAITS) {
      if (!isBusy(result)) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      result = await mcp(tool, args);
    }
    return result;
  };
}

/** One MCP call, through the confirmation gate. */
async function call(session: KnightSession, tool: string, args: Record<string, unknown>, gate: { targetLabel?: string; policyHints?: Record<string, unknown> } = {}): Promise<Call> {
  try {
    const outcome = await gatedCall(busyRetry(session.mcp), tool, args, { store: session.store, owner: session.owner, ...gate });
    if (outcome.kind === "staged") {
      session.pending.push(outcome.card);
      return { staged: true, pending: outcome.pending };
    }
    return { staged: false, ...normalizeMcpResult(outcome.result) };
  } catch (error) {
    return { staged: false, ok: false, data: null, text: error instanceof Error ? error.message : String(error), errorCode: "transport" };
  }
}

/** A read-only call: a staged one would be a policy bug, reported as an error. */
async function read(session: KnightSession, tool: string, args: Record<string, unknown>): Promise<McpOutcome> {
  const result = await call(session, tool, args);
  if (result.staged) return { ok: false, data: null, text: `${tool} unexpectedly needs confirmation.`, errorCode: "policy" };
  return result;
}

// ---------- shaping what the model sees ----------

const DROP_KEYS = new Set([
  "id", "itemId", "nameId", "caliberId", "weaponId", "slotPath", "sparePresetParts", "endpoint_id", "deploymentSnapshotAsOf", "freshnessTargets",
  "position", "positions", "polygon", "outline", "bounds", "coordinates", "points", "x", "y", "z", "top", "bottom", "requestId", "discordText",
  "iconLink", "imageLink", "gridImageLink", "baseImageLink", "inspectImageLink", "image512pxLink", "image8xLink", "dataAsOf", "version", "baseVersion", "rev",
]);

export interface ShapeOptions {
  maxArray?: number;
  maxString?: number;
  keep?: readonly string[];
  /** Extra keys to drop for this result only. */
  drop?: readonly string[];
}

/** Drops ids, coordinates and payload strings; long share links become placeholders; URLs are noted as trusted. */
export function shapeForModel(value: unknown, links: LinkBook, options: ShapeOptions = {}): unknown {
  const maxArray = options.maxArray ?? 25;
  const maxString = options.maxString ?? 1500;
  const keep = new Set(options.keep ?? []);
  const drop = new Set(options.drop ?? []);
  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return shapeString(node, links, maxString);
    if (Array.isArray(node)) {
      const out = node.slice(0, maxArray).map(walk);
      if (node.length > maxArray) out.push(`…and ${node.length - maxArray} more`);
      return out;
    }
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(node)) {
      if ((DROP_KEYS.has(key) && !keep.has(key)) || drop.has(key)) continue;
      if (entry === undefined) continue;
      const shaped = walk(entry);
      if (shaped !== undefined) out[key] = shaped;
    }
    return out;
  };
  return walk(value);
}

function shapeString(text: string, links: LinkBook, maxString: number): string | undefined {
  const value = rewriteDevOrigins(text, links.site);
  if (/^https?:\/\/\S+$/.test(value)) {
    const kind = longLinkKind(value) ?? (value.length > 300 ? "build" : null);
    if (kind) return links.placeholder(kind, value);
    links.trust(value);
    return value;
  }
  // Encoded payloads (base64 and the like) mean nothing to the model.
  if (value.length > 120 && /^[A-Za-z0-9+/_=-]+$/.test(value)) return undefined;
  for (const match of value.matchAll(URL_PATTERN)) links.trust(match[0]);
  return value.length > maxString ? `${value.slice(0, maxString)}…` : value;
}

/** Boss names that mean the Goons, Knight's own squad. */
const GOONS = /\b(?:goons?|knight|big ?pipe|bird ?eye)\b/i;

/** What the data can't say about the Goons. */
export const GOONS_NOTE = "Goons: give every map's chance. There is no live position and the rotation is disputed. On Icebreaker, Knight spawns alone with two Rogue guards.";

/** A 0–1 chance as a percentage: "60%", or "2.4%" under ten. */
function percentText(chance: number) {
  const value = chance * 100;
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded}%`;
}

const chanceText = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? percentText(value) : value);

/**
 * Boss chances in get_map_details as percentages, so the model never quotes "Killa 0.6": each
 * location's share of the boss's spawns, and the chance per raid that the boss is there.
 */
export function bossChancesForModel(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const value = data as Record<string, unknown>;
  const rows = (list: unknown, shape: (row: Record<string, unknown>) => Record<string, unknown>) =>
    Array.isArray(list) ? list.map((row) => (row && typeof row === "object" ? shape(row as Record<string, unknown>) : row)) : list;
  const withChance = (row: Record<string, unknown>) => ({ ...row, spawnChance: chanceText(row.spawnChance) });
  const out: Record<string, unknown> = { ...value };
  if ("bosses" in value) {
    out.bosses = rows(value.bosses, (boss) => ({
      ...withChance(boss),
      locations: rows(boss.locations, ({ chance, ...location }) => {
        if (typeof chance !== "number") return location;
        const perRaid = typeof boss.spawnChance === "number" ? { perRaid: percentText(boss.spawnChance * chance) } : {};
        return { ...location, shareOfSpawns: percentText(chance), ...perRaid };
      }),
    }));
  }
  if ("bossElsewhere" in value) out.bossElsewhere = rows(value.bossElsewhere, withChance);
  if ("mapBosses" in value) out.mapBosses = rows(value.mapBosses, withChance);
  return out;
}

export interface ToolResult {
  /** What goes back to the model, as JSON text. */
  content: string;
  status: "ok" | "error" | "arg_error" | "ambiguous" | "pending_confirmation";
  mcpTools: string[];
  pending?: PendingResult[];
  repaired?: string[];
  /** The MCP data before slimming, for the page's card. Never sent to the model. */
  raw?: unknown;
  /** The card this result shows on the page, if any. Never sent to the model. */
  visual?: KnightVisual;
}

const isAmbiguous = (text: string) => /could be any of|matches several|matches more than one|Use the full name|are buyable under these price sources/i.test(text);

async function readResult(session: KnightSession, tool: string, args: Record<string, unknown>, shape?: ShapeOptions) {
  return fromOutcome(session, await read(session, tool, args), [tool], shape);
}

/** Rewrites raw MCP tool names in error/redirect notes to the slim Knight tool names the model actually has. */
function rewriteMcpToolNames(text: string): string {
  return text
    .replace(/\buse get_weapon for a gun, or search_items and get_item for a part\b/g, 'use weapon_and_ammo (action "weapon") for a gun, or get_item for a part')
    .replace(/\buse get_ammo_options, or search_items and get_item\b/g, 'use weapon_and_ammo (action "ammo") or get_item')
    .replace(/\buse search_items and get_item\b/g, "use get_item")
    .replace(/\bupdate_quest_progress set_faction\b/g, "update_quests set_faction")
    .replace(/\bTry search_items with fewer or different words\./g, "Try get_item with a shorter name, or if it isn't an item try lookup_term, quests, map_details, or wiki_page.");
}

const SEVERAL_SLOTS_HINT = "Send the change again with the slot value of the one meant; if that isn't clear, ask which by its name and what it holds, never by the value.";

/** An error listing slots by slotPath, with each path as a slot value build_gun takes (see slotPathOf). */
const slotsToSend = (text: string) =>
  text
    .split("\n")[0]
    .replace(/slotPath \["([0-9a-f",]+)"\]/g, (_, ids: string) => `slot "${ids.split('","').join("/")}"`)
    .replace(" Give the full slotPath.", "");

function fromOutcome(session: KnightSession, outcome: McpOutcome | Call, mcpTools: string[], shape: ShapeOptions = {}, extra: Record<string, unknown> = {}): ToolResult {
  if ("staged" in outcome && outcome.staged) return stagedResult([outcome], mcpTools);
  if (outcome.ok) {
    const notes = shapeForModel(extra, session.links) as object;
    const body = outcome.data && typeof outcome.data === "object" && !Array.isArray(outcome.data) ? { ...notes, ...(shapeForModel(outcome.data, session.links, shape) as object) } : outcome.data ?? outcome.text;
    return { content: JSON.stringify(body), status: "ok", mcpTools, raw: outcome.data };
  }
  const full = rewriteMcpToolNames(rewriteDevOrigins(outcome.text, session.links.site));
  if (/matches several slots/.test(full)) return { content: JSON.stringify({ error: slotsToSend(full), hint: SEVERAL_SLOTS_HINT }), status: "ambiguous", mcpTools };
  const message = full.slice(0, 1200);
  if (isAmbiguous(message)) return { content: JSON.stringify({ error: message.split("\n")[0], hint: "Multiple matches: list the options and ask which." }), status: "ambiguous", mcpTools };
  const status = outcome.errorCode === "invalid_input" ? "arg_error" : "error";
  return { content: JSON.stringify({ error: message, ...(status === "error" ? { code: outcome.errorCode } : {}), ...extra }), status, mcpTools };
}

/** How to word a staged change, said where the model reads it rather than in the prompt. */
export const PENDING_NOTE = "Not done yet: the player accepts or declines the card. Summarize it in one line; never retry it or say it ran.";

function stagedResult(staged: Extract<Call, { staged: true }>[], mcpTools: string[], extra: Record<string, unknown> = {}): ToolResult {
  const pending = staged.map((entry) => entry.pending);
  const body = { ...(pending.length === 1 ? { ...extra, ...pending[0] } : { ...extra, status: "pending_confirmation", changed: false, actions: pending }), confirmNote: PENDING_NOTE };
  return { content: JSON.stringify(body), status: "pending_confirmation", mcpTools, pending };
}

const argError = (message: string): ToolResult => ({ content: JSON.stringify({ error: { code: "invalid_arguments", message } }), status: "arg_error", mcpTools: [] });

// ---------- argument repair ----------

/** Names with the model's second thoughts in them ("Bolts of thread or bolt? no, Bolt") -> the last clean part. */
export function cleanName(value: string, repairs: string[] = []): string {
  const parts = value
    .split(/\?\s*no\b[\s,.:\u2014–-]*|\s[\u2014–]\s|\b(?:wait|actually|no,?\s*just|just|use)\b[\s,.:\u2014–-]+/i)
    .map((part) => part.replace(/\b(?:LEDX|item|name)?\s*name:\s*/i, "").trim())
    .filter(Boolean);
  const out = parts.length > 1 ? parts.at(-1)! : value;
  if (out !== value) repairs.push(`name "${value.slice(0, 60)}" -> "${out}"`);
  return out;
}

/** "M856A1 60 rounds" / "60x M856A1" / "M856A1 x60" -> {item: "M856A1", count: 60}, when no count was given. */
export function liftQuantity(row: { item: string; count: number }, repairs: string[] = []): { item: string; count: number } {
  if (row.count !== 1) return row;
  const tail = /^(.*?)\s*(?:rounds?|rds?|pcs|x|×)\s*(\d+)\s*$/i.exec(row.item);
  if (tail && tail[1] && Number(tail[2]) > 0) {
    repairs.push(`quantity in name "${row.item}"`);
    return { item: tail[1].trim(), count: Number(tail[2]) };
  }
  const match = /^(.*?)\s*[,-]?\s*(?:x\s*(\d+)|(\d+)\s*(?:rounds?|rds?|bullets|pcs|pieces|of them)|(\d+)\s*x)\s*$/i.exec(row.item) ?? /^(?:(\d+)\s*(?:x|×)\s*)(.+)$/i.exec(row.item);
  if (!match) return row;
  repairs.push(`quantity in name "${row.item}"`);
  if (match.length === 5 && match[1]) {
    const count = Number(match[2] ?? match[3] ?? match[4]);
    return count > 0 ? { item: match[1].replace(/\s*\(([^)]+)\)(?=\s*\(\1\)|$)/g, "").trim() || row.item, count } : row;
  }
  if (match.length === 3) return { item: match[2].trim(), count: Number(match[1]) };
  return row;
}

/** "No item matches X. Did you mean: A; B?" -> A, when every word of A is in X. */
function closeSuggestion(input: string, text: string): string | null {
  const match = /Did you mean: ([^?\n]+)\?/.exec(text);
  if (!match) return null;
  const words = (value: string) => value.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  const have = new Set(words(input));
  const first = match[1].split("; ")[0].trim();
  return words(first).every((word) => have.has(word)) ? first : null;
}

const text = (value: unknown, repairs?: string[]) => (typeof value === "string" && value.trim() ? cleanName(value.trim(), repairs) : undefined);
const list = (value: unknown): string[] => (Array.isArray(value) ? value : typeof value === "string" ? [value] : []).filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "").map((entry) => entry.trim());
const isLink = (value: string) => /^https?:\/\//.test(value) || /\/s\/|#b=|#p=|\/gun-builder\/|\/maps\/|\/briefing\//.test(value);

const SLOT_IDS: [RegExp, string][] = [
  [/scope|optic|^(?!.*(?:rear|front)).*sight|red ?dot|holo/i, "mod_scope"], [/rear/i, "mod_sight_rear"], [/front/i, "mod_sight_front"],
  [/muzzle|suppress|silenc|brake|comp|flash(?! ?light)/i, "mod_muzzle"], [/pistol ?grip/i, "mod_pistol_grip"], [/fore ?grip|vertical grip|grip/i, "mod_foregrip"],
  [/stock|buffer/i, "mod_stock"], [/hand ?guard|rail/i, "mod_handguard"], [/barrel/i, "mod_barrel"], [/mag/i, "mod_magazine"],
  [/mount/i, "mod_mount"], [/tactical|flash ?light|laser/i, "mod_tactical"], [/gas/i, "mod_gas_block"], [/dust|receiver|upper/i, "mod_reciever"],
  [/charg|handle/i, "mod_charge"],
];
const slotId = (slot: string) => (/^mod_/.test(slot) ? slot : SLOT_IDS.find(([pattern]) => pattern.test(slot))?.[1]);

/** The slot path in a value from an earlier error (see slotsToSend): slot ids from the weapon down. */
const slotPathOf = (slot: string) => (/^[0-9a-f]{24}(?:\/[0-9a-f]{24})*$/.test(slot) ? slot.split("/") : undefined);

/** Kinds of part modify_build and get_slot_options find anywhere on a build, with the mounts they need. */
type PartKind = "suppressor" | "optic" | "red_dot" | "holo" | "lpvo" | "scope";
const PART_KINDS: [RegExp, PartKind][] = [
  [/^(?:muzzle )?(?:suppressors?|silencers?|cans?)$/i, "suppressor"],
  [/^(?:red[ _]?dots?|reflex(?: sights?)?|collimators?)$/i, "red_dot"],
  [/^(?:holos?|holographic(?: sights?)?)$/i, "holo"],
  [/^(?:lpvos?|low power(?: variable)?(?: optics?| scopes?)?)$/i, "lpvo"],
  [/^(?:scopes?|magnified(?: optics?| scopes?)?)$/i, "scope"],
  [/^(?:optics?|sights?)$/i, "optic"],
];
const partKind = (slot: string) => PART_KINDS.find(([pattern]) => pattern.test(slot.trim()))?.[1];

const PART_TRADERS = ["Prapor", "Skier", "Peacekeeper", "Mechanic", "Ragman", "Jaeger"];

function priceSources(args: any): Record<string, unknown> {
  const sources: Record<string, unknown> = {};
  if (Number.isInteger(args.traderLevel) && args.traderLevel >= 1 && args.traderLevel <= 4) sources.maxTraderLevel = args.traderLevel;
  if (args.traderLevels && typeof args.traderLevels === "object") {
    const levels: Record<string, number> = {};
    for (const [key, level] of Object.entries(args.traderLevels)) {
      const name = PART_TRADERS.find((trader) => trader.toLowerCase() === key.trim().toLowerCase());
      if (name && Number.isInteger(level)) levels[name] = level as number;
    }
    if (Object.keys(levels).length) sources.traderLevels = levels;
  }
  if (args.flea === false) sources.flea = false;
  return Object.keys(sources).length ? { priceSources: sources } : {};
}

// ---------- library lookups ----------

type RecordType = (typeof RECORD_TYPES)[number];
interface LibraryRecord {
  type: RecordType;
  id: string;
  name: string;
  version?: number;
  url?: string;
  /** An item group's item names, when listed with includeItems. */
  items?: string[];
}

const LIBRARY_KEYS: Record<RecordType, string> = { build: "builds", item_group: "itemGroups", raid_plan: "raidPlans" };
const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function libraryRecords(session: KnightSession, type?: RecordType, includeItems = false): Promise<LibraryRecord[] | McpOutcome> {
  const records: LibraryRecord[] = [];
  let offset = 0;
  for (let page = 0; page < 5; page++) {
    const result = await read(session, "list_library", { ...(type ? { type } : {}), ...(includeItems ? { includeItems: true } : {}), ...(offset ? { offset } : {}) });
    if (!result.ok) return result;
    for (const kind of type ? [type] : RECORD_TYPES) {
      for (const entry of result.data?.[LIBRARY_KEYS[kind]] ?? []) {
        if (!entry || typeof entry.id !== "string") continue;
        const items = Array.isArray(entry.itemNames) ? entry.itemNames.filter((item: unknown): item is string => typeof item === "string") : undefined;
        records.push({ type: kind, id: entry.id, name: String(entry.name ?? ""), version: typeof entry.version === "number" ? entry.version : undefined, url: entry.url, ...(items ? { items } : {}) });
      }
    }
    if (typeof result.data?.nextOffset !== "number") break;
    offset = result.data.nextOffset;
  }
  return records;
}

/** A saved record by name (exact, then contained either way) or id. */
async function findRecord(session: KnightSession, ref: string, type?: RecordType): Promise<LibraryRecord | ToolResult> {
  const records = await libraryRecords(session, type);
  if (!Array.isArray(records)) return fromOutcome(session, records, ["list_library"]);
  return pickRecord(records, ref, type);
}

/** The one record a name or id means among those listed, else an error or "ask which" result. */
function pickRecord(records: LibraryRecord[], ref: string, type?: RecordType): LibraryRecord | ToolResult {
  const wanted = norm(ref);
  const byId = records.find((record) => record.id === ref.trim());
  const exact = records.filter((record) => norm(record.name) === wanted);
  const loose = records.filter((record) => wanted && (norm(record.name).includes(wanted) || wanted.includes(norm(record.name))) && norm(record.name));
  const found = byId ? [byId] : exact.length ? exact : loose;
  if (found.length === 1) return found[0];
  const label = type ? type.replace("_", " ") : "saved record";
  if (!found.length) {
    return { content: JSON.stringify({ error: `No ${label} called "${ref}".`, saved: records.slice(0, 20).map((record) => `${record.name} (${record.type})`) }), status: "error", mcpTools: ["list_library"] };
  }
  return { content: JSON.stringify({ error: `Several match "${ref}"; ask which.`, options: found.slice(0, 10).map((record) => `${record.name} (${record.type})`) }), status: "ambiguous", mcpTools: ["list_library"] };
}

const isResult = (value: unknown): value is ToolResult => !!value && typeof value === "object" && "status" in value && "content" in value;

/** A build reference: a link, a saved build's name, or a weapon. */
async function buildInput(session: KnightSession, ref: string): Promise<Record<string, unknown> | ToolResult> {
  if (isLink(ref)) return { shareLink: ref };
  const record = await findRecord(session, ref, "build");
  if (!isResult(record)) return { savedBuildId: record.id };
  return { weapon: ref, preset: "default" };
}

/** An account plan reference: a link or id as given, else a saved plan's name. */
async function planRef(session: KnightSession, ref: string): Promise<{ plan: string; name?: string } | ToolResult> {
  if (isLink(ref) || /^[A-Za-z0-9_-]{22}$/.test(ref.trim())) return { plan: ref.trim() };
  const record = await findRecord(session, ref, "raid_plan");
  return isResult(record) ? record : { plan: record.id, name: record.name };
}

// ---------- execution ----------

/** A card waits at most this long for its pictures; the tool result never waits on more. */
const VISUAL_DEADLINE_MS = 1500;

/** The page's card for a result: from its raw data, best effort, never throwing and never slow. */
async function visualFor(session: KnightSession, name: string, args: Record<string, unknown>, result: ToolResult): Promise<KnightVisual | undefined> {
  if (result.status !== "ok" || result.raw === undefined) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), VISUAL_DEADLINE_MS);
    });
    const visual = await Promise.race([extractVisual(name, args, result.raw, { gameMode: session.gameMode, site: session.links.site, assets: session.assets }), deadline]);
    return visual ?? undefined;
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Adds a card to the session's (since `from`) as addVisual does: a repeat, or a plain map card a raid
 * plan's card covers, is left out; a plan card replaces this turn's plain map card for the same map;
 * a full turn (MAX_VISUALS_PER_MESSAGE, MAX_VISUALS_BYTES) takes a plan or build card by evicting
 * the oldest lookup card, and leaves anything else out. The page merges streamed cards the same way.
 * Returns the card as added (sanitized), or null.
 */
export function commitVisual(session: KnightSession, visual: KnightVisual | undefined, from = 0): KnightVisual | null {
  if (!visual) return null;
  const [clean] = sanitizeVisuals([visual], session.links.site);
  if (!clean) return null;
  const next = addVisual(session.visuals.slice(from), clean);
  if (!next) return null;
  session.visuals.splice(from, session.visuals.length - from, ...next);
  return clean;
}

export interface ExecuteOptions {
  /**
   * Leave the card on result.visual for the caller to commit (the engine commits a parallel
   * batch's cards in call order); otherwise it is added to session.visuals here.
   */
  deferVisual?: boolean;
}

/** Runs one Knight tool call. Never throws: failures come back as an error result for the model. */
export async function executeKnightTool(session: KnightSession, name: string, rawArgs: unknown, options: ExecuteOptions = {}): Promise<ToolResult> {
  const repairs: string[] = [];
  let args: any = typeof rawArgs === "string" ? parseJson(rawArgs) ?? {} : rawArgs;
  args = session.links.resolveArgs(args && typeof args === "object" && !Array.isArray(args) ? args : {});
  try {
    const result = await runTool(session, name, args, repairs);
    if (repairs.length) result.repaired = repairs;
    // The card is built from result.raw after result.content is final: content is the same with or without it.
    const visual = await visualFor(session, name, args, result);
    if (visual) {
      result.visual = visual;
      if (!options.deferVisual) commitVisual(session, visual);
    }
    return result;
  } catch (error) {
    if (error instanceof ToolInputError) return argError(error.message);
    return { content: JSON.stringify({ error: error instanceof Error ? error.message : String(error), code: "tool_error" }), status: "error", mcpTools: [] };
  }
}

/** Match kinds trusted for an item lookup the model didn't ask for: exact names, or every word found. */
const TRUSTED_ITEM_MATCHES = new Set([undefined, "id", "slug", "name", "shortName", "search"]);

/** Whether get_item's data is a confident match (not a typo guess or a fuzzy one). */
export function isTrustedItemMatch(data: unknown): boolean {
  return !!data && typeof data === "object" && TRUSTED_ITEM_MATCHES.has((data as { matchedBy?: string }).matchedBy);
}

/** Unmatched glossary terms checked against the item catalog, per lookup_term call. */
const MAX_TERM_ITEM_CHECKS = 3;

/** What terms are in the item catalog: the ones that confidently name an item, and the ones several items share. */
interface TermItems {
  named: { term: string; item: string }[];
  several: { term: string; candidates: string[] }[];
}

/**
 * Checks terms against the item catalog. One get_item_prices call checks them all: it lists names
 * that match no single item as unmatched, where get_item would fail, so a term that turns out not to
 * be an item answers the check rather than failing a tool call.
 */
async function checkTerms(session: KnightSession, terms: readonly string[]): Promise<TermItems> {
  if (!terms.length) return { named: [], several: [] };
  const result = await read(session, "get_item_prices", { items: terms, gameMode: session.gameMode });
  if (!result.ok) return { named: [], several: [] };
  const rows: { inputs?: unknown; name?: unknown }[] = Array.isArray(result.data?.rows) ? result.data.rows : [];
  const inexact: { input?: unknown; matchedBy?: unknown }[] = Array.isArray(result.data?.fuzzyMatches) ? result.data.fuzzyMatches : [];
  const unmatched: { input?: unknown; reason?: unknown; candidates?: unknown }[] = Array.isArray(result.data?.unmatched) ? result.data.unmatched : [];
  const named = terms.flatMap((term) => {
    const row = rows.find((entry) => Array.isArray(entry.inputs) && entry.inputs.includes(term));
    const matchedBy = inexact.find((entry) => entry.input === term)?.matchedBy;
    return row && typeof row.name === "string" && isTrustedItemMatch({ matchedBy }) ? [{ term, item: row.name }] : [];
  });
  const several = terms.flatMap((term) => {
    const miss = unmatched.find((entry) => entry.input === term && entry.reason === "ambiguous");
    const candidates = Array.isArray(miss?.candidates) ? miss.candidates.filter((name): name is string => typeof name === "string") : [];
    return candidates.length ? [{ term, candidates }] : [];
  });
  return { named, several };
}

/** The terms that confidently name an item, each with the item's name. */
export async function itemsNamed(session: KnightSession, terms: readonly string[]): Promise<TermItems["named"]> {
  return (await checkTerms(session, terms)).named;
}

/** Boss not on queried map: bossElsewhere already holds every real map and spawn chance. */
export const BOSS_ELSEWHERE_NOTE = "Boss does not spawn on this map; bossElsewhere already lists all real maps and spawn chances (no extra lookup needed).";

/** Whether a lookup_term result matched at least one real glossary entry. */
export function hasGlossaryMatch(data: unknown): boolean {
  const results = (data as { results?: Array<{ match?: string; entries?: unknown[] }> } | null)?.results;
  return Array.isArray(results) && results.some((entry) => entry && entry.match !== "none" && Array.isArray(entry.entries) && entry.entries.length > 0);
}

/** Whether a wiki_page result is a direct page/redirect/alias hit (not a loose search fallback). */
export function isTrustedWikiMatch(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const record = data as { found?: unknown; matchedBy?: unknown };
  return record.found === true && record.matchedBy !== "search";
}

async function runTool(session: KnightSession, name: string, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  switch (name) {
    case "get_item": {
      const item = text(a.item, repairs);
      if (!item) return argError("get_item needs item.");
      const include = ["tasks", "hideout", ...list(a.include).filter((entry) => entry === "barters" || entry === "crafts")];
      let result = await read(session, "get_item", { item, include, gameMode });
      const guess = result.ok ? null : closeSuggestion(item, result.text);
      if (guess) {
        repairs.push(`not found "${item}" -> ${guess}`);
        result = await read(session, "get_item", { item: guess, include, gameMode });
        if (result.ok) {
          const dropGlobal = result.data?.neededByYou?.progressKnown === true ? (["needed", "tasks"] as const) : [];
          return fromOutcome(session, result, ["get_item"], { drop: dropGlobal }, { note: `No item is called "${item}"; showing ${guess}. Say what was assumed.` });
        }
      }
      // When personal quest progress is known, drop global needed/tasks so the model never confuses
      // completed quests in `needed` with what the signed-in player still needs in `neededByYou`.
      const dropGlobal = result.ok && result.data?.neededByYou?.progressKnown === true ? (["needed", "tasks"] as const) : [];
      return fromOutcome(session, result, ["get_item"], { drop: dropGlobal });
    }

    case "price_items": {
      const raw: any[] = Array.isArray(a.items) ? a.items : typeof a.items === "string" ? [a.items] : [];
      const items = raw
        .map((entry) => (typeof entry === "string" ? { item: text(entry, repairs), count: 1 } : { item: text(entry?.item, repairs) ?? text(entry?.name, repairs), count: Number.isInteger(entry?.count) && entry.count > 0 ? entry.count : 1 }))
        .filter((entry): entry is { item: string; count: number } => !!entry.item)
        .map((entry) => liftQuantity(entry, repairs))
        .reduce<{ item: string; count: number }[]>((rows, entry) => {
          const same = rows.find((row) => row.item.toLowerCase() === entry.item.toLowerCase());
          if (same) {
            same.count += entry.count;
            repairs.push(`merged repeated "${entry.item}"`);
          } else rows.push({ ...entry });
          return rows;
        }, []);
      if (!items.length) return argError("price_items needs items: [{item, count}].");
      let result = await read(session, "get_item_prices", { items, gameMode });
      const assumed: string[] = [];
      if (result.ok) {
        let changed = false;
        for (const miss of result.data?.unmatched ?? []) {
          const candidate = miss?.reason === "not found" ? miss.candidates?.[0] : null;
          const row = items.find((entry) => entry.item === miss?.input);
          if (candidate && row && closeSuggestion(miss.input, `Did you mean: ${candidate}?`)) {
            assumed.push(`"${miss.input}" -> ${candidate}`);
            row.item = candidate;
            changed = true;
          }
        }
        if (changed) result = await read(session, "get_item_prices", { items, gameMode });
      }
      const unmatched = result.ok && Array.isArray(result.data?.unmatched) && result.data.unmatched.length > 0;
      const dropGlobal = result.ok && Array.isArray(result.data?.rows) && result.data.rows.some((row: any) => row?.neededByYou?.progressKnown === true) ? (["needed", "usedInTasks"] as const) : [];
      return fromOutcome(session, result, ["get_item_prices"], { drop: dropGlobal }, {
        ...(assumed.length ? { note: `Assumed ${assumed.join("; ")}. Tell the player.` } : {}),
        ...(unmatched ? { hint: "Some names didn't match: ask the player, or retry with a candidate's full name." } : {}),
      });
    }

    case "build_gun":
      return buildGun(session, a, repairs);

    case "weapon_and_ammo":
      return weaponAndAmmo(session, a, repairs);

    case "map_details": {
      const rawMap = text(a.map, repairs);
      const boss = text(a.boss, repairs);
      const anyMap = !rawMap || /^(any|all|any map|all maps)$/i.test(rawMap);
      if (anyMap && !boss) return readResult(session, "list_maps", {});
      // A boss lookup with no specific map (or "any") queries Customs so boss + bossElsewhere cover every map.
      const map = anyMap ? "customs" : rawMap!;
      const sections = list(a.sections);
      const loot = list(a.loot).slice(0, 20);
      const args: Record<string, unknown> = { map, gameMode, ...(boss ? { boss } : {}) };
      // Container types list those containers (and their clusters) alongside the default sections.
      if (loot.length) {
        args.lootContainerTypes = loot;
        if (!sections.includes("lootContainers")) sections.push(...(sections.length ? [] : ["extracts", "transits", "bosses"]), "lootContainers");
      }
      if (sections.length) args.sections = sections;
      else if (boss) args.sections = ["bosses"];
      const outcome = await read(session, "get_map_details", args);
      const bossElsewhere = outcome.ok && boss && Array.isArray(outcome.data?.bosses) && outcome.data.bosses.length === 0 && Array.isArray(outcome.data?.bossElsewhere) && outcome.data.bossElsewhere.length > 0;
      const mapExtra: Record<string, unknown> = {
        ...(boss && GOONS.test(boss) ? { goonsNote: GOONS_NOTE } : {}),
        ...(bossElsewhere ? { bossNote: BOSS_ELSEWHERE_NOTE } : {}),
      };
      // The model reads percentages; the card reads the raw chances.
      const result = fromOutcome(session, outcome.ok ? { ...outcome, data: bossChancesForModel(outcome.data) } : outcome, ["get_map_details"], { maxArray: 30 }, mapExtra);
      return outcome.ok ? { ...result, raw: outcome.data } : result;
    }

    case "lookup_term": {
      const terms = list(a.terms).length ? list(a.terms) : list(a.term);
      if (!terms.length) return argError("lookup_term needs terms.");
      const result = await read(session, "lookup_term", { terms });
      // A term the glossary lacks may be an item (often one newer than the model): say which.
      const unmatched: string[] = result.ok && Array.isArray(result.data?.results)
        ? result.data.results.filter((entry: any) => entry?.match === "none" && typeof entry.input === "string").map((entry: any) => entry.input).slice(0, MAX_TERM_ITEM_CHECKS)
        : [];
      const { named: items, several } = await checkTerms(session, unmatched);
      if (items.length || several.length) {
        return fromOutcome(session, result, ["lookup_term", "get_item_prices"], {}, {
          ...(items.length ? { items, itemNote: "These terms are items: call get_item for prices and uses." } : {}),
          ...(several.length ? { severalItems: several, severalNote: "Several items match each of these terms, so get_item refuses the term: list the candidates and ask which, or call get_item with one's full name." } : {}),
        });
      }
      const allMissed = result.ok && unmatched.length > 0 && !hasGlossaryMatch(result.data);
      return fromOutcome(session, result, ["lookup_term"], {}, allMissed ? { hint: "Not in the glossary or item catalog. If it's a mechanic, lore, quest, or map, try wiki_page, quests, or map_details." } : {});
    }

    case "wiki_page": {
      const page = text(a.page, repairs);
      if (!page) return argError("wiki_page needs page.");
      const sections = list(a.sections);
      const result = await read(session, "get_wiki_page", { page, ...(sections.length ? { sections } : {}) });
      if (result.ok && result.data?.found !== false) session.flags.wikiRan = true;
      const data = result.ok && typeof result.data?.note === "string" ? { ...result.data, note: rewriteMcpToolNames(result.data.note) } : result.data;
      return fromOutcome(session, result.ok ? { ...result, data } : result, ["get_wiki_page"], { maxString: 5000 });
    }

    case "quests":
      return quests(session, a, repairs);

    case "update_quests":
      return updateQuests(session, a, repairs);

    case "raid_plan":
      return raidPlan(session, a, repairs);

    case "library":
      return library(session, a, repairs);

    case "links":
      return links(session, a, repairs);

    case "data_status":
      return readResult(session, "get_data_status", { gameMode });
  }
  return argError(`No tool named ${name}. Tools: ${KNIGHT_TOOL_NAMES.join(", ")}.`);
}

// ---------- build_gun ----------

/** The build's loaded round: the server reports {loaded: name | null, ...}; older results a plain name or null. */
const ammoLoaded = (ammo: unknown) => (ammo && typeof ammo === "object" && "loaded" in ammo ? !!(ammo as { loaded: unknown }).loaded : !!ammo);

/** optimize_build's goals, and the older names the model may still send. */
const GOALS: Record<string, string> = {
  balanced: "balanced", recoil: "recoil", ergonomics: "ergonomics", cost: "cost",
  lowest_recoil: "recoil", best_ergonomics: "ergonomics", highest_ergonomics: "ergonomics", cheapest: "cost",
};

/** Flea unlocks at level 15 unless the mode's data says otherwise (session.fleaUnlockLevel); most traders' LL2 at about 14. */
const FLEA_LEVEL = 15;

/** The trader loyalty level a player of this level can usually count on: LL2 from 14, LL3 from 26, LL4 from 36. */
export function defaultTraderLevel(playerLevel: number): number {
  if (playerLevel < 14) return 1;
  if (playerLevel < 26) return 2;
  if (playerLevel < 36) return 3;
  return 4;
}

/** Marksman and sniper rifles (the optimiser gives them a magnified optic), pistols and shotguns: no default red dot. */
const NO_AUTO_RED_DOT =
  /svd|sr-?25|\bm1a\b|rsass|m700|dvl|t-?5000|axmc|mjolnir|mk-?18|vpo-?215|mosin|sv-?98|\bsks\b|tx-?15|\brfb\b|\bg28\b|\bvss\b|\bsr-?2m\b|pistol|revolver|glock|\bm9a3\b|\bm1911\b|\bm45a1\b|\busp\b|\bp226\b|five-seven|desert eagle|deagle|\bpl-?15\b|\bapb\b|\baps\b|\bpm\b|\btt\b|\brsh-?12\b|\bcr ?\d{3}|shotgun|\bmp-?1[35]\d\b|\bm870\b|\b870\b|m590|saiga-?12|\baa-?12\b|\bks-?23|\btoz\b|\bmts\b|super 90|\bm3\b|\bkel-?tec\b|\bksg\b/i;
/** Slower than this (m/s) is subsonic. */
const SUBSONIC_MPS = 340;

const isSubsonic = (row: any) => {
  const speed = typeof row?.speedMps === "number" ? row.speedMps : typeof row?.initialSpeed === "number" ? row.initialSpeed : null;
  return (speed !== null && speed < SUBSONIC_MPS) || /\bUS\b|subsonic/i.test(String(row?.name ?? ""));
};

/** Whether a weapon name refers to the same gun as another ("M4A1" and "Colt M4A1 5.56x45 assault rifle"). */
const sameWeapon = (left: string, right: string) => {
  const a = norm(left), b = norm(right);
  return !!a && !!b && (a.includes(b) || b.includes(a));
};

async function buildGun(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const weapon = text(a.weapon, repairs);
  let baseRef = text(a.base, repairs);
  const rawChanges: any[] = Array.isArray(a.changes) ? a.changes : [];
  const extra: Record<string, unknown> = {};
  // The last build, when this call is about the same gun.
  const last = session.lastBuildLink && (!weapon || !session.lastBuildWeapon || sameWeapon(weapon, session.lastBuildWeapon)) ? session.lastBuildLink : undefined;
  const limits = session.lastBuildConstraints;
  // Follow-ups often repeat the first turn's goal and budget: the same values ask for no new build.
  const sameGoal = a.goal === undefined || (limits?.goal !== undefined && (GOALS[a.goal] ?? a.goal) === limits.goal);
  const sameBudget = a.budgetRUB === undefined || (limits !== undefined && (Number.isInteger(a.budgetRUB) && a.budgetRUB > 0 ? a.budgetRUB : null) === (limits.budgetRUB ?? null));
  const sameSource = (key: "flea" | "traderLevel") => a[key] === undefined || !limits || !(key in limits) || a[key] === limits[key];
  const noBase = !baseRef && !rawChanges.length;
  // "Save this build as X" saves the build on screen, not a new one optimised from stock.
  if (noBase && last && (text(a.saveName) || text(a.overwriteBuildId)) && a.suppressed !== true && a.optic === undefined && a.ammo === undefined && sameGoal && sameBudget && sameSource("flea") && sameSource("traderLevel")) {
    return saveLastBuild(session, last, a);
  }
  // Edits, and suppressor/optic follow-ups without a different goal or budget, continue the last
  // build of the same gun instead of starting over from stock.
  const modifierOnly = noBase && (a.suppressed === true || (typeof a.optic === "string" && a.optic !== "none")) && sameGoal && sameBudget;
  if (!baseRef && (rawChanges.length || modifierOnly) && last) {
    baseRef = last;
    extra.usedLastBuild = true;
  }
  if (!weapon && !baseRef) return argError("build_gun needs weapon.");

  // An edit of the last build keeps its flea, trader cap and budget unless the model set them again.
  const level = typeof session.playerLevel === "number" ? session.playerLevel : null;
  const notes: string[] = [];
  const kept = extra.usedLastBuild ? session.lastBuildConstraints : undefined;
  const inherited: string[] = [];
  let flea: boolean | undefined = typeof a.flea === "boolean" ? a.flea : undefined;
  if (flea === undefined && typeof kept?.flea === "boolean") {
    flea = kept.flea;
    if (!flea) inherited.push("traders only");
  }
  let traderLevel: unknown = a.traderLevel;
  if (traderLevel === undefined && kept && kept.traderLevel !== undefined) {
    traderLevel = kept.traderLevel;
    if (typeof traderLevel === "number") inherited.push(`LL${traderLevel}`);
  }
  let budget: number | null = Number.isInteger(a.budgetRUB) && a.budgetRUB > 0 ? a.budgetRUB : null;
  if (a.budgetRUB === undefined && typeof kept?.budgetRUB === "number" && kept.budgetRUB > 0) {
    budget = kept.budgetRUB;
    inherited.push(`${budget} budget`);
  }
  if (inherited.length) notes.push(`Kept the last build's limits: ${inherited.join(", ")}.`);
  // Only cap flea and trader loyalty by the player's saved level when explicitly asked ("my level/traders"),
  // so a stale saved level never silently nerfs everyday builds.
  if (a.usePlayerLevel === true) {
    if (level === null) {
      notes.push("No player level saved. Used flea and all traders. Name a trader LL (e.g. LL2) to cap it.");
    } else {
      const fleaLevel = session.fleaUnlockLevel ?? FLEA_LEVEL;
      if (flea === undefined && level < fleaLevel) {
        flea = false;
        notes.push(`Flea off: the player is level ${level} (flea unlocks at ${fleaLevel}).`);
      }
      if (traderLevel === undefined) {
        traderLevel = defaultTraderLevel(level);
        notes.push(`Traders capped at LL${traderLevel} for level ${level}.`);
      }
    }
  }
  const sources = priceSources({ ...a, flea, traderLevel });
  let optic = (OPTICS as readonly string[]).includes(a.optic) ? (a.optic as string) : undefined;
  // An uncapped "meta" rifle build aims through a red dot unless told otherwise; marksman rifles,
  // pistols and shotguns are left to the optimiser (a magnified optic, or irons).
  const cap = typeof traderLevel === "number" ? traderLevel : null;
  if (!optic && !baseRef && budget === null && (a.goal === undefined || a.goal === "recoil" || a.goal === "balanced") && (cap === null || cap >= 3) && weapon && !NO_AUTO_RED_DOT.test(weapon)) {
    optic = "red_dot";
    notes.push('Red dot fitted by default (no optic asked for); optic "none" keeps irons.');
  }
  const suppressed = a.suppressed === true;
  const mcpTools: string[] = [];
  let build: Record<string, unknown>;
  if (baseRef) {
    const input = await buildInput(session, baseRef);
    if (isResult(input)) return input;
    build = input;
  } else build = { weapon, preset: "default" };

  // "Make it suppressed" on a build: install one (with its mounts) rather than optimising again.
  const changes = rawChanges.map(buildChange);
  if (baseRef && (changes.length || suppressed || optic)) {
    if (suppressed && !changes.some((change) => change.slot === "suppressor")) changes.push({ action: "install", slot: "suppressor" });
    if (optic && optic !== "none" && !changes.some((change) => change.slot && change.slot !== "suppressor")) changes.push({ action: "install", slot: optic });
  }
  let result: McpOutcome;
  // The goal the build was made for: an edit keeps the last build's.
  let goalUsed = extra.usedLastBuild ? limits?.goal : undefined;
  if (changes.length) {
    // modify_build takes no budget: the over-budget figures below still compare its cost.
    result = await read(session, "modify_build", { build, changes, gameMode, ...sources });
    mcpTools.push("modify_build");
  } else {
    const goal = GOALS[a.goal] ?? "balanced";
    goalUsed = goal;
    if (a.goal !== undefined && !GOALS[a.goal]) repairs.push(`goal "${a.goal}" -> balanced`);
    const args: Record<string, unknown> = { build, goal, gameMode, ...sources, ...(optic ? { optic } : {}), ...(suppressed ? { suppressed: true } : {}) };
    if (budget !== null) args.budgetRUB = budget;
    result = await read(session, "optimize_build", args);
    if (!result.ok && /preset/i.test(result.text) && !isAmbiguous(result.text) && build.preset) {
      args.build = { weapon };
      result = await read(session, "optimize_build", args);
    }
    mcpTools.push("optimize_build");
  }
  if (!result.ok) return fromOutcome(session, result, mcpTools);

  // Ammo: the round the player named, else the best buyable one at their levels: supersonic unless
  // the gun is suppressed (subsonic only when nothing faster can be bought).
  let link: string = result.data?.shareLink;
  const problems: string[] = Array.isArray(result.data?.problems) ? result.data.problems.filter((entry: unknown) => typeof entry === "string") : [];
  const named = text(a.ammo, repairs);
  const caliberOnly = named && /^\d+(\.\d+)?\s*x\s*\d+/i.test(named) && !/\s[A-Za-z]/.test(named.replace(/^\S+/, ""));
  let ammoName: string | undefined = named && !caliberOnly ? named : undefined;
  let subsonicPick = false;
  if (!ammoName && link && !ammoLoaded(result.data?.ammo)) {
    const ammoSources = sources.priceSources as Record<string, unknown> | undefined;
    const lowLevels = Number.isInteger(traderLevel) && (traderLevel as number) <= 2;
    const priceArgs = ammoSources || lowLevels ? { priceSources: { ...(ammoSources ?? {}), ...(lowLevels ? { barters: true } : {}) } } : {};
    const options = await read(session, "get_ammo_options", { build: { shareLink: link }, buyableOnly: true, sortBy: "penetration", limit: 8, gameMode, ...priceArgs });
    mcpTools.push("get_ammo_options");
    const rows: any[] = options.ok && Array.isArray(options.data?.ammo) ? options.data.ammo.filter((row: any) => typeof row?.name === "string") : [];
    const pick = (suppressed ? rows[0] : rows.find((row) => !isSubsonic(row))) ?? rows[0];
    ammoName = pick?.name;
    if (pick && isSubsonic(pick) && !suppressed) {
      subsonicPick = true;
      problems.push(`Loaded subsonic ${pick.name}: no supersonic round is buyable at these levels.`);
    }
    if (rows.length) {
      extra.ammoOptions = rows.slice(0, 3).map((row) => ({ name: row.name, pen: row.penetration, dmg: row.damage, velocity: row.speedMps ?? row.initialSpeed ?? null, subsonic: isSubsonic(row), priceRUB: row.priceRUB ?? null }));
    }
    if (!ammoName) extra.ammoNote = "No buyable ammo at these trader levels.";
  }
  if (ammoName && link) {
    const loaded = await read(session, "modify_build", { build: { shareLink: link }, changes: [{ action: "set_ammo", item: ammoName }], gameMode, ...sources });
    mcpTools.push("modify_build");
    if (loaded.ok) {
      result = loaded;
      link = loaded.data?.shareLink ?? link;
      for (const problem of Array.isArray(loaded.data?.problems) ? loaded.data.problems : []) if (typeof problem === "string" && !problems.includes(problem)) problems.push(problem);
    } else extra.ammoNote = `Couldn't load ${ammoName}.`;
  }
  if (subsonicPick) extra.loadedAmmo = { name: ammoName, subsonic: true };
  if (notes.length) extra.note = notes.join(" ");
  const cost = result.data?.stats?.costRUB;
  if (budget !== null && typeof cost === "number") {
    extra.budgetRUB = budget;
    if (typeof result.data?.budgetLeftRUB !== "number") extra.budgetLeftRUB = Math.max(0, budget - cost);
    extra.overBudgetRUB = Math.max(0, cost - budget);
  }
  session.flags.buildReturned = true;
  if (flea !== false) session.usedFleaBuild = true;
  if (typeof link === "string" && /^https?:\/\//.test(link)) {
    session.lastBuildLink = link;
    session.lastBuildConstraints = {
      ...(typeof flea === "boolean" ? { flea } : {}),
      ...(traderLevel === null || (Number.isInteger(traderLevel) && (traderLevel as number) >= 1 && (traderLevel as number) <= 4) ? { traderLevel: traderLevel as number | null } : {}),
      budgetRUB: budget,
      ...(goalUsed ? { goal: goalUsed } : {}),
    };
    const weaponName = typeof result.data?.weapon === "string" ? result.data.weapon : typeof result.data?.weapon?.name === "string" ? result.data.weapon.name : weapon;
    if (weaponName) session.lastBuildWeapon = weaponName;
    else if (!extra.usedLastBuild) delete session.lastBuildWeapon;
  }

  const staged = link ? await saveBuild(session, link, a, ammoName ? { action: "set_ammo", item: ammoName } : { action: "fill_required" }, sources, mcpTools, extra) : [];
  // problems and withinBudget always reach the model, even when the server left them out.
  const data = { ...result.data, problems, ...(typeof result.data?.withinBudget === "boolean" ? {} : typeof extra.overBudgetRUB === "number" ? { withinBudget: extra.overBudgetRUB === 0 } : {}) };
  const shaped = fromOutcome(session, { ...result, data }, mcpTools, {}, extra);
  if (!staged.length) return shaped;
  const body = { ...JSON.parse(shaped.content), overwrite: staged[0].pending, confirmNote: PENDING_NOTE };
  return { content: JSON.stringify(body), status: "pending_confirmation", mcpTools, pending: staged.map((entry) => entry.pending) };
}

/**
 * saveName saves the build as a new record; overwriteBuildId writes it over a saved build (staged
 * for the player's confirmation). Outcomes land on extra (saved, overwrite); staged calls come back.
 */
async function saveBuild(session: KnightSession, link: string, a: any, finalChange: Record<string, unknown>, sources: Record<string, unknown>, mcpTools: string[], extra: Record<string, unknown>): Promise<Extract<Call, { staged: true }>[]> {
  const gameMode = session.gameMode;
  const saveName = text(a.saveName);
  if (saveName) {
    const saved = await call(session, "save_to_library", { type: "build", build: { shareLink: link }, name: saveName, gameMode });
    mcpTools.push("save_to_library");
    if (!saved.staged) extra.saved = saved.ok ? { name: saveName, url: saved.data?.url } : { error: saved.text.slice(0, 300) };
  }
  const overwrite = text(a.overwriteBuildId);
  const staged: Extract<Call, { staged: true }>[] = [];
  if (overwrite) {
    const record = await findRecord(session, overwrite, "build");
    if (isResult(record)) extra.overwrite = JSON.parse(record.content);
    else {
      const gated = await call(session, "modify_build", { build: { shareLink: link }, changes: [finalChange], saveTo: { id: record.id, ...(record.version !== undefined ? { baseVersion: record.version } : {}) }, gameMode, ...sources }, { targetLabel: record.name });
      mcpTools.push("modify_build");
      if (gated.staged) staged.push(gated);
      else extra.overwrite = gated.ok ? "done" : { error: gated.text.slice(0, 300) };
    }
  }
  return staged;
}

/** "Save this build as X" (or over a saved build): the last build as it is, with nothing optimised again. */
async function saveLastBuild(session: KnightSession, link: string, a: any): Promise<ToolResult> {
  const kept = session.lastBuildConstraints;
  const mcpTools: string[] = [];
  const extra: Record<string, unknown> = { usedLastBuild: true, ...(session.lastBuildWeapon ? { weapon: session.lastBuildWeapon } : {}), shareLink: link, note: "Saved the last build as it is; nothing was rebuilt." };
  const staged = await saveBuild(session, link, a, { action: "fill_required" }, priceSources({ flea: kept?.flea, traderLevel: kept?.traderLevel }), mcpTools, extra);
  const body = shapeForModel(extra, session.links) as Record<string, unknown>;
  if (staged.length) return { content: JSON.stringify({ ...body, overwrite: staged[0].pending, confirmNote: PENDING_NOTE }), status: "pending_confirmation", mcpTools, pending: staged.map((entry) => entry.pending) };
  const failed = (!!extra.saved && typeof extra.saved === "object" && "error" in extra.saved) || (!!extra.overwrite && typeof extra.overwrite === "object");
  return { content: JSON.stringify(body), status: failed ? "error" : "ok", mcpTools };
}

/** A change for modify_build: a kind of part ("suppressor", "red dot") installs the best one with its mounts. */
function buildChange(change: any): Record<string, unknown> {
  const action = change?.action;
  const slot = text(change?.slot);
  const item = text(change?.item);
  const kind = slot && action === "install" ? partKind(slot) : undefined;
  // A named part for an optic kind may be any sight ("scope": "EOTech XPS3"), so it's found as an optic.
  if (kind) return { action, slot: item && kind !== "suppressor" ? "optic" : kind, ...(item ? { item } : {}) };
  // A bare "grip" is the foregrip, unless the part says it's a pistol grip.
  const named = slot && /^grip$/i.test(slot) && item && /pistol ?grip/i.test(item) ? "pistol grip" : slot;
  const id = named ? slotId(named) : undefined;
  const slotPath = (slot && slotPathOf(slot)) ?? (id ? [id] : undefined);
  if (action !== "set_ammo" && slot && !slotPath) throw new ToolInputError(`Unknown slot "${slot}".`);
  return { action, ...(slotPath ? { slotPath } : {}), ...(item ? { item } : {}) };
}

// ---------- weapon_and_ammo ----------

async function weaponAndAmmo(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const weapon = text(a.weapon, repairs);
  if (!weapon) return argError("weapon_and_ammo needs weapon.");
  const sources = priceSources(a);
  switch (a.action) {
    case "weapon":
      return readResult(session, "get_weapon", { weapon, gameMode });
    case "ammo": {
      const sortBy = ["penetration", "damage", "price", "recoil"].includes(a.sortBy) ? a.sortBy : "penetration";
      const buyableOnly = Object.keys(sources).length > 0;
      return readResult(session, "get_ammo_options", { build: { weapon }, sortBy, buyableOnly, limit: 12, gameMode, ...sources });
    }
    case "compare": {
      const other = text(a.other, repairs);
      if (!other) return argError("compare needs other.");
      return readResult(session, "compare_builds", { left: { weapon, preset: "default" }, right: { weapon: other, preset: "default" }, gameMode, ...sources });
    }
    case "slot":
    case "slots":
      return slotOptions(session, weapon, String(a.slot ?? ""), a, sources);
  }
  return argError("weapon_and_ammo action must be weapon, ammo, slot or compare.");
}

/** Parts for one slot; a slot that hangs off an empty mount gets the cheapest mount installed first (up to 3 deep). */
async function slotOptions(session: KnightSession, weapon: string, slot: string, a: any, sources: Record<string, unknown>): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const sortBy = ["ergonomics", "recoil", "price", "name"].includes(a.sortBy) ? a.sortBy : "ergonomics";
  const extra = { gameMode, limit: 15, sortBy, buyableOnly: false, ...sources };
  const baseRef = text(a.base);
  let start: Record<string, unknown> = { weapon, preset: "default" };
  if (baseRef) {
    const input = await buildInput(session, baseRef);
    if (isResult(input)) return input;
    start = input;
  }
  // A kind of part ("red dot", "suppressor") is searched across every mount path, not one slot.
  const kind = partKind(slot);
  if (kind) return readResult(session, "get_slot_options", { build: start, category: kind, ...extra });
  const id = slotId(slot);
  if (!id) return argError(`Unknown slot "${slot}". Use: red dot, holo, scope, suppressor, muzzle, stock, pistol grip, foregrip, handguard, barrel, magazine, mount, tactical, rear sight, front sight, gas block, dust cover, charging handle.`);
  const tools = ["get_slot_options"];
  const options = async (build: Record<string, unknown>) => {
    let result = await read(session, "get_slot_options", { build, slotPath: [id], ...extra });
    if (!result.ok && /matches several slots/.test(result.text)) {
      const path = /slotPath (\[[^\]]+\])/.exec(result.text)?.[1];
      if (path) result = await read(session, "get_slot_options", { build, slotPath: JSON.parse(path), ...extra });
    }
    return result;
  };
  let current: Record<string, unknown> = start;
  let result = await options(current);
  const installed: string[] = [];
  for (let depth = 0; depth < 3 && !result.ok && /has no slot|is empty/.test(result.text) && id !== "mod_mount"; depth++) {
    const empties = [...result.text.matchAll(/(?:^|; |: )((?:[^;:]+? \/ )*Mount) \(empty\)/g)].map((match) => match[1].trim());
    const path = empties.at(-1)?.split(" / ");
    if (!path) break;
    const mounts = await read(session, "get_slot_options", { build: current, slotPath: path, gameMode, sortBy: "price", limit: 1 });
    const first = mounts.ok ? mounts.data?.options?.[0] : null;
    if (!first) break;
    const mounted = await read(session, "modify_build", { build: current, changes: [{ action: "install", slotPath: path, item: first.id }], gameMode });
    if (!mounted.ok) break;
    installed.push(first.name);
    tools.push("modify_build");
    current = { shareLink: mounted.data?.shareLink };
    result = await options(current);
  }
  if (!result.ok && /has no slot/.test(result.text) && !installed.length) {
    const slots = /Slots in this build: ([^\n]*)/.exec(result.text)?.[1] ?? "";
    return { content: JSON.stringify({ weapon, slot, available: false, note: `The ${weapon} has no ${slot} slot on its default parts and no mount for one; it needs a different part first.`, slotsInDefaultBuild: slots }), status: "ok", mcpTools: tools };
  }
  return fromOutcome(session, result, tools, {}, installed.length ? { note: `No ${slot} slot of its own; these fit once you add ${installed.join(" + ")} (cheapest, installed for this list).` } : {});
}

// ---------- quests ----------

async function quests(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  switch (a.action) {
    case "progress":
      return readResult(session, "get_quest_progress", { gameMode, includeItemsNeeded: a.itemsNeeded === true });
    case "get": {
      const quest = text(a.quest, repairs) ?? text(a.query, repairs);
      if (!quest) return argError("quests get needs quest.");
      return readResult(session, "get_quest", { quest, gameMode }, { maxArray: 30 });
    }
    case "list": {
      const args: Record<string, unknown> = { gameMode, limit: 25 };
      for (const key of ["query", "trader", "map"] as const) if (text(a[key])) args[key] = text(a[key]);
      if (["available", "locked", "completed", "failed"].includes(a.state)) args.state = a.state;
      if (a.kappa === true) args.kappa = true;
      return readResult(session, "list_quests", args, { maxArray: 25, drop: ["url", "kappa", "minLevel"] });
    }
  }
  return argError("quests action must be list, get or progress.");
}

const QUEST_ACTIONS: Record<string, string> = { complete: "complete", uncomplete: "uncomplete", tick: "tick_objective", untick: "untick_objective", tick_objective: "tick_objective", untick_objective: "untick_objective" };
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 };

/** An objective by number ("1", "first"), words from its description, or the next one to (un)tick. */
function pickObjective(objectives: { id?: string; description?: string; done?: boolean }[], ref: string | undefined, ticking: boolean) {
  if (!objectives.length) return undefined;
  const word = ref?.toLowerCase().trim() ?? "";
  const number = /^\d+$/.test(word) ? Number(word) : ORDINALS[word.split(/\s+/)[0] ?? ""];
  if (number === -1) return objectives.at(-1);
  if (number) return objectives[number - 1];
  if (word) {
    const exact = objectives.find((objective) => objective.id === ref);
    if (exact) return exact;
    const words = norm(word).split(" ").filter((entry) => entry.length > 2);
    const scored = objectives.map((objective) => ({ objective, score: words.filter((entry) => norm(objective.description ?? "").includes(entry)).length })).sort((left, right) => right.score - left.score);
    if (scored[0]?.score) return scored[0].objective;
  }
  return objectives.find((objective) => (ticking ? !objective.done : objective.done)) ?? objectives[0];
}

async function updateQuests(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const names = list(a.quests).map((entry) => cleanName(entry, repairs));
  if (a.quest && !names.length && text(a.quest)) names.push(text(a.quest, repairs)!);
  let ops: Record<string, unknown>[];
  let hints: Record<string, unknown> | undefined;
  const tools: string[] = [];
  const extra: Record<string, unknown> = {};
  switch (a.action) {
    case "reset": {
      const result = await call(session, "reset_quest_progress", { gameMode, confirm: true });
      return fromOutcome(session, result, ["reset_quest_progress"]);
    }
    case "complete":
    case "uncomplete":
      if (!names.length) return argError(`${a.action} needs quests.`);
      ops = names.map((quest) => ({ op: a.action, quest }));
      break;
    case "tick":
    case "untick":
    case "tick_objective":
    case "untick_objective": {
      if (!names.length) return argError(`${a.action} needs quests (the quest the objective is on).`);
      const detail = await read(session, "get_quest", { quest: names[0], gameMode });
      tools.push("get_quest");
      if (!detail.ok) return fromOutcome(session, detail, tools);
      const ticking = a.action.startsWith("tick");
      const objective = pickObjective(detail.data?.objectives ?? [], text(a.objective), ticking);
      if (!objective) return { content: JSON.stringify({ error: `${detail.data?.name ?? names[0]} has no objectives to ${ticking ? "tick" : "untick"}.` }), status: "error", mcpTools: tools };
      if (!objective.id) return { content: JSON.stringify({ error: `${detail.data?.name ?? names[0]} is only on the wiki so far, so its objectives can't be ticked yet.` }), status: "error", mcpTools: tools };
      ops = [{ op: QUEST_ACTIONS[a.action], objective: objective.id }];
      extra.objective = { quest: detail.data?.name ?? names[0], text: objective.description ?? objective.id };
      repairs.push(`objective -> "${String(objective.description ?? objective.id).slice(0, 60)}"`);
      break;
    }
    case "set_level":
    case "set_faction": {
      const value = a.action === "set_level" ? a.level : a.faction;
      if (value === undefined) return argError(`${a.action} needs ${a.action === "set_level" ? "level" : "faction"}.`);
      // The policy only lets a level go up (or a faction be set) without asking, so it needs today's values.
      const progress = await read(session, "get_quest_progress", { gameMode });
      tools.push("get_quest_progress");
      if (progress.ok) hints = a.action === "set_level" ? { previousLevel: progress.data?.level ?? undefined } : { previousFaction: progress.data?.faction ?? undefined };
      ops = [a.action === "set_level" ? { op: "set_level", level: value } : { op: "set_faction", faction: value }];
      break;
    }
    default:
      return argError("update_quests action must be complete, uncomplete, tick, untick, set_level, set_faction or reset.");
  }
  const result = await call(session, "update_quest_progress", { ops, gameMode }, hints ? { policyHints: hints } : {});
  tools.push("update_quest_progress");
  return result.staged ? stagedResult([result], tools, extra) : fromOutcome(session, result, tools, {}, extra);
}

// ---------- raid plans ----------

/** edit_raid_plan's length caps per field: longer text is cut to fit rather than bounced. */
const EDIT_TEXT_MAX: Record<string, number> = { quest: 200, title: 120, body: 1000, layer: 120, name: 120 };
const PLACE_MAX = 200;

/** A place as the model gave it: a returned label ("Dorms (area, 0 m)") back to its name, within the cap. */
const placeText = (value: unknown) => {
  const words = text(value);
  return words ? stripPlaceAnnotation(words).slice(0, PLACE_MAX) : undefined;
};

/** A title that runs past its cap goes on into the body, so nothing the model wrote is lost. */
function clampNoteText(out: Record<string, unknown>) {
  const title = typeof out.title === "string" ? out.title : "";
  if (title.length > EDIT_TEXT_MAX.title && out.body === undefined) out.body = title;
  for (const [key, max] of Object.entries(EDIT_TEXT_MAX)) {
    const value = out[key];
    if (typeof value === "string" && value.length > max) out[key] = `${value.slice(0, max - 1).trimEnd()}…`;
  }
}

function editOp(op: any): Record<string, unknown> {
  const kind = String(op?.op ?? "");
  const place = placeText(op?.place);
  const nearText = placeText(op?.near);
  const near = nearText ?? (kind.startsWith("move_") || kind.startsWith("delete_") || kind.startsWith("set_note") ? place : undefined);
  const out: Record<string, unknown> = { op: kind };
  if (kind === "add_waypoint" || kind === "add_note") {
    // The model often names the spot as near: it's where the new pin goes.
    const at = place ?? nearText;
    if (at) out.at = { place: at };
  } else if (kind.startsWith("move_")) {
    if (near) out.target = { nearest: near };
    if (place && place !== near) out.to = { place };
  } else if (kind === "delete_drawing") {
    if (text(op?.near)) out.id = text(op?.near)!.slice(0, 64);
  } else if (near) out.target = { nearest: near };
  for (const key of ["quest", "title", "body", "layer", "name"]) if (text(op?.[key])) out[key] = text(op[key]);
  clampNoteText(out);
  return out;
}

/** A plan link with the plan stored inside it (an unsaved plan): nothing to edit live. */
const isPayloadPlanLink = (value: string) => /#p=|\/(?:raid-planner|maps)\/share\//.test(value);

/** create_raid_plan's auto block, when the model asked for any part of an auto route. */
function autoRun(a: any): Record<string, unknown> | undefined {
  if (a.autoRoute === false) return undefined;
  const auto: Record<string, unknown> = {};
  const loot = list(a.loot).slice(0, 20);
  const avoid = list(a.avoid).slice(0, 20);
  if (loot.length) auto.loot = loot;
  if (avoid.length) auto.avoid = avoid;
  if ((SIDES as readonly string[]).includes(a.startSide)) auto.startSide = a.startSide;
  for (const key of ["startPlace", "endPlace"] as const) if (text(a[key])) auto[key] = text(a[key])!.slice(0, 200);
  if (typeof a.maxDistanceMeters === "number" && a.maxDistanceMeters > 0) auto.maxDistanceMeters = Math.min(20_000, a.maxDistanceMeters);
  if (a.bothSides === true) auto.bothSides = true;
  return a.autoRoute === true || Object.keys(auto).length ? auto : undefined;
}

/** Note pins for create_raid_plan: at a place or coordinates, the text as the title (and body when long). */
function planNotes(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : [])
    .map((note: any): Record<string, unknown> | null => {
      const words = text(note?.text);
      const place = text(note?.place);
      const at = place ? { place } : typeof note?.x === "number" && typeof note?.z === "number" ? { x: note.x, z: note.z } : null;
      if (!words || !at) return null;
      return { at, title: words.slice(0, 60), body: words.length > 60 ? words.slice(0, 500) : "" };
    })
    .filter((note): note is Record<string, unknown> => note !== null)
    .slice(0, 20);
}

const extractForModel = (extract: any) =>
  extract && typeof extract === "object"
    ? { name: extract.name, side: extract.side, faction: extract.faction, availability: extract.availability, ...(extract.requires ? { requires: extract.requires } : {}), ...(extract.note ? { note: extract.note } : {}) }
    : undefined;

const coverageText = (coverage: any) => (typeof coverage?.summary === "string" ? coverage.summary : coverage);

/** An auto route as the model sees it: direction, why, the extract, legs with bearings, and what was left out. */
/** The reply format for a quest briefing, sent with the briefing rather than on every turn. */
export const BRIEFING_FORMAT = [
  "Briefing reply: override the usual wit and link rules; use only these four parts.",
  'One short opening line with map, quest count and "no route" if applicable.',
  '**Bring:** one bullet per required item or key with quantity and quest name. Only what to pack for these quests. Say "Nothing required" only if verified.',
  "**Objectives:** one bullet per quest in request order. Name (trader), action, location, in-raid pickups and required handover or extraction. Flag missing quests or uncertain requirements.",
  "Immediately after the last objective, put the briefing link on its own line. No recap, quip or individual quest links.",
];

/** What to pass on from an auto route. */
export const AUTO_RELAY = "Relay direction (bearings), the extract and its availability, spawnAxis and sideNote as given. Never reorder the stops.";

function autoForModel(auto: any): Record<string, unknown> {
  const waypoints = Array.isArray(auto?.waypoints) ? auto.waypoints.map((point: any) => ({ step: point?.step, label: point?.label, ...(point?.level ? { level: point.level } : {}), ...(point?.note ? { note: point.note } : {}) })) : undefined;
  const alternate = auto?.alternateRoute;
  return {
    direction: auto?.direction,
    ...(auto?.spawnAxis ? { spawnAxis: auto.spawnAxis } : {}),
    ...(Array.isArray(auto?.spawnSides) && auto.spawnSides.length ? { spawnSides: auto.spawnSides } : {}),
    ...(auto?.sideNote ? { sideNote: auto.sideNote } : {}),
    ...(auto?.start?.label ? { start: auto.start.label } : {}),
    extract: extractForModel(auto?.extract),
    distanceMeters: auto?.distanceMeters,
    coverage: coverageText(auto?.coverage),
    legs: auto?.legs,
    waypoints,
    ...(auto?.skipped ? { skipped: auto.skipped } : {}),
    ...(auto?.avoided ? { avoided: auto.avoided } : {}),
    ...(auto?.unknownLoot ? { unknownLoot: auto.unknownLoot } : {}),
    ...(auto?.questsWithoutPositions ? { questsWithoutPositions: auto.questsWithoutPositions } : {}),
    ...(alternate
      ? { alternateRoute: { direction: alternate.direction, extract: extractForModel(alternate.extract), distanceMeters: alternate.distanceMeters, coverage: coverageText(alternate.coverage), drawnAs: alternate.drawnAs } }
      : {}),
  };
}

async function raidPlan(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const planName = text(a.plan, repairs);
  switch (a.action) {
    case "create": {
      const map = text(a.map, repairs);
      if (!map) return argError("raid_plan create needs map.");
      const route = list(a.route).map((place) => ({ place }));
      const questNames = list(a.quests);
      const tools: string[] = [];
      const extra: Record<string, unknown> = {};
      if (a.openQuests === true && questNames.length < MAX_RAID_QUESTS) {
        // The player's open quests on this map, by id (names can repeat across factions).
        const open = await read(session, "list_quests", { gameMode, map, state: "available", limit: MAX_RAID_QUESTS });
        tools.push("list_quests");
        if (!open.ok) return fromOutcome(session, open, tools);
        const ids = (open.data?.quests ?? []).map((quest: any) => quest?.id).filter((id: unknown): id is string => typeof id === "string");
        questNames.push(...ids.slice(0, MAX_RAID_QUESTS - questNames.length));
        const total = typeof open.data?.total === "number" ? open.data.total : ids.length;
        extra.openQuestsOnMap = total;
        if (total > ids.length) extra.note = `A briefing holds ${MAX_RAID_QUESTS} quests: the first ${ids.length} of ${total} open ones went in. Say so.`;
        if (!ids.length && !questNames.length) return { content: JSON.stringify({ error: `No open quests on ${map}.` }), status: "error", mcpTools: tools };
      }
      const args: Record<string, unknown> = { map, gameMode, save: a.save === true };
      if (text(a.name)) args.name = text(a.name);
      if (a.autoRoute !== false && route.length) args.route = route;
      if (questNames.length) args.quests = questNames;
      const auto = autoRun(a);
      if (auto) args.auto = auto;
      const layers = list(a.layers);
      if (layers.length) args.layers = layers;
      const notes = planNotes(a.notes);
      if (notes.length) args.notes = notes;
      const result = await call(session, "create_raid_plan", args);
      tools.push("create_raid_plan");
      if (result.staged) return stagedResult([result], tools);
      // The model gets the auto route's summary without coordinates or the planner's internals;
      // the card keeps the raw one (the extract's position).
      const raw = result.ok ? result.data : undefined;
      if (result.ok && result.data?.auto) {
        extra.auto = autoForModel(result.data.auto);
        extra.relay = AUTO_RELAY;
        result.data = { ...result.data, auto: undefined };
      }
      if (result.ok && questNames.length) extra.replyFormat = BRIEFING_FORMAT;
      // A saved plan's own page is the link to give (as the {{plan_link_N}} the guide tells the
      // model to paste); the payload link is a frozen copy of it.
      const key = result.ok && result.data?.planId ? (typeof result.data.planUrl === "string" ? "planUrl" : typeof result.data.url === "string" ? "url" : null) : null;
      if (!key) return { ...fromOutcome(session, result, tools, {}, extra), ...(raw !== undefined ? { raw } : {}) };
      const placeholder = session.links.placeholder("plan", rewriteDevOrigins(result.data[key], session.links.site));
      return { ...fromOutcome(session, { ...result, data: { ...result.data, [key]: placeholder } }, tools, { drop: ["shareLink"] }, extra), raw };
    }
    case "read": {
      if (!planName) return argError("raid_plan read needs plan.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      return readResult(session, "read_raid_plan", { link: ref.plan, gameMode });
    }
    case "edit": {
      if (!planName) return argError("raid_plan edit needs plan.");
      const ops = (Array.isArray(a.ops) ? a.ops : []).map(editOp).filter((op: Record<string, unknown>) => op.op);
      if (!ops.length) return argError("raid_plan edit needs ops.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      if (isPayloadPlanLink(ref.plan)) {
        return argError("That plan was never saved (its link holds the plan), so it can't be edited. Make it again with raid_plan create, save: true and the change, or edit a saved plan by name.");
      }
      const result = await call(session, "edit_raid_plan", { plan: ref.plan, ops, gameMode }, ref.name ? { targetLabel: ref.name } : {});
      return fromOutcome(session, result, ["edit_raid_plan"]);
    }
    case "duplicate": {
      if (!planName) return argError("raid_plan duplicate needs plan.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      const result = await call(session, "duplicate_raid_plan", { plan: ref.plan, ...(text(a.name) ? { name: text(a.name) } : {}) });
      return fromOutcome(session, result, ["duplicate_raid_plan"]);
    }
    case "manage": {
      if (!planName || !a.manage) return argError("raid_plan manage needs plan and manage.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      const args: Record<string, unknown> = { plan: ref.plan, action: a.manage };
      for (const key of ["name", "member", "role"]) if (text(a[key])) args[key] = text(a[key]);
      if (typeof a.allowCopy === "boolean") args.allowCopy = a.allowCopy;
      const result = await call(session, "manage_raid_plan", args, ref.name ? { targetLabel: ref.name } : {});
      return fromOutcome(session, result, ["manage_raid_plan"]);
    }
  }
  return argError("raid_plan action must be create, read, edit, duplicate or manage.");
}

// ---------- library ----------

const recordType = (value: unknown): RecordType | undefined => (RECORD_TYPES as readonly string[]).includes(value as string) ? (value as RecordType) : undefined;

async function library(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const type = recordType(a.type);
  const name = text(a.name, repairs);
  switch (a.action) {
    case "list":
      return readResult(session, "list_library", type ? { type } : {}, { maxArray: 40 });
    case "save_group": {
      if (!name) return argError("save_group needs name.");
      const items = list(a.items), add = list(a.add), remove = list(a.remove);
      const existing = await findRecord(session, name, "item_group");
      if (isResult(existing)) {
        if (existing.status === "ambiguous") return existing;
        if (!items.length && !add.length) return argError(`No item group called "${name}" yet: give items to create it.`);
        const result = await call(session, "save_to_library", { type: "item_group", name, items: [...items, ...add], gameMode });
        return fromOutcome(session, result, ["list_library", "save_to_library"], {}, { created: name });
      }
      if (!items.length && !add.length && !remove.length) return argError("save_group needs items, add or remove.");
      const args: Record<string, unknown> = { type: "item_group", id: existing.id, ...(existing.version !== undefined ? { baseVersion: existing.version } : {}), gameMode };
      if (items.length) args.items = items;
      if (add.length) args.add = add;
      if (remove.length) args.remove = remove;
      const result = await call(session, "save_to_library", args, { targetLabel: existing.name });
      return fromOutcome(session, result, ["list_library", "save_to_library"], {}, { updated: existing.name });
    }
    case "save_build": {
      const ref = text(a.build) ?? text(a.weapon);
      if (!ref) return argError("save_build needs build (a link) or a weapon.");
      // A weapon name for the gun just built means that build, not its stock preset.
      const useLast = !isLink(ref) && !!session.lastBuildLink && !!session.lastBuildWeapon && sameWeapon(ref, session.lastBuildWeapon);
      const build = isLink(ref) ? { shareLink: ref } : useLast ? { shareLink: session.lastBuildLink } : { weapon: ref, preset: "default" };
      const result = await call(session, "save_to_library", { type: "build", build, ...(name ? { name } : {}), gameMode });
      return fromOutcome(session, result, ["save_to_library"], {}, { saved: name ?? "build", ...(useLast ? { usedLastBuild: true } : {}) });
    }
    case "price":
      return priceGroups(session, name);
    case "delete": {
      if (!name) return argError("delete needs name.");
      const record = await findRecord(session, name, type);
      if (isResult(record)) return record;
      const args: Record<string, unknown> = { type: record.type, id: record.id };
      if (record.type !== "raid_plan" && record.version !== undefined) args.baseVersion = record.version;
      const result = await call(session, "delete_from_library", args, { targetLabel: record.name });
      return fromOutcome(session, result, ["list_library", "delete_from_library"]);
    }
    case "allow_copy": {
      if (!name || typeof a.allowCopy !== "boolean") return argError("allow_copy needs name and allowCopy.");
      const record = await findRecord(session, name, type);
      if (isResult(record)) return record;
      const [tool, args]: [string, Record<string, unknown>] = record.type === "raid_plan" ? ["manage_raid_plan", { plan: record.id, action: "set_allow_copy", allowCopy: a.allowCopy }] : ["set_allow_copy", { type: record.type, id: record.id, allowCopy: a.allowCopy }];
      const result = await call(session, tool, args, { targetLabel: record.name });
      return fromOutcome(session, result, ["list_library", tool]);
    }
  }
  return argError("library action must be list, save_group, save_build, price, delete or allow_copy.");
}

/** Groups priced at once when no name is given (most valuable first), and items priced per group. */
const MAX_PRICED_GROUPS = 6;
const MAX_GROUP_ITEMS = 100;

/**
 * Saved item groups priced with get_item_prices: one group by name, or (no name) up to six, most
 * valuable first, so "which group is worth most?" takes one tool call and no guessed URLs.
 */
async function priceGroups(session: KnightSession, name: string | undefined): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const tools = ["list_library"];
  const records = await libraryRecords(session, "item_group", true);
  if (!Array.isArray(records)) return fromOutcome(session, records, tools);
  let groups = records;
  if (name) {
    const found = pickRecord(records, name, "item_group");
    if (isResult(found)) return found;
    groups = [found];
  }
  if (!groups.length) return { content: JSON.stringify({ groups: [], note: "No saved item groups yet." }), status: "ok", mcpTools: tools };
  const priced = await Promise.all(
    groups.slice(0, MAX_PRICED_GROUPS).map(async (group) => {
      const items = group.items ?? [];
      const base = { name: group.name, itemCount: items.length, ...(group.url ? { url: group.url } : {}) };
      if (!items.length) return { ...base, totalRUB: 0, buyTotalRUB: 0 };
      const result = await read(session, "get_item_prices", { items: items.slice(0, MAX_GROUP_ITEMS), gameMode });
      if (!result.ok) return { ...base, error: result.text.split("\n")[0].slice(0, 200) };
      const unpriced = [...(Array.isArray(result.data?.unresolved) ? result.data.unresolved : []), ...(Array.isArray(result.data?.noBuyer) ? result.data.noBuyer : [])].filter((entry): entry is string => typeof entry === "string");
      return {
        ...base,
        totalRUB: typeof result.data?.totalRUB === "number" ? result.data.totalRUB : null,
        buyTotalRUB: typeof result.data?.buyTotalRUB === "number" ? result.data.buyTotalRUB : null,
        ...(items.length > MAX_GROUP_ITEMS ? { note: `Priced the first ${MAX_GROUP_ITEMS} items.` } : {}),
        ...(unpriced.length ? { unpriced: unpriced.slice(0, 10) } : {}),
        ...(name && Array.isArray(result.data?.rows) ? { items: result.data.rows.map((row: any) => ({ name: row?.name, totalRUB: row?.totalRUB ?? null, buyTotalRUB: row?.buyTotalRUB ?? null })) } : {}),
      };
    })
  );
  tools.push("get_item_prices");
  if (name) return { content: JSON.stringify(shapeForModel(priced[0], session.links, { maxArray: 40 })), status: "error" in priced[0] ? "error" : "ok", mcpTools: tools };
  const ranked = [...priced].sort((left, right) => (("totalRUB" in right && right.totalRUB) || 0) - (("totalRUB" in left && left.totalRUB) || 0));
  const body = {
    groups: ranked,
    mostValuable: ranked.find((group) => "totalRUB" in group && typeof group.totalRUB === "number" && group.totalRUB > 0)?.name ?? null,
    ...(records.length > MAX_PRICED_GROUPS ? { note: `Priced ${MAX_PRICED_GROUPS} of ${records.length} groups; name one to price it.` } : {}),
  };
  return { content: JSON.stringify(shapeForModel(body, session.links)), status: "ok", mcpTools: tools };
}

// ---------- links ----------

async function links(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const type = recordType(a.type);
  const name = text(a.name, repairs);
  const link = text(a.link);
  switch (a.action) {
    case "open":
      if (!link) return argError("open needs link.");
      return readResult(session, "open_link", { link, gameMode });
    case "copy": {
      if (!link) return argError("copy needs link.");
      const result = await call(session, "copy_from_link", { link, ...(name ? { name } : {}) });
      return fromOutcome(session, result, ["copy_from_link"]);
    }
    case "import": {
      const items = list(a.items);
      const builds = list(a.builds).map((entry) => (isLink(entry) ? { shareLink: entry } : { weapon: entry, preset: "default" }));
      const plans = link && /#p=|\/share\//.test(link) ? [{ link }] : [];
      if (!items.length && !builds.length && !plans.length) return argError("import needs items (with name), builds or a plan link.");
      const args: Record<string, unknown> = { itemGroups: items.length ? [{ name: name ?? "Item group", items }] : [], builds, raidPlans: plans, gameMode };
      return readResult(session, "create_import_link", args);
    }
    case "share":
    case "list":
    case "revoke": {
      if (a.action === "revoke" && link) {
        const result = await call(session, "revoke_link", { link }, name ? { targetLabel: name } : {});
        return fromOutcome(session, result, ["revoke_link"]);
      }
      if (!name) return argError(`${a.action} needs name (or link).`);
      const record = await findRecord(session, name, type);
      if (isResult(record)) return record;
      if (a.action === "share") {
        const access = ["view", "copy", "invite"].includes(a.access) ? a.access : "view";
        const args: Record<string, unknown> = { type: record.type, id: record.id, access };
        if (access === "invite") args.role = a.role === "editor" ? "editor" : "viewer";
        const result = await call(session, "share_link", args, { targetLabel: record.name });
        return fromOutcome(session, result, ["list_library", "share_link"], {}, { record: record.name });
      }
      const listed = await read(session, "list_links", { type: record.type, id: record.id });
      if (a.action === "list" || !listed.ok) return fromOutcome(session, listed, ["list_library", "list_links"], {}, { record: record.name });
      const active = (listed.data?.links ?? []).filter((entry: any) => entry?.status === "active" && (!a.access || entry.access === a.access));
      if (!active.length) return { content: JSON.stringify({ record: record.name, error: "No active links to revoke." }), status: "error", mcpTools: ["list_library", "list_links"] };
      const staged: Extract<Call, { staged: true }>[] = [];
      for (const entry of active.slice(0, 5)) {
        const result = await call(session, "revoke_link", { link: entry.url }, { targetLabel: `${record.name} (${entry.access} link)` });
        if (result.staged) staged.push(result);
      }
      return staged.length ? stagedResult(staged, ["list_library", "list_links", "revoke_link"], { record: record.name }) : { content: JSON.stringify({ record: record.name, revoked: active.length }), status: "ok", mcpTools: ["list_library", "list_links", "revoke_link"] };
    }
  }
  return argError("links action must be share, list, open, copy, revoke or import.");
}

/** Rough tokens for a JSON payload (~3.6 chars a token for schema JSON); tests and reports use it. */
export const estimateTokens = (value: unknown) => Math.ceil((typeof value === "string" ? value : JSON.stringify(value)).length / 3.6);
