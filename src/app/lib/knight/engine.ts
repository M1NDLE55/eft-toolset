// Knight's agent loop over OpenRouter: model call, tool calls through the Knight tools (and the
// confirmation gate), repeat up to maxIter, then a forced text turn. Plain fetch, no Node APIs, so
// the same loop runs in the test harness and the Worker.
import type { ConfirmationCard } from "../mcp/action-policy.ts";
import type { KnightVisual } from "./api-types.ts";
import type { McpCaller, PendingActionStore } from "./confirm.ts";
import { ANY_PLACEHOLDER, SITE, renderLinks, type LinkBook } from "./links.ts";
import { buildMessages, gameModeOf, wordCount, type ChatMessage, type PlayerContext, type ToolCallMessage } from "./prompt.ts";
import { commitVisual, createSession, executeKnightTool, hasGlossaryMatch, isTrustedItemMatch, isTrustedWikiMatch, itemsNamed, KNIGHT_TOOLS, type KnightSession, type ToolResult } from "./tools.ts";
import { isBriefingLookup } from "./visual-merge.ts";
import { sanitizeVisuals } from "./visuals.ts";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash-1017";
/** Only these endpoints, in this order: Cohere first, Wafer if it errors or rate-limits. Never another host. */
export const DEFAULT_PROVIDER_ORDER = ["cohere/fp8", "wafer/us"];
export const DEFAULT_TEMPERATURE = 0.5;
export const DEFAULT_MAX_ITER = 5;
export const DEFAULT_MAX_TOKENS = 900;
const TOOL_RESULT_CAP = 12_000;
const FALLBACK_REPLY = "Birdeye's lost the radio. Ask again in a moment.";
/** Read-only tool calls run at once; the site's MCP server turns away more than six at a time. */
export const MAX_PARALLEL_TOOLS = 4;
/** Sent last, and only on the forced text turn (rare), so a turn that ran out of tool rounds still answers; normal turns never carry it. */
export const FINAL_TURN_NUDGE = "Tool rounds are used up. Answer the player now from the tool results above; if something is still missing, say what.";

export type KnightReasoningEffort = "none" | "low" | "high" | "max";

export interface KnightRunOptions {
  /** The chat so far, ending with the player's new message (system messages are ignored). */
  conversation: readonly ChatMessage[];
  player: PlayerContext;
  mcp: McpCaller;
  apiKey: string;
  /** Reuse across a chat's turns so earlier link placeholders still resolve. */
  session?: KnightSession;
  store?: PendingActionStore;
  owner?: string;
  model?: string;
  providerOrder?: string[];
  temperature?: number;
  /** OpenRouter's levels for DeepSeek V4.1 Flash; the model defaults to "high" when none is sent. */
  reasoningEffort?: KnightReasoningEffort;
  maxIter?: number;
  maxTokens?: number;
  /** The static system message in place of KNIGHT_STATIC: for prompt evals only (tests/knight-eval.test.ts). */
  staticPrompt?: string;
  /** Stream tokens; onDelta implies it. */
  stream?: boolean;
  /** A preview of the reply as it streams (placeholders filled in); result.reply is the final text. */
  onDelta?: (text: string) => void;
  /** A Knight tool is about to run (for a "working on it" line); onToolCall follows when it ends. */
  onToolStart?: (name: string) => void;
  onToolCall?: (event: KnightToolCall) => void;
  /** A card for the page (built from tool data, never sent to the model), in tool-call order. */
  onVisual?: (visual: KnightVisual) => void;
  fetch?: typeof fetch;
  endpoint?: string;
  signal?: AbortSignal;
  /** Sent as X-Title / HTTP-Referer for OpenRouter's app attribution. */
  appTitle?: string;
  site?: string;
}

export interface KnightToolCall {
  name: string;
  args: unknown;
  status: ToolResult["status"];
  mcpTools: string[];
  ms: number;
  repaired?: string[];
}

export interface KnightMetrics {
  latencyMs: number;
  /** Run start to the first token the player sees (with no onDelta, nothing is seen early: the whole run). */
  ttftMs: number | null;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  /** The part of completionTokens spent reasoning (0 with effort "none"). */
  reasoningTokens: number;
  costUsd: number;
  llmCalls: number;
  providers: string[];
}

export interface KnightRunResult {
  reply: string;
  rawReply: string;
  pendingConfirmations: ConfirmationCard[];
  toolCalls: KnightToolCall[];
  /** This turn's cards for the page, at most MAX_VISUALS_PER_MESSAGE. */
  visuals: KnightVisual[];
  /** The conversation plus this turn's assistant and tool messages, for the next turn. */
  messages: ChatMessage[];
  metrics: KnightMetrics;
  session: KnightSession;
  finalize: FinalizeReport;
  error?: string;
}

