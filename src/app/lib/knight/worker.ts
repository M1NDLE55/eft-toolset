// Knight in the Worker: the MCP tools called in process (no HTTP round trip), staged actions kept
// in the user's Durable Object, and the chat session saved there between requests.
import type { CallToolResult } from "@modelcontextprotocol/server";
import { clientIp } from "@/app/lib/api/rate-limit";
import { getFleaUnlockLevel, getGunPartLookup, getItemCatalog, releaseOperationSlot, tryAcquireOperationSlot } from "@/app/lib/api/tarkov-server";
import type { CatalogEntry } from "@/app/lib/cache/types";
import { userObject } from "@/app/lib/durable/access";
import { sha256Hex } from "@/app/lib/sharing/sha256";
import type { DurableBindings, Remote } from "@/app/lib/durable/access";
import type { UserDO } from "@/app/lib/durable/user-do";
import type { KnightActionRow, KnightLimits } from "@/app/lib/durable/user-store";
import type { ConfirmationCard } from "@/app/lib/mcp/action-policy";
import { chargeMcpBudget } from "@/app/lib/mcp/budget";
import { MCP_TOOL_DEADLINE_MS, signalWithDeadline, type ToolContext } from "@/app/lib/mcp/context";
import { createEftMcpServer } from "@/app/lib/mcp/server";
import { callListedTool } from "@/app/lib/mcp/tool-list";
import { readAccountQuestProgress } from "@/app/lib/quests/account-progress";
import { SITE_ORIGIN } from "@/app/lib/site";
import { requestCountry, requestIdentity } from "@/app/lib/usage/record";
import type { GameMode } from "@/components/game-mode/mode";
import { KNIGHT_IDLE_RESET_MS, type KnightCardStatus, type KnightPublicCard } from "./api-types.ts";
import type { McpCaller, PendingAction, PendingActionStore, PendingStatus } from "./confirm.ts";
import type { ChatMessage, PlayerContext, PlayerMode } from "./prompt.ts";
import { createSession, type BuildConstraints, type KnightSession } from "./tools.ts";
import type { KnightAssetLookup } from "./visuals.ts";

// ---------- settings ----------

const DEFAULT_RATE_PER_MIN = 10;
const DEFAULT_DAILY_LIMIT = 100;

function positiveNumber(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** The OpenRouter key (a secret); Knight is off without it. */
export function knightApiKey(): string | undefined {
  return process.env.OPENROUTER_API_KEY?.trim() || undefined;
}

/** Chat turns per user: KNIGHT_RATE_PER_MIN a minute and KNIGHT_DAILY_LIMIT a UTC day. */
export function knightLimits(): KnightLimits {
  return {
    perMin: positiveNumber("KNIGHT_RATE_PER_MIN", DEFAULT_RATE_PER_MIN),
    daily: Math.floor(positiveNumber("KNIGHT_DAILY_LIMIT", DEFAULT_DAILY_LIMIT)),
  };
}

// Reserved object names outside the account namespace. Never fall back to isolate memory.
// Keep shared charges even on provider failure so failures cannot fund unlimited retries.
export async function chargeSharedKnight(request: Request, env: DurableBindings) {
  const ip = clientIp(request) ?? "unknown";
  let network = ip;
  if (ip.includes(":")) {
    // Normalize compressed IPv6 before grouping temporary addresses by /64.
    try {
      const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
      const [left, right] = address.split("::");
      const head = left ? left.split(":") : [];
      const tail = right ? right.split(":") : [];
      network = [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail].slice(0, 4).join(":");
    } catch {
      network = "unknown";
    }
  }
  for (const [key, perMin, daily] of [
    [`network:${sha256Hex(network)}`, 20, positiveNumber("KNIGHT_NETWORK_DAILY_LIMIT", 200)],
    ["global", 1200, positiveNumber("KNIGHT_GLOBAL_DAILY_LIMIT", 50000)],
  ] as const) {
    const charge = await userObject(env, `knight:${key}`).chargeSharedKnight({ perMin, daily: Math.floor(daily) });
    if (!charge.allowed) return charge.quota.retryAfterSec ?? 60;
  }
  return 0;
}

/** Links in results point at the canonical site in production, at the dev server's own origin locally. */
export function knightOrigin(request: Request) {
  return process.env.NODE_ENV === "production" ? SITE_ORIGIN : new URL(request.url).origin;
}

// ---------- the in-process MCP caller ----------

function toolErrorResult(message: string, error: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: `${message}\n${JSON.stringify(error)}` }], isError: true };
}

/**
 * Runs the site's MCP tools in this isolate, as the signed-in user, with the same validation as
 * /api/mcp (callListedTool). Each call pays the user's MCP budget, so Knight can't go past what
 * their own MCP clients may use, and takes one of the isolate's operation slots.
 */
