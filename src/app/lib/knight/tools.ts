// Knight's tools: 13 slim tools the model sees, mapped onto the site's MCP tools. Game mode comes
// from the player's toggle, never from the model. Every MCP call goes through the confirmation
// gate (confirm.ts): destructive ones become cards and do not run.
import { MAX_RAID_QUESTS } from "../maps/plan-kind.ts";
import type { ConfirmationCard } from "../mcp/action-policy.ts";
import { gatedCall, MemoryPendingActionStore, resolveConfirmation, type McpCaller, type PendingActionStore, type PendingResult } from "./confirm.ts";
import { LinkBook, longLinkKind, rewriteDevOrigins, URL_PATTERN } from "./links.ts";
import type { GameMode } from "./prompt.ts";

export { MemoryPendingActionStore, resolveConfirmation };
export type { McpCaller, PendingActionStore, PendingResult };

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

export const KNIGHT_TOOLS = [
  fn("get_item", "One item: flea/trader prices, best sell, flea fee, per slot, 48h change, quest and hideout needs (FIR counts), neededByYou.", {
    item: str("As the player wrote it."),
    include: { type: "array", items: oneOf(["barters", "crafts"]) },
  }, ["item"]),
  fn("price_items", "Several items with counts: per row and overall totalRUB (sell) and buyTotalRUB (cost), neededByYou. Quote totals; never add or multiply.", {
    items: { type: "array", items: { type: "object", properties: { item: str(), count: int() }, required: ["item", "count"], additionalProperties: false } },
  }, ["items"]),
  fn("build_gun", "Builds, prices and loads buyable ammo on a gun (or changes a saved build); returns stats, parts, problems, link. saveName saves it new; overwriteBuildId replaces a saved build (needs the player's confirmation).", {
    weapon: str(),
    goal: oneOf(["lowest_recoil", "best_ergonomics", "cheapest"]),
    budgetRUB: intOrNull("Total cap, e.g. 300000; null if none."),
    traderLevel: intOrNull("All traders' LL 1-4; null if none."),
    ammo: str("Only if the player named one."),
    base: str("Saved build name or build link to start from."),
    changes: { type: "array", items: { type: "object", properties: { action: oneOf(["install", "remove", "set_ammo"]), slot: str(), item: str() }, required: ["action"], additionalProperties: false }, description: "Edit base instead of optimising." },
    saveName: str(),
    overwriteBuildId: str("Saved build name or id."),
  }, ["weapon", "goal", "budgetRUB", "traderLevel"]),
  fn("weapon_and_ammo", "weapon: stats, caliber, slots. ammo: rounds that fit, with prices and the ammo page. slot: parts for one slot (mounts handled). compare: two weapons' defaults.", {
    action: oneOf(["weapon", "ammo", "slot", "compare"]),
    weapon: str(),
    other: str("compare: second weapon."),
    slot: str("scope, muzzle, stock, grip, handguard, magazine..."),
    sortBy: oneOf(["penetration", "damage", "price", "recoil", "ergonomics"]),
    traderLevel: intOrNull("Trader LL cap; null if none."),
    flea: bool("false: traders only."),
  }, ["action", "weapon"]),
  fn("map_details", "A map's extracts, transits, bosses (chance, escorts), hazards, switches. boss: that boss only; bossElsewhere names the maps it's really on. No map: list maps.", {
    map: str(),
    boss: str(),
    sections: { type: "array", items: oneOf(["extracts", "transits", "bosses", "areas", "hazards", "switches", "locks", "spawns"]) },
  }),
  fn("lookup_term", "Jargon, nicknames, callouts and bosses (FIR, Big Red, Goons) mapped to items, maps and places.", { terms: strs() }, ["terms"]),
  fn("wiki_page", "Community EFT Wiki snapshot: quest guides, boss behaviour, mechanics. Unknown titles return candidates.", { page: str(), sections: strs("Headings to read.") }, ["page"]),
  fn("quests", "list: find quests (query, trader, map, state). get: one quest's objectives, items, rewards, state. progress: level, faction, completed, available, itemsNeeded.", {
    action: oneOf(["list", "get", "progress"]),
    quest: str(),
    query: str(),
    trader: str(),
    map: str(),
    state: oneOf(["available", "locked", "completed", "failed"]),
    itemsNeeded: bool(),
  }, ["action"]),
  fn("update_quests", "Change the player's quest progress. complete and tick run (tick finds the objective itself: no lookup first); uncomplete, untick, lowering level, faction change and reset need their confirmation.", {
    action: oneOf(["complete", "uncomplete", "tick", "untick", "set_level", "set_faction", "reset"]),
    quests: strs(),
    objective: str("tick/untick: number (1 = first) or words from it."),
    level: int(),
    faction: oneOf(["USEC", "BEAR"]),
  }, ["action"]),
  fn("raid_plan", "create: a map plan; quests or openQuests makes a Raid Briefing; save keeps it in their account. read, edit (live ops), duplicate, manage (rename, delete, members). plan: name, id or link.", {
    action: oneOf(["create", "read", "edit", "duplicate", "manage"]),
    map: str(),
    name: str(),
    quests: strs(),
    openQuests: bool("create: add the player's open quests on this map (up to 12)."),
    route: strs("Place names in order."),
    save: bool(),
    plan: str(),
    ops: { type: "array", items: { type: "object", properties: { op: oneOf(EDIT_OPS), quest: str(), place: str(), near: str("Target the waypoint/note nearest this place."), title: str(), body: str(), layer: str(), name: str() }, required: ["op"], additionalProperties: false } },
    manage: oneOf(["rename", "delete", "leave", "set_role", "remove_member", "transfer", "set_allow_copy"]),
    member: str(),
    role: oneOf(["editor", "viewer"]),
    allowCopy: bool(),
  }, ["action"]),
  fn("library", "The player's saved builds, item groups and raid plans. list; save_group (new, or add/remove items); save_build (build link or weapon); delete; allow_copy. Records by name.", {
    action: oneOf(["list", "save_group", "save_build", "delete", "allow_copy"]),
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

export const KNIGHT_TOOL_NAMES = KNIGHT_TOOLS.map((tool) => tool.function.name);
export type KnightToolName = (typeof KNIGHT_TOOL_NAMES)[number];

/** Every MCP tool a Knight tool can reach (the 34 site tools plus the 5 quest tools). */
export const WRAPPED_MCP_TOOLS = [
  "get_item", "get_item_prices", "search_items", "list_weapons", "get_weapon", "get_slot_options", "get_ammo_options", "evaluate_build", "modify_build", "optimize_build", "compare_builds",
  "list_maps", "get_map_details", "lookup_term", "get_wiki_page", "get_data_status",
  "list_quests", "get_quest", "get_quest_progress", "update_quest_progress", "reset_quest_progress",
  "create_raid_plan", "read_raid_plan", "edit_raid_plan", "duplicate_raid_plan", "manage_raid_plan", "list_raid_plan_members", "join_raid_plan", "report_content",
  "list_library", "save_to_library", "delete_from_library", "set_allow_copy",
  "share_link", "list_links", "open_link", "copy_from_link", "revoke_link", "create_import_link",
] as const;

// ---------- session ----------

export interface McpCallRecord {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  staged?: boolean;
  ms: number;
  errorCode?: string;
}

export interface KnightSession {
  gameMode: GameMode;
  mcp: McpCaller;
  store: PendingActionStore;
  owner?: string;
  links: LinkBook;
  calls: McpCallRecord[];
  pending: ConfirmationCard[];
  flags: { buildReturned: boolean; wikiRan: boolean };
}

export interface SessionOptions {
  gameMode: GameMode;
  mcp: McpCaller;
  store?: PendingActionStore;
  owner?: string;
  site?: string;
}

export function createSession(options: SessionOptions): KnightSession {
  return {
    gameMode: options.gameMode,
    mcp: options.mcp,
    store: options.store ?? new MemoryPendingActionStore(),
    owner: options.owner,
    links: new LinkBook(options.site),
    calls: [],
    pending: [],
    flags: { buildReturned: false, wikiRan: false },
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

type Call = ({ staged: false } & McpOutcome) | { staged: true; pending: PendingResult; card: ConfirmationCard };

class ToolInputError extends Error {}

/** The server turned the call away before running it (its concurrency cap): safe to send again. */
const isBusy = (raw: unknown) => /service is busy/i.test(typeof raw === "string" ? raw : JSON.stringify(raw ?? "").slice(0, 400));
const BUSY_WAITS = [250, 700];

/** session.mcp, sending a call again (twice at most) when the server says it is busy. */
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
  const started = Date.now();
  try {
    const outcome = await gatedCall(busyRetry(session.mcp), tool, args, { store: session.store, owner: session.owner, ...gate });
    if (outcome.kind === "staged") {
      session.pending.push(outcome.card);
      session.calls.push({ tool, args, ok: true, staged: true, ms: Date.now() - started });
      return { staged: true, pending: outcome.pending, card: outcome.card };
    }
    const result = normalizeMcpResult(outcome.result);
    session.calls.push({ tool, args, ok: result.ok, ms: Date.now() - started, ...(result.errorCode ? { errorCode: result.errorCode } : {}) });
    return { staged: false, ...result };
  } catch (error) {
    session.calls.push({ tool, args, ok: false, ms: Date.now() - started, errorCode: "transport" });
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

export interface ToolResult {
  /** What goes back to the model, as JSON text. */
  content: string;
  status: "ok" | "error" | "arg_error" | "ambiguous" | "pending_confirmation";
  mcpTools: string[];
  pending?: PendingResult[];
  repaired?: string[];
}

const isAmbiguous = (text: string) => /could be any of|matches several|matches more than one|Use the full name/i.test(text);

function fromOutcome(session: KnightSession, outcome: McpOutcome, mcpTools: string[], shape: ShapeOptions = {}, extra: Record<string, unknown> = {}): ToolResult {
  if (outcome.ok) {
    const notes = shapeForModel(extra, session.links) as object;
    const body = outcome.data && typeof outcome.data === "object" && !Array.isArray(outcome.data) ? { ...notes, ...(shapeForModel(outcome.data, session.links, shape) as object) } : outcome.data ?? outcome.text;
    return { content: JSON.stringify(body), status: "ok", mcpTools };
  }
  const message = rewriteDevOrigins(outcome.text, session.links.site).slice(0, 1200);
  if (isAmbiguous(message)) return { content: JSON.stringify({ error: message.split("\n")[0], hint: "Ask the player which one (list the options), or pick the obvious one and say so." }), status: "ambiguous", mcpTools };
  const status = outcome.errorCode === "invalid_input" ? "arg_error" : "error";
  return { content: JSON.stringify({ error: message, ...(status === "error" ? { code: outcome.errorCode } : {}) }), status, mcpTools };
}

function stagedResult(staged: Extract<Call, { staged: true }>[], mcpTools: string[], extra: Record<string, unknown> = {}): ToolResult {
  const pending = staged.map((entry) => entry.pending);
  const body = pending.length === 1 ? { ...extra, ...pending[0] } : { ...extra, status: "pending_confirmation", changed: false, actions: pending };
  return { content: JSON.stringify(body), status: "pending_confirmation", mcpTools, pending };
}

const argError = (message: string): ToolResult => ({ content: JSON.stringify({ error: { code: "invalid_arguments", message } }), status: "arg_error", mcpTools: [] });

// ---------- argument repair ----------

/** Names with the model's second thoughts in them ("Bolts of thread or bolt? no — Bolt") -> the last clean part. */
export function cleanName(value: string, repairs: string[] = []): string {
  const parts = value
    .split(/\?\s*no\b[\s,.:—–-]*|\s[—–]\s|\b(?:wait|actually|no,?\s*just|just|use)\b[\s,.:—–-]+/i)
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
  [/scope|optic|sight(?!.*(rear|front))|red ?dot|holo/i, "mod_scope"], [/rear/i, "mod_sight_rear"], [/front/i, "mod_sight_front"],
  [/muzzle|suppress|silenc|brake|comp|flash/i, "mod_muzzle"], [/pistol ?grip/i, "mod_pistol_grip"], [/fore ?grip|vertical grip|grip/i, "mod_foregrip"],
  [/stock|buffer/i, "mod_stock"], [/hand ?guard|rail/i, "mod_handguard"], [/barrel/i, "mod_barrel"], [/mag/i, "mod_magazine"],
  [/mount/i, "mod_mount"], [/tactical|flashlight|laser/i, "mod_tactical"], [/gas/i, "mod_gas_block"], [/dust|receiver|upper/i, "mod_reciever"],
  [/charg|handle/i, "mod_charge"],
];
const slotId = (slot: string) => (/^mod_/.test(slot) ? slot : SLOT_IDS.find(([pattern]) => pattern.test(slot))?.[1]);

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
}

const LIBRARY_KEYS: Record<RecordType, string> = { build: "builds", item_group: "itemGroups", raid_plan: "raidPlans" };
const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function libraryRecords(session: KnightSession, type?: RecordType): Promise<LibraryRecord[] | McpOutcome> {
  const records: LibraryRecord[] = [];
  let offset = 0;
  for (let page = 0; page < 5; page++) {
    const result = await read(session, "list_library", { ...(type ? { type } : {}), ...(offset ? { offset } : {}) });
    if (!result.ok) return result;
    for (const kind of type ? [type] : RECORD_TYPES) {
      for (const entry of result.data?.[LIBRARY_KEYS[kind]] ?? []) {
        if (entry && typeof entry.id === "string") records.push({ type: kind, id: entry.id, name: String(entry.name ?? ""), version: typeof entry.version === "number" ? entry.version : undefined, url: entry.url });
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

/** Runs one Knight tool call. Never throws: failures come back as an error result for the model. */
export async function executeKnightTool(session: KnightSession, name: string, rawArgs: unknown): Promise<ToolResult> {
  const repairs: string[] = [];
  let args: any = typeof rawArgs === "string" ? parseJson(rawArgs) ?? {} : rawArgs;
  args = session.links.resolveArgs(args && typeof args === "object" && !Array.isArray(args) ? args : {});
  try {
    const result = await runTool(session, name, args, repairs);
    if (repairs.length) result.repaired = repairs;
    return result;
  } catch (error) {
    if (error instanceof ToolInputError) return argError(error.message);
    return { content: JSON.stringify({ error: error instanceof Error ? error.message : String(error), code: "tool_error" }), status: "error", mcpTools: [] };
  }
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
        if (result.ok) return fromOutcome(session, result, ["get_item"], {}, { note: `No item is called "${item}"; showing ${guess}. Say what was assumed.` });
      }
      return fromOutcome(session, result, ["get_item"]);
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
      return fromOutcome(session, result, ["get_item_prices"], {}, {
        ...(assumed.length ? { note: `Assumed ${assumed.join("; ")}. Tell the player.` } : {}),
        ...(unmatched ? { hint: "Some names didn't match: ask the player, or retry with a candidate's full name." } : {}),
      });
    }

    case "build_gun":
      return buildGun(session, a, repairs);

    case "weapon_and_ammo":
      return weaponAndAmmo(session, a, repairs);

    case "map_details": {
      const map = text(a.map, repairs);
      if (!map) return fromOutcome(session, await read(session, "list_maps", {}), ["list_maps"]);
      const boss = text(a.boss, repairs);
      const sections = list(a.sections);
      const args: Record<string, unknown> = { map, gameMode, ...(boss ? { boss } : {}) };
      if (sections.length) args.sections = sections;
      else if (boss) args.sections = ["bosses"];
      return fromOutcome(session, await read(session, "get_map_details", args), ["get_map_details"], { maxArray: 30 });
    }

    case "lookup_term": {
      const terms = list(a.terms).length ? list(a.terms) : list(a.term);
      if (!terms.length) return argError("lookup_term needs terms.");
      return fromOutcome(session, await read(session, "lookup_term", { terms }), ["lookup_term"]);
    }

    case "wiki_page": {
      const page = text(a.page, repairs);
      if (!page) return argError("wiki_page needs page.");
      const sections = list(a.sections);
      const result = await read(session, "get_wiki_page", { page, ...(sections.length ? { sections } : {}) });
      if (result.ok) session.flags.wikiRan = true;
      return fromOutcome(session, result, ["get_wiki_page"], { maxString: 5000 });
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
      return fromOutcome(session, await read(session, "get_data_status", { gameMode }), ["get_data_status"]);
  }
  return argError(`No tool named ${name}. Tools: ${KNIGHT_TOOL_NAMES.join(", ")}.`);
}

// ---------- build_gun ----------

/** The build's loaded round: the server reports {loaded: name | null, ...}; older results a plain name or null. */
const ammoLoaded = (ammo: unknown) => (ammo && typeof ammo === "object" && "loaded" in ammo ? !!(ammo as { loaded: unknown }).loaded : !!ammo);

const GOALS: Record<string, string> = { lowest_recoil: "recoil", best_ergonomics: "ergonomics", cheapest: "cost", recoil: "recoil", ergonomics: "ergonomics", cost: "cost" };

async function buildGun(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const weapon = text(a.weapon, repairs);
  const baseRef = text(a.base, repairs);
  if (!weapon && !baseRef) return argError("build_gun needs weapon.");
  const sources = priceSources(a);
  const mcpTools: string[] = [];
  let build: Record<string, unknown>;
  if (baseRef) {
    const input = await buildInput(session, baseRef);
    if (isResult(input)) return input;
    build = input;
  } else build = { weapon, preset: "default" };

  const changes = Array.isArray(a.changes) ? a.changes : [];
  let result: McpOutcome;
  if (changes.length) {
    const mapped = changes.map((change: any) => {
      const slot = text(change?.slot);
      const id = slot ? slotId(slot) : undefined;
      if (change?.action !== "set_ammo" && slot && !id) throw new ToolInputError(`Unknown slot "${slot}".`);
      return { action: change?.action, ...(id ? { slotPath: [id] } : {}), ...(text(change?.item) ? { item: text(change.item) } : {}) };
    });
    result = await read(session, "modify_build", { build, changes: mapped, gameMode, ...sources });
    mcpTools.push("modify_build");
  } else {
    const goal = GOALS[a.goal] ?? "recoil";
    if (!GOALS[a.goal]) repairs.push(`goal "${a.goal}" -> recoil`);
    const args: Record<string, unknown> = { build, goal, gameMode, ...sources };
    if (Number.isInteger(a.budgetRUB) && a.budgetRUB > 0) args.budgetRUB = a.budgetRUB;
    result = await read(session, "optimize_build", args);
    if (!result.ok && /preset/i.test(result.text) && !isAmbiguous(result.text) && build.preset) {
      args.build = { weapon };
      result = await read(session, "optimize_build", args);
    }
    mcpTools.push("optimize_build");
  }
  if (!result.ok) return fromOutcome(session, result, mcpTools);

  // Ammo: the round the player named, else the best buyable one at their levels.
  let link: string = result.data?.shareLink;
  let ammoNote: string | undefined;
  const named = text(a.ammo, repairs);
  const caliberOnly = named && /^\d+(\.\d+)?\s*x\s*\d+/i.test(named) && !/\s[A-Za-z]/.test(named.replace(/^\S+/, ""));
  let ammoName: string | undefined = named && !caliberOnly ? named : undefined;
  if (!ammoName && link && !ammoLoaded(result.data?.ammo)) {
    const options = await read(session, "get_ammo_options", { build: { shareLink: link }, buyableOnly: true, sortBy: "penetration", limit: 1, gameMode, ...sources });
    mcpTools.push("get_ammo_options");
    ammoName = options.ok ? options.data?.ammo?.[0]?.name : undefined;
    if (!ammoName) ammoNote = "No buyable ammo at these trader levels.";
  }
  if (ammoName && link) {
    const loaded = await read(session, "modify_build", { build: { shareLink: link }, changes: [{ action: "set_ammo", item: ammoName }], gameMode, ...sources });
    mcpTools.push("modify_build");
    if (loaded.ok) {
      result = loaded;
      link = loaded.data?.shareLink ?? link;
    } else ammoNote = `Couldn't load ${ammoName}.`;
  }
  const extra: Record<string, unknown> = {};
  if (ammoNote) extra.ammoNote = ammoNote;
  const cost = result.data?.stats?.costRUB;
  if (Number.isInteger(a.budgetRUB) && a.budgetRUB > 0 && typeof cost === "number") {
    extra.budgetRUB = a.budgetRUB;
    if (typeof result.data?.budgetLeftRUB !== "number") extra.budgetLeftRUB = Math.max(0, a.budgetRUB - cost);
    extra.overBudgetRUB = Math.max(0, cost - a.budgetRUB);
  }
  session.flags.buildReturned = true;

  const saveName = text(a.saveName);
  if (saveName && link) {
    const saved = await call(session, "save_to_library", { type: "build", build: { shareLink: link }, name: saveName, gameMode });
    mcpTools.push("save_to_library");
    if (!saved.staged) extra.saved = saved.ok ? { name: saveName, url: saved.data?.url } : { error: saved.text.slice(0, 300) };
  }
  const overwrite = text(a.overwriteBuildId);
  const staged: Extract<Call, { staged: true }>[] = [];
  if (overwrite && link) {
    const record = await findRecord(session, overwrite, "build");
    if (isResult(record)) extra.overwrite = JSON.parse(record.content);
    else {
      const finalChange = ammoName ? { action: "set_ammo", item: ammoName } : { action: "fill_required" };
      const gated = await call(session, "modify_build", { build: { shareLink: link }, changes: [finalChange], saveTo: { id: record.id, ...(record.version !== undefined ? { baseVersion: record.version } : {}) }, gameMode, ...sources }, { targetLabel: record.name });
      mcpTools.push("modify_build");
      if (gated.staged) staged.push(gated);
      else extra.overwrite = gated.ok ? "done" : { error: gated.text.slice(0, 300) };
    }
  }
  const shaped = fromOutcome(session, result, mcpTools, {}, extra);
  if (!staged.length) return shaped;
  const body = { ...JSON.parse(shaped.content), overwrite: staged[0].pending };
  return { content: JSON.stringify(body), status: "pending_confirmation", mcpTools, pending: staged.map((entry) => entry.pending) };
}

// ---------- weapon_and_ammo ----------

async function weaponAndAmmo(session: KnightSession, a: any, repairs: string[]): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const weapon = text(a.weapon, repairs);
  if (!weapon) return argError("weapon_and_ammo needs weapon.");
  const sources = priceSources(a);
  switch (a.action) {
    case "weapon":
      return fromOutcome(session, await read(session, "get_weapon", { weapon, gameMode }), ["get_weapon"]);
    case "ammo": {
      const sortBy = ["penetration", "damage", "price", "recoil"].includes(a.sortBy) ? a.sortBy : "penetration";
      const buyableOnly = Object.keys(sources).length > 0;
      return fromOutcome(session, await read(session, "get_ammo_options", { build: { weapon }, sortBy, buyableOnly, limit: 12, gameMode, ...sources }), ["get_ammo_options"]);
    }
    case "compare": {
      const other = text(a.other, repairs);
      if (!other) return argError("compare needs other.");
      return fromOutcome(session, await read(session, "compare_builds", { left: { weapon, preset: "default" }, right: { weapon: other, preset: "default" }, gameMode, ...sources }), ["compare_builds"]);
    }
    case "slot":
      return slotOptions(session, weapon, String(a.slot ?? ""), a, sources);
  }
  return argError("weapon_and_ammo action must be weapon, ammo, slot or compare.");
}

/** Parts for one slot; a slot that hangs off an empty mount gets the cheapest mount installed first (up to 3 deep). */
async function slotOptions(session: KnightSession, weapon: string, slot: string, a: any, sources: Record<string, unknown>): Promise<ToolResult> {
  const gameMode = session.gameMode;
  const id = slotId(slot);
  if (!id) return argError(`Unknown slot "${slot}". Use: scope, muzzle, stock, pistol grip, foregrip, handguard, barrel, magazine, mount, tactical, rear sight, front sight, gas block, dust cover, charging handle.`);
  const sortBy = ["ergonomics", "recoil", "price", "name"].includes(a.sortBy) ? a.sortBy : "ergonomics";
  const extra = { gameMode, limit: 15, sortBy, buyableOnly: false, ...sources };
  const tools = ["get_slot_options"];
  const options = async (build: Record<string, unknown>) => {
    let result = await read(session, "get_slot_options", { build, slotPath: [id], ...extra });
    if (!result.ok && /matches several slots/.test(result.text)) {
      const path = /slotPath (\[[^\]]+\])/.exec(result.text)?.[1];
      if (path) result = await read(session, "get_slot_options", { build, slotPath: JSON.parse(path), ...extra });
    }
    return result;
  };
  let current: Record<string, unknown> = { weapon, preset: "default" };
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
      return fromOutcome(session, await read(session, "get_quest_progress", { gameMode, includeItemsNeeded: a.itemsNeeded === true }), ["get_quest_progress"]);
    case "get": {
      const quest = text(a.quest, repairs) ?? text(a.query, repairs);
      if (!quest) return argError("quests get needs quest.");
      return fromOutcome(session, await read(session, "get_quest", { quest, gameMode }), ["get_quest"], { maxArray: 30 });
    }
    case "list": {
      const args: Record<string, unknown> = { gameMode, limit: 25 };
      for (const key of ["query", "trader", "map"] as const) if (text(a[key])) args[key] = text(a[key]);
      if (["available", "locked", "completed", "failed"].includes(a.state)) args.state = a.state;
      if (a.kappa === true) args.kappa = true;
      return fromOutcome(session, await read(session, "list_quests", args), ["list_quests"], { maxArray: 25, drop: ["url", "kappa", "minLevel"] });
    }
  }
  return argError("quests action must be list, get or progress.");
}

const QUEST_ACTIONS: Record<string, string> = { complete: "complete", uncomplete: "uncomplete", tick: "tick_objective", untick: "untick_objective", tick_objective: "tick_objective", untick_objective: "untick_objective" };
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 };

/** An objective by number ("1", "first"), words from its description, or the next one to (un)tick. */
function pickObjective(objectives: { id: string; description?: string; done?: boolean }[], ref: string | undefined, ticking: boolean) {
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
      return result.staged ? stagedResult([result], ["reset_quest_progress"]) : fromOutcome(session, result, ["reset_quest_progress"]);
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

function editOp(op: any): Record<string, unknown> {
  const kind = String(op?.op ?? "");
  const place = text(op?.place);
  const near = text(op?.near) ?? (kind.startsWith("move_") || kind.startsWith("delete_") || kind.startsWith("set_note") ? place : undefined);
  const out: Record<string, unknown> = { op: kind };
  if (kind === "add_waypoint" || kind === "add_note") {
    if (place) out.at = { place };
  } else if (kind.startsWith("move_")) {
    if (near) out.target = { nearest: near };
    if (place && place !== near) out.to = { place };
  } else if (kind === "delete_drawing") {
    if (text(op?.near)) out.id = text(op?.near);
  } else if (near) out.target = { nearest: near };
  for (const key of ["quest", "title", "body", "layer", "name"]) if (text(op?.[key])) out[key] = text(op[key]);
  return out;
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
      if (route.length) args.route = route;
      if (questNames.length) args.quests = questNames;
      const result = await call(session, "create_raid_plan", args);
      tools.push("create_raid_plan");
      if (result.staged) return stagedResult([result], tools);
      // A saved plan's own page is the link to give (as the {{plan_link_N}} the guide tells the
      // model to paste); the payload link is a frozen copy of it.
      const key = result.ok && result.data?.planId ? (typeof result.data.planUrl === "string" ? "planUrl" : typeof result.data.url === "string" ? "url" : null) : null;
      if (!key) return fromOutcome(session, result, tools, {}, extra);
      const placeholder = session.links.placeholder("plan", rewriteDevOrigins(result.data[key], session.links.site));
      return fromOutcome(session, { ...result, data: { ...result.data, [key]: placeholder } }, tools, { drop: ["shareLink"] }, extra);
    }
    case "read": {
      if (!planName) return argError("raid_plan read needs plan.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      return fromOutcome(session, await read(session, "read_raid_plan", { link: ref.plan, gameMode }), ["read_raid_plan"]);
    }
    case "edit": {
      if (!planName) return argError("raid_plan edit needs plan.");
      const ops = (Array.isArray(a.ops) ? a.ops : []).map(editOp).filter((op: Record<string, unknown>) => op.op);
      if (!ops.length) return argError("raid_plan edit needs ops.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      const result = await call(session, "edit_raid_plan", { plan: ref.plan, ops, gameMode }, ref.name ? { targetLabel: ref.name } : {});
      return result.staged ? stagedResult([result], ["edit_raid_plan"]) : fromOutcome(session, result, ["edit_raid_plan"]);
    }
    case "duplicate": {
      if (!planName) return argError("raid_plan duplicate needs plan.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      const result = await call(session, "duplicate_raid_plan", { plan: ref.plan, ...(text(a.name) ? { name: text(a.name) } : {}) });
      return result.staged ? stagedResult([result], ["duplicate_raid_plan"]) : fromOutcome(session, result, ["duplicate_raid_plan"]);
    }
    case "manage": {
      if (!planName || !a.manage) return argError("raid_plan manage needs plan and manage.");
      const ref = await planRef(session, planName);
      if (isResult(ref)) return ref;
      const args: Record<string, unknown> = { plan: ref.plan, action: a.manage };
      for (const key of ["name", "member", "role"]) if (text(a[key])) args[key] = text(a[key]);
      if (typeof a.allowCopy === "boolean") args.allowCopy = a.allowCopy;
      const result = await call(session, "manage_raid_plan", args, ref.name ? { targetLabel: ref.name } : {});
      return result.staged ? stagedResult([result], ["manage_raid_plan"]) : fromOutcome(session, result, ["manage_raid_plan"]);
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
      return fromOutcome(session, await read(session, "list_library", type ? { type } : {}), ["list_library"], { maxArray: 40 });
    case "save_group": {
      if (!name) return argError("save_group needs name.");
      const items = list(a.items), add = list(a.add), remove = list(a.remove);
      const existing = await findRecord(session, name, "item_group");
      if (isResult(existing)) {
        if (existing.status === "ambiguous") return existing;
        if (!items.length && !add.length) return argError(`No item group called "${name}" yet: give items to create it.`);
        const result = await call(session, "save_to_library", { type: "item_group", name, items: [...items, ...add], gameMode });
        return result.staged ? stagedResult([result], ["list_library", "save_to_library"]) : fromOutcome(session, result, ["list_library", "save_to_library"], {}, { created: name });
      }
      if (!items.length && !add.length && !remove.length) return argError("save_group needs items, add or remove.");
      const args: Record<string, unknown> = { type: "item_group", id: existing.id, ...(existing.version !== undefined ? { baseVersion: existing.version } : {}), gameMode };
      if (items.length) args.items = items;
      if (add.length) args.add = add;
      if (remove.length) args.remove = remove;
      const result = await call(session, "save_to_library", args, { targetLabel: existing.name });
      return result.staged ? stagedResult([result], ["list_library", "save_to_library"]) : fromOutcome(session, result, ["list_library", "save_to_library"], {}, { updated: existing.name });
    }
    case "save_build": {
      const ref = text(a.build) ?? text(a.weapon);
      if (!ref) return argError("save_build needs build (a link) or a weapon.");
      const build = isLink(ref) ? { shareLink: ref } : { weapon: ref, preset: "default" };
      const result = await call(session, "save_to_library", { type: "build", build, ...(name ? { name } : {}), gameMode });
      return result.staged ? stagedResult([result], ["save_to_library"]) : fromOutcome(session, result, ["save_to_library"], {}, { saved: name ?? "build" });
    }
    case "delete": {
      if (!name) return argError("delete needs name.");
      const record = await findRecord(session, name, type);
      if (isResult(record)) return record;
      const args: Record<string, unknown> = { type: record.type, id: record.id };
      if (record.type !== "raid_plan" && record.version !== undefined) args.baseVersion = record.version;
      const result = await call(session, "delete_from_library", args, { targetLabel: record.name });
      return result.staged ? stagedResult([result], ["list_library", "delete_from_library"]) : fromOutcome(session, result, ["list_library", "delete_from_library"]);
    }
    case "allow_copy": {
      if (!name || typeof a.allowCopy !== "boolean") return argError("allow_copy needs name and allowCopy.");
      const record = await findRecord(session, name, type);
      if (isResult(record)) return record;
      const [tool, args] = record.type === "raid_plan" ? ["manage_raid_plan", { plan: record.id, action: "set_allow_copy", allowCopy: a.allowCopy }] : ["set_allow_copy", { type: record.type, id: record.id, allowCopy: a.allowCopy }];
      const result = await call(session, tool as string, args as Record<string, unknown>, { targetLabel: record.name });
      return result.staged ? stagedResult([result], ["list_library", tool as string]) : fromOutcome(session, result, ["list_library", tool as string]);
    }
  }
  return argError("library action must be list, save_group, save_build, delete or allow_copy.");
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
      return fromOutcome(session, await read(session, "open_link", { link, gameMode }), ["open_link"]);
    case "copy": {
      if (!link) return argError("copy needs link.");
      const result = await call(session, "copy_from_link", { link, ...(name ? { name } : {}) });
      return result.staged ? stagedResult([result], ["copy_from_link"]) : fromOutcome(session, result, ["copy_from_link"]);
    }
    case "import": {
      const items = list(a.items);
      const builds = list(a.builds).map((entry) => (isLink(entry) ? { shareLink: entry } : { weapon: entry, preset: "default" }));
      const plans = link && /#p=|\/share\//.test(link) ? [{ link }] : [];
      if (!items.length && !builds.length && !plans.length) return argError("import needs items (with name), builds or a plan link.");
      const args: Record<string, unknown> = { itemGroups: items.length ? [{ name: name ?? "Item group", items }] : [], builds, raidPlans: plans, gameMode };
      return fromOutcome(session, await read(session, "create_import_link", args), ["create_import_link"]);
    }
    case "share":
    case "list":
    case "revoke": {
      if (a.action === "revoke" && link) {
        const result = await call(session, "revoke_link", { link }, name ? { targetLabel: name } : {});
        return result.staged ? stagedResult([result], ["revoke_link"]) : fromOutcome(session, result, ["revoke_link"]);
      }
      if (!name) return argError(`${a.action} needs name (or link).`);
      const record = await findRecord(session, name, type);
      if (isResult(record)) return record;
      if (a.action === "share") {
        const access = ["view", "copy", "invite"].includes(a.access) ? a.access : "view";
        const args: Record<string, unknown> = { type: record.type, id: record.id, access };
        if (access === "invite") args.role = a.role === "editor" ? "editor" : "viewer";
        const result = await call(session, "share_link", args, { targetLabel: record.name });
        return result.staged ? stagedResult([result], ["list_library", "share_link"]) : fromOutcome(session, result, ["list_library", "share_link"], {}, { record: record.name });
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