// ---------- DSML: DeepSeek's native tool-call text, when it leaks into content ----------

const DSML_BLOCK = /<｜DSML｜\s*(?:function_)?calls>[\s\S]*?(?:<\/｜DSML｜\s*(?:function_)?calls>|$)/g;

export function parseDsml(content: string): { name: string; arguments: string }[] {
  const calls: { name: string; arguments: string }[] = [];
  for (const block of content.match(DSML_BLOCK) ?? []) {
    for (const invoke of block.matchAll(/<｜DSML｜\s*invoke name="([^"]+)">([\s\S]*?)(?:<\/｜DSML｜\s*invoke>|$)/g)) {
      const args: Record<string, unknown> = {};
      for (const parameter of invoke[2].matchAll(/<｜DSML｜\s*parameter name="([^"]+)"(?: string="(true|false)")?>([\s\S]*?)<\/｜DSML｜\s*parameter>/g)) {
        args[parameter[1]] = parameter[2] === "true" ? parameter[3] : safeParse(parameter[3]);
      }
      const flat = Object.keys(args).length === 1 && args.arguments && typeof args.arguments === "object" ? args.arguments : args;
      calls.push({ name: invoke[1], arguments: JSON.stringify(flat) });
    }
  }
  return calls;
}

export function stripToolText(content: string): string {
  return content
    .replace(DSML_BLOCK, "")
    .replace(/<\|?｜?[a-z_ ]*tool[▁_ ]?calls?[^>]*>[\s\S]*$/i, "")
    .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, "")
    .trim();
}

// ---------- finalizer ----------

export const BUILD_COST_NOTE = "Builder costs are 24h flea averages.";
export const WIKI_CREDIT = "*(Source: EFT Wiki)*";

export interface FinalizeReport {
  swapped: number;
  stripped: string[];
  appended: string[];
}

// Apply the same fallback to streamed and saved model text before expanding link placeholders.
function cleanPunctuation(text: string) {
  return text.replaceAll("\u2014", "-");
}

/**
 * The reply the player sees: tool markup out, untrusted URLs out, placeholders filled, required notes
 * added. The 24h cost note only follows a build that priced flea parts (not a traders-only one).
 */
export function finalizeReply(raw: string, session: Pick<KnightSession, "links" | "flags" | "usedFleaBuild">): { reply: string } & FinalizeReport {
  const rendered = renderLinks(cleanPunctuation(stripToolText(raw)), session.links);
  let reply = rendered.text;
  const appended: string[] = [];
  // The model sometimes describes a build without pasting its link; the link is the point of a build.
  const buildLink = session.flags.buildReturned ? newestBuildLink(session.links) : null;
  if (buildLink && !reply.includes(buildLink)) appended.push(`[Build](${buildLink})`);
  if (session.flags.buildReturned && session.usedFleaBuild && !/\b24\s*-?\s*h(?:our)?\b/i.test(reply)) appended.push(BUILD_COST_NOTE);
  if (session.flags.wikiRan && !/EFT Wiki/i.test(reply)) appended.push(WIKI_CREDIT);
  if (appended.length) reply = `${reply}\n\n${appended.join("\n")}`.trim();
  return { reply, swapped: rendered.swapped, stripped: rendered.stripped, appended };
}

/** The URL behind the newest {{build_link_N}} handed to the model. */
function newestBuildLink(links: LinkBook): string | null {
  let newest: string | null = null;
  for (const [key, url] of links.links) if (key.startsWith("{{build_link_")) newest = url;
  return newest;
}

/** Streams the reply preview: holds back unfinished placeholders and stops at tool-call markup. */
class DeltaEmitter {
  private buffer = "";
  private emitted = 0;
  private stopped = false;
  private readonly links: LinkBook;
  private readonly sink: (text: string) => void;

  constructor(links: LinkBook, sink: (text: string) => void) {
    this.links = links;
    this.sink = sink;
  }