export function inProcessMcp(request: Request, userId: string): McpCaller {
  const origin = knightOrigin(request);
  return async (toolName, args) => {
    const budget = await chargeMcpBudget({ kind: "user", subject: userId }, 1);
    if (!budget.allowed) {
      return toolErrorResult("Too many requests.", { code: "rate_limited", retryable: true, retryAfterSeconds: budget.retryAfterSeconds });
    }
    if (!tryAcquireOperationSlot()) return toolErrorResult("The service is busy. Try again shortly.", { code: "busy", retryable: true, retryAfterSeconds: 1 });
    try {
      const context: ToolContext = {
        origin,
        signal: signalWithDeadline(request.signal, MCP_TOOL_DEADLINE_MS),
        requestId: crypto.randomUUID().slice(0, 8),
        userId,
        client: "Knight",
        usage: { country: requestCountry(request), identity: requestIdentity(request, clientIp(request), userId) },
      };
      return await callListedTool(createEftMcpServer(context), toolName, args);
    } finally {
      releaseOperationSlot();
    }
  };
}

// ---------- pictures for the page's cards ----------

interface ImageIndex {
  catalog: readonly CatalogEntry[];
  byId: Map<string, string>;
  byName: Map<string, string>;
}

const ASSET_ORIGIN = "https://assets.tarkov.dev/";
const imageIndexes = new Map<GameMode, ImageIndex>();
const nameKey = (value: string) => value.trim().toLowerCase();

/** Item pictures by id and by name (full or short), rebuilt only when the catalog itself changes. */
/** The level the mode's flea market opens at, from its data; null when it can't be read. */
export function fleaUnlockLevel(gameMode: GameMode): Promise<number | null> {
  return getFleaUnlockLevel(gameMode).catch(() => null);
}

async function imageIndex(gameMode: GameMode): Promise<ImageIndex> {
  const catalog = await getItemCatalog(gameMode);
  const cached = imageIndexes.get(gameMode);
  if (cached?.catalog === catalog) return cached;
  const byId = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const [id, name, shortName, file] of catalog) {
    // The catalog keeps the asset's file name ("" for the usual grid image, null for none).
    if (file === null) continue;
    const image = /^https:\/\//.test(file) ? file : `${ASSET_ORIGIN}${file || `${id}-grid-image.webp`}`;
    byId.set(id, image);
    if (!byName.has(nameKey(name))) byName.set(nameKey(name), image);
    if (shortName && !byName.has(nameKey(shortName))) byName.set(nameKey(shortName), image);
  }
  const index = { catalog, byId, byName };
  imageIndexes.set(gameMode, index);
  return index;
}

/**
 * Pictures for Knight's cards from the item catalog and gun part lookup the tools already loaded in
 * this isolate (both are memoized there): no MCP call, no budget charge.
 */
export function cachedAssetLookup(): KnightAssetLookup {
  return {
    async itemImage(ref, gameMode) {
      const index = await imageIndex(gameMode);
      return (ref.id ? index.byId.get(ref.id) : undefined) ?? (ref.name ? index.byName.get(nameKey(ref.name)) : undefined);
    },
    async partImage(id, gameMode) {
      const part = (await getGunPartLookup(gameMode)).get(id);
      return part?.gridImageLink ?? (await imageIndex(gameMode)).byId.get(id);
    },
  };
}

// ---------- staged actions in the user's Durable Object ----------

/**
 * Staged actions kept in the user's UserDO, so a card staged in one request can be accepted in
 * another. Settling is one conditional UPDATE there: a double click, or two tabs, run it once.
 */
export class DurablePendingActionStore implements PendingActionStore {
  constructor(
    private readonly user: Remote<UserDO>,
    private readonly owner: string
  ) {}

  async put(action: PendingAction) {
    const { args: _args, ...card } = action.card;
    await this.user.knightActionPut({
      actionId: action.card.actionId,
      toolName: action.toolName,
      args: action.args,
      card,
      status: action.status,
      owner: action.owner ?? this.owner,
      createdAt: action.createdAt,
    });
  }

  async get(actionId: string) {
    const row = await this.user.knightActionGet(actionId);
    return row ? pendingFromRow(row) : undefined;
  }

  async settle(actionId: string, status: Exclude<PendingStatus, "pending">) {
    return this.user.knightActionSettle(actionId, status, this.owner);
  }

  async list() {
    return (await this.user.knightActionList(this.owner)).map(pendingFromRow);
  }
}

