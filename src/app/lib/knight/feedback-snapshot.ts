// What a Knight rating keeps for review: a per-turn trace saved beside each reply (kept a day), and
// the frozen snapshot made when the player rates a reply: that reply and the chat session before it,
// redacted (feedback-redact.ts) and kept within a size cap. Pure functions, so the user's Durable
// Object and the tests run the same code.
import type { KnightDisplayMessage, KnightPublicCard, KnightVisual } from "./api-types.ts";
import { KNIGHT_IDLE_RESET_MS } from "./api-types.ts";
import { redactValue } from "./feedback-redact.ts";

/** A turn's trace, as JSON, is at most this many bytes. */
export const KNIGHT_TRACE_MAX_BYTES = 32 * 1024;
/** Each tool's result in a trace is cut to this many characters. */
export const KNIGHT_TRACE_OUTPUT_CHARS = 3 * 1024;
/** Traces are kept this long, and a snapshot never includes an older one. */
export const KNIGHT_TRACE_RETENTION_MS = 24 * 60 * 60_000;
/** A feedback snapshot, as JSON, is at most this many bytes. */
export const KNIGHT_SNAPSHOT_MAX_BYTES = 64 * 1024;
/** How far back a snapshot looks for the session's start, in messages. */
export const KNIGHT_SNAPSHOT_MAX_MESSAGES = 400;

export const byteLength = (text: string) => new TextEncoder().encode(text).length;

// ---------- per-turn traces ----------

export interface KnightTraceToolCall {
  name: string;
  args: unknown;
  status: string;
  ms: number;
  repaired?: string[];
  output?: string;
}

export interface KnightTurnTrace {
  model: string;
  providers: string[];
  metrics: Record<string, unknown>;
  finalize: unknown;
  error?: string;
  buildId?: string;
  playerContext: { gameMode: string; level: number | null; faction: string | null };
  toolCalls: KnightTraceToolCall[];
}