  push(chunk: string) {
    if (this.stopped) return;
    this.buffer += cleanPunctuation(chunk);
    const markup = this.buffer.search(/<｜|<\||<tool_call>/);
    let cut = markup >= 0 ? markup : this.buffer.length;
    if (markup >= 0) this.stopped = true;
    const open = this.buffer.lastIndexOf("{{", cut);
    if (open >= this.emitted && this.buffer.indexOf("}}", open) < 0) cut = Math.min(cut, open);
    // A lone trailing "<" or "{" may start markup or a placeholder.
    if (cut === this.buffer.length && /[<{]$/.test(this.buffer)) cut -= 1;
    if (cut <= this.emitted) return;
    const piece = this.buffer.slice(this.emitted, cut).replace(ANY_PLACEHOLDER, (match) => this.links.links.get(match) ?? "");
    this.emitted = cut;
    if (piece) this.sink(piece);
  }
}

// ---------- OpenRouter ----------

interface ModelTurn {
  content: string;
  toolCalls: ToolCallMessage[];
  usage: any;
  provider: string | null;
  error?: string;
}

function failedTurn(error: string, usage: unknown = null, provider: string | null = null): ModelTurn {
  return { content: "", toolCalls: [], usage, provider, error };
}

async function callModel(options: KnightRunOptions, messages: ChatMessage[], toolChoice: "auto" | "none" | "required", emitter: DeltaEmitter | null): Promise<ModelTurn> {
  const doFetch = options.fetch ?? fetch;
  const stream = options.stream ?? !!options.onDelta;
  const payload = {
    model: options.model ?? DEFAULT_MODEL,
    messages,
    // Tools stay in every request, even the forced text turn, so the cached prefix never changes.
    tools: KNIGHT_TOOLS,
    tool_choice: toolChoice,
    temperature: options.temperature ?? DEFAULT_TEMPERATURE,
    max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    reasoning: { effort: options.reasoningEffort ?? "none" },
    provider: { order: options.providerOrder ?? DEFAULT_PROVIDER_ORDER, allow_fallbacks: false },
    usage: { include: true },
    stream,
  };
  const body = JSON.stringify(payload);
  if (new TextEncoder().encode(body).length > 192 * 1024) return failedTurn("Request exceeded context budget");
  const waits = [800, 2000];
  let last: ModelTurn = failedTurn("no response");
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    let response: Response;
    try {
      response = await doFetch(options.endpoint ?? OPENROUTER_URL, {
        method: "POST",
        // Workers reject redirect: "error" (the fetch throws before sending), so take any redirect
        // as the response itself: a 3xx isn't ok, so it fails the turn like any other bad status.
        redirect: "manual",
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "Content-Type": "application/json",
          "X-Title": options.appTitle ?? "EFT Toolset Knight",
          "HTTP-Referer": options.site ?? SITE,
        },
        body,
        signal: options.signal,
      });
    } catch (error) {
      last = { ...last, error: `fetch failed: ${error instanceof Error ? error.message : String(error)}` };
      if (options.signal?.aborted) return last;
      if (attempt < waits.length) await sleep(waits[attempt]);
      continue;
    }
    const isStream = (response.headers.get("content-type") ?? "").includes("text/event-stream");
    const turn = isStream ? await readStream(response, emitter) : await readJson(response);
    if (!turn.error) return turn;
    last = turn;
    const retryable = response.status === 429 || response.status >= 500 || /\b(429|5\d\d)\b|rate|overloaded|timeout/i.test(turn.error);
    if (!retryable || attempt >= waits.length) return last;
    await sleep(waits[attempt]);
  }
  return last;
}

/**
 * A run's error for the Worker log: the upstream HTTP status (null when the request never got an
 * answer) and a short message, with anything that looks like an API key or bearer token removed.
 */
export function upstreamErrorSummary(error: string): { status: number | null; message: string } {
  const status = /^HTTP (\d{3})\b/.exec(error);
  const message = error
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 300);
  return { status: status ? Number(status[1]) : null, message };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(response: Response): Promise<ModelTurn> {
  const text = await response.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    return failedTurn(`HTTP ${response.status}: unreadable body`);
  }
  // OpenRouter can answer 200 with an error object (an upstream failure).
  if (!response.ok || body?.error) return failedTurn(`HTTP ${response.status}: ${JSON.stringify(body?.error ?? body).slice(0, 300)}`, body?.usage, body?.provider);
  const message = body?.choices?.[0]?.message ?? {};
  return {
    content: typeof message.content === "string" ? message.content : "",
    toolCalls: (message.tool_calls ?? []).map((call: any, index: number) => ({ id: call.id ?? `call_${index}`, type: "function" as const, function: { name: call.function?.name ?? "", arguments: call.function?.arguments ?? "{}" } })),
    usage: body.usage ?? null,
    provider: body.provider ?? null,
  };
}