function pendingFromRow(row: KnightActionRow): PendingAction {
  const card = { ...(row.card as Omit<ConfirmationCard, "args">), actionId: row.actionId, toolName: row.toolName, args: row.args } as ConfirmationCard;
  return { card, toolName: row.toolName, args: row.args, status: row.status, createdAt: row.createdAt, owner: row.owner };
}

/** A card as the browser sees it: the card's words and status, never the call's arguments. */
export function publicCard(card: Omit<ConfirmationCard, "args"> & { args?: unknown }, status: KnightCardStatus = "pending", resolutionSummary?: string): KnightPublicCard {
  return {
    actionId: card.actionId,
    toolName: card.toolName,
    title: card.title,
    summary: card.summary,
    impact: card.impact,
    severity: card.severity,
    ...(card.targetLabel ? { targetLabel: card.targetLabel } : {}),
    status,
    ...(resolutionSummary ? { resolutionSummary } : {}),
  };
}

// ---------- the player ----------

const PLAYER_MODES: Record<GameMode, PlayerMode> = { regular: "PvP", pve: "PvE", "pvp-season": "Seasonal PvP" };

export interface PlayerSummary {
  gameMode: GameMode;
  level: number | null;
  faction: string | null;
}

/** The mode from the site's toggle, and the level and faction the account's quest progress keeps. */
export async function readPlayer(env: Pick<DurableBindings, "USER">, userId: string, gameMode: GameMode): Promise<{ context: PlayerContext; summary: PlayerSummary }> {
  let level: number | null = null;
  let faction: string | null = null;
  try {
    const { progress } = await readAccountQuestProgress(env, userId, gameMode);
    level = progress.level ?? null;
    faction = progress.faction ?? null;
  } catch (error) {
    // Knight still answers without them; the prompt says "not set".
    console.error("Knight couldn't read quest progress", error);
  }
  return { context: { mode: PLAYER_MODES[gameMode], level, faction, signedIn: true }, summary: { gameMode, level, faction } };
}

// ---------- the saved session ----------

/** The session's links, kept in the thread row with the model's context. */
export interface StoredLinks {
  /** Placeholders in the order they were handed out, e.g. ["{{build_link_1}}", url]. */
  placeholders: [string, string][];
  trusted: string[];
}

/** The model's side of the chat, kept in the thread row; the page's log is in knight_messages. */
export interface StoredKnight {
  messages: ChatMessage[];
  links: StoredLinks;
  flags: KnightSession["flags"];
  /** The last build's link, for follow-up edits ("make it suppressed") in a later turn. */
  lastBuildLink?: string;
  lastBuildWeapon?: string;
  /** That build's flea, trader cap, budget and goal, which a follow-up edit keeps. */
  lastBuildConstraints?: BuildConstraints;
  /** When the thread was last saved (set by the store). */
  updatedAt?: number;
}

/**
 * After this long without a turn, the next one starts the model's context afresh: no earlier
 * messages, link placeholders or trusted links. The page's log is kept as it is.
 */
export { KNIGHT_IDLE_RESET_MS };

/** The model's context is kept to this many messages and bytes. */
export const CONTEXT_MAX_MESSAGES = 20;
export const CONTEXT_MAX_BYTES = 64 * 1024;
/**
 * Trimming goes below the limits (to these), whole turns at a time, so the kept history then stays
 * byte-identical for several turns and the provider's prefix cache keeps hitting.
 */
const CONTEXT_TRIM_MESSAGES = 12;
const CONTEXT_TRIM_BYTES = 48 * 1024;

const bytes = (messages: readonly ChatMessage[]) => new TextEncoder().encode(JSON.stringify(messages)).length;

const OLD_TOOL_STUB = JSON.stringify({ ok: true, note: "earlier tool result omitted" });

/**
 * The context the next turn starts from. Earlier turns replace bulky tool payloads with a tiny stub
 * while keeping the tool_calls themselves, so the model still sees tool-use examples in history
 * instead of imitating tool-free replies from memory. Whole turns are dropped from the front while
 * over 20 messages or 64 KB. Always starts at a player message.
 */
export function trimContext(messages: readonly ChatMessage[]): ChatMessage[] {
  const chat = messages.filter((message) => message.role !== "system");
  const firstUser = chat.findIndex((message) => message.role === "user");
  if (firstUser === -1) return [];
  const lastUser = chat.findLastIndex((message) => message.role === "user");
  for (let i = firstUser; i < lastUser; i++) {
    const message = chat[i];
    if (message.role === "tool") chat[i] = { role: "tool", tool_call_id: message.tool_call_id, content: OLD_TOOL_STUB };
  }
  let kept = chat.slice(firstUser);
  if (kept.length <= CONTEXT_MAX_MESSAGES && bytes(kept) <= CONTEXT_MAX_BYTES) return kept;
  // Over a limit: drop the oldest turns until under the lower marks (the latest turn always stays).
  while (kept.length > CONTEXT_TRIM_MESSAGES || bytes(kept) > CONTEXT_TRIM_BYTES) {
    const next = kept.findIndex((message, index) => index > 0 && message.role === "user");
    if (next < 0) break;
    kept = kept.slice(next);
  }
  return kept;
}