/** The parts of a finished turn (engine.ts's KnightRunResult) a trace reads. */
export interface TraceSource {
  toolCalls: readonly { name: string; args: unknown; status: string; ms: number; repaired?: string[] }[];
  messages: readonly { role: string; content?: unknown; tool_calls?: readonly { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string }[];
  metrics: { providers: readonly string[] };
  finalize: unknown;
  error?: string;
}

function parseArgs(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function clip(text: string, chars: number) {
  return text.length > chars ? `${text.slice(0, chars)}…(truncated)` : text;
}

/** Each tool call's result from the turn's messages, matched by name and arguments. */
function toolOutputs(result: TraceSource): (string | undefined)[] {
  const lastUser = result.messages.findLastIndex((message) => message.role === "user");
  const turn = result.messages.slice(lastUser + 1);
  const calls: { name: string; args: string; output?: string; used: boolean }[] = [];
  const byId = new Map<string, (typeof calls)[number]>();
  for (const message of turn) {
    if (message.role === "assistant") {
      for (const call of message.tool_calls ?? []) {
        const entry = { name: call.function.name, args: JSON.stringify(parseArgs(call.function.arguments)), used: false };
        calls.push(entry);
        byId.set(call.id, entry);
      }
    } else if (message.role === "tool" && message.tool_call_id) {
      const entry = byId.get(message.tool_call_id);
      if (entry) entry.output = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? null);
    }
  }
  return result.toolCalls.map((call) => {
    const args = JSON.stringify(call.args);
    const match = calls.find((entry) => !entry.used && entry.name === call.name && entry.args === args) ?? calls.find((entry) => !entry.used && entry.name === call.name);
    if (!match) return undefined;
    match.used = true;
    return match.output;
  });
}

/**
 * A finished turn's trace as JSON, at most KNIGHT_TRACE_MAX_BYTES: the model, providers, timings and
 * tokens, the finalizer's report and each tool call with its (redacted, shortened) result. Results
 * are shortened further, then dropped, then the arguments, until it fits.
 */
export function buildTurnTrace(
  result: TraceSource,
  context: { model: string; buildId?: string; player: { gameMode: string; level?: number | null; faction?: string | null } }
): string {
  const outputs = toolOutputs(result);
  const calls: KnightTraceToolCall[] = result.toolCalls.map((call, index) => ({
    name: call.name,
    args: redactValue(call.args ?? null),
    status: call.status,
    ms: call.ms,
    ...(call.repaired?.length ? { repaired: [...call.repaired] } : {}),
    ...(outputs[index] !== undefined ? { output: clip(redactValue(outputs[index]!), KNIGHT_TRACE_OUTPUT_CHARS) } : {}),
  }));
  const trace: KnightTurnTrace = {
    model: context.model,
    providers: [...result.metrics.providers],
    metrics: { ...result.metrics, providers: [...result.metrics.providers] },
    finalize: result.finalize,
    ...(result.error ? { error: clip(redactValue(result.error), 500) } : {}),
    ...(context.buildId ? { buildId: context.buildId } : {}),
    playerContext: { gameMode: context.player.gameMode, level: context.player.level ?? null, faction: context.player.faction ?? null },
    toolCalls: calls,
  };
  const steps: (() => void)[] = [
    () => calls.forEach((call) => call.output !== undefined && (call.output = clip(call.output, 1024))),
    () => calls.forEach((call) => call.output !== undefined && (call.output = clip(call.output, 256))),
    () => calls.forEach((call) => delete call.output),
    () => calls.forEach((call) => (call.args = "[omitted]")),
    () => calls.splice(20),
    () => calls.splice(0),
  ];
  let json = JSON.stringify(trace);
  for (const step of steps) {
    if (byteLength(json) <= KNIGHT_TRACE_MAX_BYTES) break;
    step();
    json = JSON.stringify(trace);
  }
  return json;
}

// ---------- the snapshot ----------

export type SnapshotMessage = Pick<KnightDisplayMessage, "id" | "role" | "content" | "createdAt"> & {
  cards?: KnightPublicCard[];
  toolsUsed?: string[];
  visuals?: KnightVisual[];
};

/**
 * The rated reply's session, oldest first: walking back from the reply (never past it), it stops at
 * the first gap of KNIGHT_IDLE_RESET_MS or more between a reply and the next player message, as the
 * model's context does. Confirmation results (system rows) don't count toward a gap and stay in the
 * session they follow up; ones just before the gap belong to the earlier session.
 */
export function feedbackSession<T extends Pick<SnapshotMessage, "role" | "createdAt">>(rated: T, earlierNewestFirst: readonly T[], gapMs = KNIGHT_IDLE_RESET_MS): T[] {
  const kept: T[] = [rated];
  let waiting: T[] = [];
  let next = rated;
  let stopped = false;
  for (const row of earlierNewestFirst) {
    if (row.role === "system") {
      waiting.push(row);
      continue;
    }
    if (row.role === "assistant" && next.role === "user" && next.createdAt - row.createdAt >= gapMs) {
      stopped = true;
      break;
    }
    kept.push(...waiting, row);
    waiting = [];
    next = row;
  }
  if (!stopped) kept.push(...waiting);
  return kept.reverse();
}

export interface FeedbackSnapshot {
  v: 1;
  ratedMessageId: string;
  messageCreatedAt: number;
  ratedAt: number;
  hasTrace: boolean;
  /** Earlier messages of the session left out to keep within the size cap. */
  contextTrimmed: number;
  messages: SnapshotMessage[];
  trace: KnightTurnTrace | null;
  /** Earlier replies' tool calls, without results, when there is room. */
  earlierTraces?: Record<string, { model?: string; toolCalls: Omit<KnightTraceToolCall, "output">[] }>;
}

function parseTrace(text: string | undefined): KnightTurnTrace | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as KnightTurnTrace;
    return value && typeof value === "object" && Array.isArray(value.toolCalls) ? value : null;
  } catch {
    return null;
  }
}