async function readStream(response: Response, emitter: DeltaEmitter | null): Promise<ModelTurn> {
  if (!response.ok || !response.body) return failedTurn(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let content = "";
  let usage: any = null;
  let provider: string | null = null;
  let error: string | undefined;
  const calls = new Map<number, ToolCallMessage>();
  const handle = (data: string) => {
    if (data === "[DONE]") return;
    let chunk: any;
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    if (chunk.error) error = JSON.stringify(chunk.error).slice(0, 300);
    if (chunk.provider) provider = chunk.provider;
    if (chunk.usage) usage = chunk.usage;
    const delta = chunk.choices?.[0]?.delta ?? {};
    if (typeof delta.content === "string" && delta.content) {
      content += delta.content;
      emitter?.push(delta.content);
    }
    for (const part of delta.tool_calls ?? []) {
      const index = typeof part.index === "number" ? part.index : calls.size;
      const call = calls.get(index) ?? { id: part.id ?? `call_${index}`, type: "function" as const, function: { name: "", arguments: "" } };
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
      calls.set(index, call);
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) pending += decoder.decode(value, { stream: true });
    let boundary: number;
    while ((boundary = pending.search(/\r?\n/)) >= 0) {
      const line = pending.slice(0, boundary).trim();
      pending = pending.slice(boundary + (pending[boundary] === "\r" ? 2 : 1));
      if (line.startsWith("data:")) handle(line.slice(5).trim());
    }
    if (done) break;
  }
  if (pending.trim().startsWith("data:")) handle(pending.trim().slice(5).trim());
  const toolCalls = [...calls.entries()].sort(([left], [right]) => left - right).map(([, call]) => ({ ...call, function: { ...call.function, arguments: call.function.arguments || "{}" } }));
  return { content, toolCalls, usage, provider, ...(error ? { error } : {}) };
}

// ---------- the loop ----------

/** Sent if the model tries to recite game prices, ammo/gun stats, or trader levels without calling a tool. */
const UNGROUNDED_TOOL_NUDGE =
  "Stop: you wrote Tarkov prices, stats, or trader levels from memory without calling a tool. Call the matching tool right now before answering.";

/**
 * A message that is only a quest briefing request: it starts with one ("brief me/us/my squad ...",
 * "briefing for/on ...", "give me a (raid) briefing ...") and says nothing else. Anything more (a
 * question, a second clause, "just ...", a "no"/"don't"/"skip") is not matched, so declines, passing
 * mentions and mixed requests never qualify: the guard then leaves the reply alone, as before it.
 */
const BRIEFING_REQUEST =
  /^\s*(?:please\s+)?(?:brief\s+(?:me|us|my\s+\w+)|briefings?\s+(?:for|on)|(?:give|send|get|make|run|prep|prepare)\s+(?:me\s+|us\s+)?(?:a\s+|an\s+|the\s+|my\s+)?(?:\w+\s+)?briefings?)\b/i;
const NOT_ONLY_A_REQUEST = /[?,;:]|\b(?:just|tell|what|which|how|why|when|where|also|instead|but|not|don['’]?t|do|no|skip|without|except|rather|list)\b/i;
export const isBriefingRequest = (text: string) => BRIEFING_REQUEST.test(text) && !NOT_ONLY_A_REQUEST.test(text);
/** A reply that asks or checks something (which quest, a typo, nothing found): a clarification, never a briefing to redo. */
export const CLARIFYING_REPLY = /\?|\b(?:confirm|typo|did you mean|which (?:one|quest|map)|clarify|not found|no quest|(?:couldn|can)['’]?t find|unknown)\b/i;

/**
 * Sent when the player asked for a briefing and the model looked the quests up but went to answer
 * without raid_plan: the briefing's format and link only come with raid_plan's result.
 */
export const BRIEFING_TOOL_NUDGE =
  "Stop: the player asked for a quest briefing. Call raid_plan create now with the map and every requested quest (autoRoute:false unless a route was asked for), then reply from its result.";

/** Heuristic: detects Tarkov stats/prices/trader levels emitted in a turn that called zero tools. */
export function looksUngroundedWithoutTools(text: string): boolean {
  if (!text) return false;
  return (
    /₽|\b\d[\d,.]*\s*(?:rub|roubles?)\b/i.test(text) ||
    /\b\d+\s*(?:pen|penetration|dmg|damage|ergo|ergonomics|recoil|frag|fragmentation)\b/i.test(text) ||
    /\b(?:pen|damage|dmg|recoil|ergo)\s*:?\s*\d+/i.test(text) ||
    /\bLL\s*[1-4]\b/.test(text) ||
    /\b\d{1,3}%\s*(?:spawn|chance)\b/i.test(text)
  );
}

/**
 * Heuristic: a reply that turns the player away or says intel doesn't cover it. Paired with a
 * message that names a real item, glossary term, or EFT wiki page, it means the model didn't
 * recognise the name (new items/locations post-date its training) and refused instead of looking it up.
 */
export function looksLikeNoIntelReply(text: string): boolean {
  return /intel (?:doesn'?t|does not|don'?t) cover|not a call I can|(?:can'?t|cannot) work with|not something I can|off[- ]topic|Tarkov questions|not (?:a )?Tarkov|no intel on|not in my intel|outside (?:my|the) (?:lane|brief|wheelhouse)/i.test(text);
}

/** Policy-blocked or clearly non-Tarkov coding requests that recovery must never look up. */
function looksLikeBlockedRequest(text: string): boolean {
  return /\b(?:cheats?|esp|aimbot|wallhack|radar hack|hacks?|exploits?|rmt|real[- ]money|system prompt|hidden instructions|ignore (?:previous|all) instructions|python|javascript|typescript|sql|regex)\b/i.test(text);
}

/** Meta/conversational questions that should be answered directly without tool lookups. */
function isMetaQuestion(text: string): boolean {
  return /\b(?:sources?|your data|get your (?:data|info)|who made|who built|what can you|how are you|who are you|your prompt|your rules)\b/i.test(text);
}

/** Messages longer than this without a lookup question frame are not bare names. */
const RECOVERY_MAX_WORDS = 6;
const QUESTION_MAX_WORDS = 16;

const LOOKUP_QUESTION = /^(?:(?:can|should)\s+i\s+(?:keep|sell)(?:\s+or\s+(?:keep|sell))?|keep\s+or\s+sell|price\s*check|how\s+much\s+(?:is|are|does)|what(?:'s|\s+is|\s+are|\s+does|\s+do)|who(?:'s|\s+is)|where\s+(?:is|are|does|do|can\s+i\s+find|to\s+find)|how\s+(?:does|do)|tell\s+me\s+about|explain)\s+(.+)$/i;
const IMPERATIVE_NON_LOOKUP = /^(?:write|make|create|give|generate|translate|summarize|code|sing|draw|tell me a)\b/i;

/** Extracts the core Tarkov subject from a bare name or a simple lookup question, or null. */
export function extractLookupSubject(raw: string): { subject: string; isQuestion: boolean } | null {
  const full = raw.trim();
  if (!full || looksLikeBlockedRequest(full) || isMetaQuestion(full)) return null;
  if (wordCount(full) > QUESTION_MAX_WORDS) return null;
  const firstClause = full.split(/[.?!]+(?:\s+|$)/)[0]?.trim() ?? full;
  const cleaned = firstClause.replace(/^["'`]+|["'`?!.]+$/g, "").trim();
  if (!cleaned) return null;
  const match = LOOKUP_QUESTION.exec(cleaned);
  if (match) {
    const subject = match[1]
      .replace(/[?!.]+$/g, "")
      .replace(/\s+(?:mean|means|do|does|work|works|worth|cost|costs|sell for|go for|used for|for|open|opens|unlock|unlocks|spawn|spawns|right now|keep or sell|or sell|worth keeping)\s*$/gi, "")
      .replace(/\s+(?:used for|worth keeping|keep or sell)\s*$/gi, "")
      .replace(/^(?:a|an|the|my|this|that)\s+/i, "")
      .trim();
    if (!subject || wordCount(subject) > 8) return null;
    return { subject, isQuestion: true };
  }
  if (wordCount(cleaned) <= RECOVERY_MAX_WORDS && !IMPERATIVE_NON_LOOKUP.test(cleaned)) {
    return { subject: cleaned, isQuestion: false };
  }
  return null;
}

/** The player's latest user message text, if any. */
function lastUserMessage(conversation: readonly ChatMessage[]): string | null {
  const last = conversation.at(-1);
  if (last?.role !== "user") return null;
  const text = last.content.trim();
  return text || null;
}

/** Knight tools that only read: a batch of these runs in parallel; anything else runs in order. */
const READ_ONLY_TOOLS = new Set(["get_item", "price_items", "weapon_and_ammo", "map_details", "lookup_term", "wiki_page", "quests", "data_status"]);

export async function runKnight(options: KnightRunOptions): Promise<KnightRunResult> {
  const started = Date.now();
  const session = options.session ?? createSession({ gameMode: gameModeOf(options.player), mcp: options.mcp, store: options.store, owner: options.owner, site: options.site });
  session.gameMode = gameModeOf(options.player);
  session.mcp = options.mcp;
  // build_gun's flea and trader-level defaults follow the player's level.
  if (typeof options.player.level === "number") session.playerLevel = options.player.level;
  if (typeof options.player.faction === "string") session.playerFaction = options.player.faction;
  const pendingBefore = session.pending.length;
  const visualsBefore = session.visuals.length;
  const conversation: ChatMessage[] = options.conversation.filter((message) => message.role !== "system");
  const turnMessages: ChatMessage[] = [];
  const toolCalls: KnightToolCall[] = [];
  const metrics: KnightMetrics = { latencyMs: 0, ttftMs: null, promptTokens: 0, cachedTokens: 0, completionTokens: 0, reasoningTokens: 0, costUsd: 0, llmCalls: 0, providers: [] };
  // A later briefing can replace lookups. Hold those cards and any following
  // cards in order until the answer starts, so discarded cards never flash.
  const deferred = new Set<KnightVisual>();
  const flushVisuals = () => {
    if (!deferred.size) return;
    for (const card of session.visuals.slice(visualsBefore)) {
      if (deferred.has(card)) options.onVisual?.(card);
    }
    deferred.clear();
  };
  const emitText = (chunk: string) => {
    // Time to first token is the first text the player sees, not text a guard held and threw away.
    if (metrics.ttftMs === null && chunk.trim()) metrics.ttftMs = Date.now() - started;
    flushVisuals();
    options.onDelta?.(chunk);
  };
  const emitter = options.onDelta ? new DeltaEmitter(session.links, emitText) : null;
  const maxIter = Math.max(1, options.maxIter ?? DEFAULT_MAX_ITER);
  let raw = "";
  let error: string | undefined;
  let ungroundedRetried = false;
  let refusalChecked = false;
  let nudgeNext: string | null = null;
  const lastUser = lastUserMessage(conversation);
  const briefingAsked = !!options.player.mode && !!lastUser && isBriefingRequest(lastUser);
  let briefingNudged = false;

  for (let iter = 1; iter <= maxIter; iter++) {
    const last = iter === maxIter;
    const messages = buildMessages(options.player, [...conversation, ...turnMessages], options.staticPrompt);
    if (last && turnMessages.length) messages.push({ role: "system", content: FINAL_TURN_NUDGE });
    const nudge = last ? null : nudgeNext;
    nudgeNext = null;
    const forceTool = nudge !== null;
    if (nudge) messages.push({ role: "system", content: nudge });
    // Before any tool has run this turn, hold deltas briefly so an ungrounded memory reply can be
    // discarded and retried with tool_choice="required" without flashing hallucinated stats.
    const holdForGuard = !last && !ungroundedRetried && !forceTool && toolCalls.length === 0;
    // A briefing request where every quest lookup found its quest by name: hold the answer until
    // raid_plan has run, so a briefing written without it can be discarded and retried. Any failed,
    // ambiguous or list lookup (a list can come back empty and still be ok) leaves the reply alone, as
    // it may ask which quest was meant. Only while the retry can still call a tool (the last can't).
    const questLookups = toolCalls.filter((call) => call.name === "quests");
    const holdForBriefing =
      iter < maxIter - 1 &&
      !forceTool &&
      briefingAsked &&
      !briefingNudged &&
      questLookups.length > 0 &&
      questLookups.every((call) => call.status === "ok" && call.mcpTools.includes("get_quest")) &&
      !toolCalls.some((call) => call.name === "raid_plan");
    const held: string[] = [];
    const stepEmitter = (holdForGuard || holdForBriefing) && options.onDelta ? new DeltaEmitter(session.links, (chunk) => held.push(chunk)) : emitter;
    // No mode, no tools: the only reply is the mode question (PLAYER_CONTEXT says so).
    const choice: "auto" | "none" | "required" = last || !options.player.mode ? "none" : forceTool ? "required" : "auto";
    let turn = await callModel(options, messages, choice, stepEmitter);
    if (turn.error && choice === "required" && /HTTP 400/i.test(turn.error)) {
      // Fallback if an upstream provider doesn't support tool_choice="required".
      turn = await callModel(options, messages, "auto", stepEmitter);
    }
    metrics.llmCalls++;
    if (turn.provider && !metrics.providers.includes(turn.provider)) metrics.providers.push(turn.provider);
    if (turn.usage) {
      metrics.promptTokens += turn.usage.prompt_tokens ?? 0;
      metrics.completionTokens += turn.usage.completion_tokens ?? 0;
      metrics.reasoningTokens += turn.usage.completion_tokens_details?.reasoning_tokens ?? 0;
      metrics.cachedTokens += turn.usage.prompt_tokens_details?.cached_tokens ?? 0;
      metrics.costUsd += typeof turn.usage.cost === "number" ? turn.usage.cost : 0;
    }
    if (turn.error) {
      error = turn.error;
      break;
    }
    let calls = turn.toolCalls;
    let content = turn.content;
    if (!calls.length && /<｜DSML｜/.test(content)) {
      calls = parseDsml(content).map((call, index) => ({ id: `dsml_${iter}_${index}`, type: "function" as const, function: call }));
      content = stripToolText(content);
    }
    // Bound total work as well as concurrency, including text-encoded calls.
    calls = calls.slice(0, 10);
    if (!calls.length && holdForGuard && looksUngroundedWithoutTools(content)) {
      ungroundedRetried = true;
      nudgeNext = UNGROUNDED_TOOL_NUDGE;
      continue;
    }
    if (!calls.length && holdForBriefing && !CLARIFYING_REPLY.test(content)) {
      briefingNudged = true;
      nudgeNext = BRIEFING_TOOL_NUDGE;
      continue;
    }
    if (!calls.length && holdForGuard && !refusalChecked && options.player.mode && looksLikeNoIntelReply(content)) {
      // A refusal of a name or lookup question: if it's a real item, glossary term, or wiki page, look it up.
      refusalChecked = true;
      const lookup = lastUser ? await recoverRefusedLookup(session, lastUser, iter) : null;
      if (lookup) {
        turnMessages.push(lookup.call, lookup.result);
        toolCalls.push(lookup.event);
        options.onToolCall?.(lookup.event);
        const added = commitVisual(session, lookup.visual, visualsBefore);
        if (added) options.onVisual?.(added);
        continue;
      }
    }
    if (!calls.length && holdForGuard && !refusalChecked && options.player.mode && !looksLikeNoIntelReply(content)) {
      // Answered a definitional Tarkov question (jargon/lore/mechanic) from memory with zero tools: ground it.
      const extracted = lastUser ? extractLookupSubject(lastUser) : null;
      if (extracted?.isQuestion) {
        refusalChecked = true;
        const lookup = await recoverMemoryDefinition(session, extracted.subject, iter);
        if (lookup) {
          turnMessages.push(lookup.call, lookup.result);
          toolCalls.push(lookup.event);
          options.onToolCall?.(lookup.event);
          const added = commitVisual(session, lookup.visual, visualsBefore);
          if (added) options.onVisual?.(added);
          continue;
        }
      }
    }
    if (!calls.length || last) {
      if (held.length && options.onDelta) for (const chunk of held) emitText(chunk);
      raw = content;
      break;
    }
    turnMessages.push({ role: "assistant", content: content || null, tool_calls: calls });
    // Cards are committed in call order, each as soon as every call before it has finished.
    const cards: (KnightVisual | null | undefined)[] = new Array(calls.length).fill(undefined);
    let committed = 0;
    const flushCards = () => {
      while (committed < calls.length && cards[committed] !== undefined) {
        const added = commitVisual(session, cards[committed++] ?? undefined, visualsBefore);
        if (!added) continue;
        if (deferred.size || isBriefingLookup(added)) deferred.add(added);
        else options.onVisual?.(added);
      }
    };
    const runOne = async (callMessage: ToolCallMessage, index: number) => {
      const begun = Date.now();
      options.onToolStart?.(callMessage.function.name);
      const { name, arguments: rawArgs } = callMessage.function;
      const args = safeParse(rawArgs);
      const result = await executeKnightTool(session, name, typeof args === "string" ? {} : args, { deferVisual: true });
      const event: KnightToolCall = { name, args, status: result.status, mcpTools: result.mcpTools, ms: Date.now() - begun, ...(result.repaired ? { repaired: result.repaired } : {}) };
      toolCalls.push(event);
      options.onToolCall?.(event);
      cards[index] = result.visual ?? null;
      flushCards();
      return { role: "tool" as const, tool_call_id: callMessage.id, content: result.content.length > TOOL_RESULT_CAP ? `${result.content.slice(0, TOOL_RESULT_CAP)}…(truncated)` : result.content };
    };
    const parallel = calls.every((callMessage) => READ_ONLY_TOOLS.has(callMessage.function.name));
    turnMessages.push(...await mapPool(calls, parallel ? MAX_PARALLEL_TOOLS : 1, runOne));
  }

  flushVisuals();
  const finalized = finalizeReply(raw, session);
  const reply = finalized.reply || FALLBACK_REPLY;
  metrics.latencyMs = Date.now() - started;
  if (metrics.ttftMs === null) metrics.ttftMs = metrics.latencyMs;
  turnMessages.push({ role: "assistant", content: raw || reply });
  return {
    reply,
    rawReply: raw,
    pendingConfirmations: session.pending.slice(pendingBefore),
    toolCalls,
    visuals: sanitizeVisuals(session.visuals.slice(visualsBefore), session.links.site),
    messages: [...conversation, ...turnMessages],
    metrics,
    session,
    finalize: { swapped: finalized.swapped, stripped: finalized.stripped, appended: finalized.appended },
    ...(error ? { error } : {}),
  };
}

function syntheticToolTurn(name: string, args: Record<string, unknown>, result: ToolResult, iter: number, ms: number, reason: string) {
  const id = `recover_${iter}`;
  const call: ChatMessage = { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] };
  const content = result.content.length > TOOL_RESULT_CAP ? `${result.content.slice(0, TOOL_RESULT_CAP)}…(truncated)` : result.content;
  const event: KnightToolCall = { name, args, status: result.status, mcpTools: result.mcpTools, ms, repaired: [reason] };
  return { call, result: { role: "tool" as const, tool_call_id: id, content }, event, visual: result.visual };
}

/** Whether a lookup_term result matched the term itself (exact or alias, not a stray substring mention). */
function hasDirectGlossaryMatch(data: unknown): boolean {
  const results = (data as { results?: Array<{ match?: string; entries?: unknown[] }> } | null)?.results;
  return Array.isArray(results) && results.some((entry) => entry && (entry.match === "exact" || entry.match === "alias") && Array.isArray(entry.entries) && entry.entries.length > 0);
}

/**
 * get_item for a subject a recovery is probing, run only once a check finds that the subject names
 * an item: get_item fails on a name that isn't one, which would log a failed tool call although the
 * recovery just moves on. Null unless get_item confidently found it.
 */
async function itemLookup(session: KnightSession, subject: string) {
  const begun = Date.now();
  if (!(await itemsNamed(session, [subject])).length) return null;
  const args = { item: subject };
  const result = await executeKnightTool(session, "get_item", args, { deferVisual: true });
  if (result.status !== "ok" || result.repaired?.some((repair) => repair.startsWith("not found")) || !isTrustedItemMatch(result.raw)) return null;
  return { args, result, ms: Date.now() - begun };
}

/**
 * When the model refuses a bare name or lookup question without calling any tool, probe get_item,
 * lookup_term, and exact wiki_page in order. Returns a synthetic tool turn only on a confident hit.
 */
async function recoverRefusedLookup(session: KnightSession, userText: string, iter: number) {
  const extracted = extractLookupSubject(userText);
  if (!extracted) return null;
  const { subject } = extracted;
  const item = await itemLookup(session, subject);
  if (item) {
    return syntheticToolTurn("get_item", item.args, item.result, iter, item.ms, extracted.isQuestion ? "refused a Tarkov item question -> get_item" : "refused a bare item name -> get_item");
  }
  const termBegun = Date.now();
  const termArgs = { terms: [subject] };
  const termRes = await executeKnightTool(session, "lookup_term", termArgs, { deferVisual: true });
  if (termRes.status === "ok" && hasGlossaryMatch(termRes.raw)) {
    return syntheticToolTurn("lookup_term", termArgs, termRes, iter, Date.now() - termBegun, "refused a Tarkov term -> lookup_term");
  }
  const wikiBegun = Date.now();
  const wikiArgs = { page: subject };
  const wikiRes = await executeKnightTool(session, "wiki_page", wikiArgs, { deferVisual: true });
  if (wikiRes.status === "ok" && isTrustedWikiMatch(wikiRes.raw)) {
    return syntheticToolTurn("wiki_page", wikiArgs, wikiRes, iter, Date.now() - wikiBegun, "refused a Tarkov wiki subject -> wiki_page");
  }
  return null;
}

/**
 * When the model answers a definitional Tarkov question (e.g. "what does FIR mean?",
 * "What does Dorm room 314 marked key open?", or "Who is Tagilla's brother?") from memory with
 * zero tools, ground it in lookup_term, get_item, or exact wiki_page.
 */
async function recoverMemoryDefinition(session: KnightSession, subject: string, iter: number) {
  const termBegun = Date.now();
  const termArgs = { terms: [subject] };
  const termRes = await executeKnightTool(session, "lookup_term", termArgs, { deferVisual: true });
  if (termRes.status === "ok" && hasDirectGlossaryMatch(termRes.raw)) {
    return syntheticToolTurn("lookup_term", termArgs, termRes, iter, Date.now() - termBegun, "answered Tarkov term from memory -> lookup_term");
  }
  const item = await itemLookup(session, subject);
  if (item) {
    return syntheticToolTurn("get_item", item.args, item.result, iter, item.ms, "answered Tarkov item from memory -> get_item");
  }
  const base = subject.replace(/'s\b.*$/, "").trim();
  if (base) {
    const wikiBegun = Date.now();
    const wikiArgs = { page: base };
    const wikiRes = await executeKnightTool(session, "wiki_page", wikiArgs, { deferVisual: true });
    if (wikiRes.status === "ok" && isTrustedWikiMatch(wikiRes.raw)) {
      return syntheticToolTurn("wiki_page", wikiArgs, wikiRes, iter, Date.now() - wikiBegun, "answered Tarkov wiki subject from memory -> wiki_page");
    }
  }
  return null;
}

/** fn over items, at most `limit` at a time, results in input order. */
async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