/** Whether a saved session has gone idle long enough that the next turn starts a fresh context. */
export function isIdle(stored: Partial<StoredKnight> | null, now = Date.now()) {
  return typeof stored?.updatedAt === "number" && stored.updatedAt < now - KNIGHT_IDLE_RESET_MS;
}

/**
 * A session that picks up where the saved one left off: the same placeholders resolve to the same
 * links. A session idle for KNIGHT_IDLE_RESET_MS or more starts fresh instead.
 */
export function restoreSession(
  saved: Partial<StoredKnight> | null,
  options: {
    gameMode: GameMode;
    mcp: McpCaller;
    store: PendingActionStore;
    owner: string;
    site?: string;
    assets?: KnightAssetLookup;
    now?: number;
    /** From readPlayer: build_gun defaults flea and trader levels from these. */
    player?: Pick<PlayerSummary, "level" | "faction">;
    /** The level the mode's flea opens at (fleaUnlockLevel). */
    fleaUnlockLevel?: number | null;
  }
): { session: KnightSession; messages: ChatMessage[]; idleReset: boolean } {
  const { now, player, fleaUnlockLevel, ...sessionOptions } = options;
  const idleReset = isIdle(saved, now);
  const stored = idleReset ? null : saved;
  const session = createSession({ ...sessionOptions, site: options.site ?? SITE_ORIGIN, playerLevel: player?.level ?? null, playerFaction: player?.faction ?? null, fleaUnlockLevel: fleaUnlockLevel ?? null });
  const latestBuild = session.links.restore(stored?.links?.placeholders, stored?.links?.trusted);
  session.flags = { buildReturned: stored?.flags?.buildReturned === true, wikiRan: stored?.flags?.wikiRan === true };
  // The last build, so "make it suppressed" next turn edits it: as saved, else the newest build link handed out.
  const lastBuild = typeof stored?.lastBuildLink === "string" ? stored.lastBuildLink : latestBuild;
  if (lastBuild) {
    session.lastBuildLink = lastBuild;
    if (typeof stored?.lastBuildWeapon === "string" && stored.lastBuildLink === lastBuild) session.lastBuildWeapon = stored.lastBuildWeapon;
    const constraints = stored?.lastBuildLink === lastBuild ? buildConstraints(stored?.lastBuildConstraints) : undefined;
    if (constraints) session.lastBuildConstraints = constraints;
  }
  return {
    session,
    messages: Array.isArray(stored?.messages) ? trimContext(stored.messages) : [],
    idleReset,
  };
}

/** optimize_build's goals, as a saved build's constraints name them. */
const BUILD_GOALS = new Set(["balanced", "recoil", "ergonomics", "cost"]);

/** Saved build constraints, keeping only well-formed fields (older threads have none). */
function buildConstraints(value: unknown): BuildConstraints | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const out: BuildConstraints = {};
  if (typeof raw.flea === "boolean") out.flea = raw.flea;
  if (raw.traderLevel === null || (Number.isInteger(raw.traderLevel) && (raw.traderLevel as number) >= 1 && (raw.traderLevel as number) <= 4)) out.traderLevel = raw.traderLevel as number | null;
  if (raw.budgetRUB === null || (Number.isInteger(raw.budgetRUB) && (raw.budgetRUB as number) > 0)) out.budgetRUB = raw.budgetRUB as number | null;
  if (typeof raw.goal === "string" && BUILD_GOALS.has(raw.goal)) out.goal = raw.goal;
  return Object.keys(out).length ? out : undefined;
}

export function serializeSession(session: KnightSession, messages: readonly ChatMessage[]): StoredKnight {
  return {
    messages: trimContext(messages),
    links: { placeholders: [...session.links.links.entries()], trusted: [...session.links.trusted] },
    flags: { ...session.flags },
    ...(session.lastBuildLink ? { lastBuildLink: session.lastBuildLink } : {}),
    ...(session.lastBuildLink && session.lastBuildWeapon ? { lastBuildWeapon: session.lastBuildWeapon } : {}),
    ...(session.lastBuildLink && session.lastBuildConstraints ? { lastBuildConstraints: { ...session.lastBuildConstraints } } : {}),
  };
}

/** A display message id: sortable by time, unique enough for one chat. */
export function displayId(prefix: "u" | "a" | "s") {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
}