/**
 * The snapshot for a rated reply, as JSON within KNIGHT_SNAPSHOT_MAX_BYTES. `session` is the
 * reply's session oldest first, ending with the reply; `traces` are the turns' traces by message id
 * (only fresh ones). Cards are kept on the rated reply only. Over the cap, it gives up, in order:
 * earlier turns' tool calls, tool results, the reply's cards, then the oldest messages (counted in
 * contextTrimmed), and last of all shortens the reply itself, so a valid rating is never refused.
 */
export function buildFeedbackSnapshot(session: readonly SnapshotMessage[], traces: ReadonlyMap<string, string>, ratedAt: number): { json: string; hasTrace: boolean } {
  const rated = session.at(-1)!;
  const messages: SnapshotMessage[] = session.map((message, index) =>
    redactValue({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      ...(message.cards?.length ? { cards: message.cards } : {}),
      ...(message.toolsUsed?.length ? { toolsUsed: message.toolsUsed } : {}),
      ...(index === session.length - 1 && message.visuals?.length ? { visuals: message.visuals } : {}),
    })
  );
  let trace = parseTrace(traces.get(rated.id));
  if (trace) trace = redactValue(trace);
  let earlierTraces: FeedbackSnapshot["earlierTraces"] = {};
  for (const message of session.slice(0, -1)) {
    if (message.role !== "assistant") continue;
    const earlier = parseTrace(traces.get(message.id));
    if (!earlier) continue;
    earlierTraces[message.id] = {
      ...(earlier.model ? { model: earlier.model } : {}),
      toolCalls: earlier.toolCalls.map(({ name, args, status, ms, repaired }) => redactValue({ name, args, status, ms, ...(repaired ? { repaired } : {}) })),
    };
  }
  if (Object.keys(earlierTraces).length === 0) earlierTraces = undefined;
  let contextTrimmed = 0;

  const render = () => {
    const snapshot: FeedbackSnapshot = {
      v: 1,
      ratedMessageId: rated.id,
      messageCreatedAt: rated.createdAt,
      ratedAt,
      hasTrace: trace !== null,
      contextTrimmed,
      messages,
      trace,
      ...(earlierTraces ? { earlierTraces } : {}),
    };
    return JSON.stringify(snapshot);
  };
  const fits = (json: string) => byteLength(json) <= KNIGHT_SNAPSHOT_MAX_BYTES;
  const last = () => messages[messages.length - 1];

  let json = render();
  const steps: (() => boolean)[] = [
    () => (earlierTraces ? ((earlierTraces = undefined), true) : false),
    () => {
      trace?.toolCalls.forEach((call) => call.output !== undefined && (call.output = clip(call.output, 512)));
      return Boolean(trace);
    },
    () => {
      trace?.toolCalls.forEach((call) => delete call.output);
      return Boolean(trace);
    },
    () => (last().visuals ? (delete last().visuals, true) : false),
  ];
  for (const step of steps) {
    if (fits(json)) return { json, hasTrace: trace !== null };
    if (step()) json = render();
  }
  // Then the oldest messages, keeping the player's question and the reply as long as possible.
  while (!fits(json) && messages.length > 2) {
    messages.shift();
    contextTrimmed += 1;
    json = render();
  }
  if (!fits(json) && messages.length > 1) {
    messages.shift();
    contextTrimmed += 1;
    json = render();
  }
  // Last: the trace goes, the reply loses its confirmation cards and is shortened.
  if (!fits(json)) {
    trace = null;
    json = render();
  }
  for (const chars of [16_000, 4_000, 1_000]) {
    if (fits(json)) break;
    const reply = last();
    delete reply.cards;
    delete reply.toolsUsed;
    reply.content = clip(reply.content, chars);
    json = render();
  }
  return { json, hasTrace: trace !== null };
}
