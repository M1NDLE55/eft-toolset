import type { CallToolResult } from "@modelcontextprotocol/server";
import {
  MCP_STALE_WAIT_MS,
  runTarkovRead,
  TarkovUpstreamError,
  type DataSnapshot,
  type DataSource,
  type PriceSourceInfo,
} from "@/app/lib/api/tarkov-server";
import { OptimizerBusyError } from "@/app/lib/builds/optimizer-slots";
import { InputError, type InputRejection } from "@/app/lib/input-error";
import type { GameMode } from "@/components/game-mode/mode";
import { readToolResult, storeToolResult } from "./result-cache";
import { DomainError } from "@/app/lib/durable/sql";
import { RouteError } from "@/app/lib/sharing/server/http";
import { durationBucket, type UsageSubject } from "@/app/lib/usage/catalog";
import { isValidSubject, recordUsage } from "@/app/lib/usage/record";
import type { UsageIdentity } from "@/app/lib/usage/identity";

export const MCP_TOOL_DEADLINE_MS = 40_000;

/** Worker-only. Stop when the caller disconnects or the operation times out. */
export function signalWithDeadline(signal: AbortSignal, ms: number) {
  return AbortSignal.any([signal, AbortSignal.timeout(ms)]);
}

export interface ToolContext {
  /** Origin used for links back into the app. */
  origin: string;
  /** Aborted when the HTTP request ends or the tool deadline passes. */
  signal: AbortSignal;
  /** Identifies the HTTP request in logs and in crash messages. */
  requestId: string;
  /**
   * The signed-in user's WorkOS user id (the access token's sub), for per-user data. Absent
   * only when sign-in is off, which production doesn't allow.
   */
  userId?: string;
  /** The MCP client's name (for attribution, "via AI"), when known. */
  client?: string;
  /**
   * For the anonymous usage stats only: the caller's country (request.cf) and what identity.ts
   * hashes into the daily and weekly ids. Never written as it is.
   */
  usage?: { country?: string; identity?: UsageIdentity };
}

/** Reads tarkov.dev data with the tool's cancellation and freshness tracking. */
export type Read = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * Names the weapon, item or map a tool call was about, once the tool has resolved it to an id, for
 * the anonymous usage stats. Never the caller's own words: ids that aren't tarkov.dev ids or map
 * keys are dropped.
 */
export type NoteSubject = (subject: UsageSubject) => void;

type ToolOutcome = "ok" | "input_error" | "upstream_error" | "timeout" | "crash" | "refused" | "busy";

const ERROR_MESSAGES: Record<Exclude<ToolOutcome, "ok" | "input_error" | "refused" | "busy">, string> = {
  upstream_error: "Tarkov.dev data is temporarily unavailable and this server has no copy of it yet.",
  timeout: "The request took too long and was stopped. Try a narrower request.",
  crash: "The tool failed unexpectedly.",
};

/** The error codes in a failed result's error object, for clients that branch on them. */
const ERROR_CODES: Record<Exclude<ToolOutcome, "ok" | "refused">, string> = {
  input_error: "invalid_input",
  upstream_error: "upstream_unavailable",
  timeout: "timeout",
  crash: "internal_error",
  busy: "busy",
};

/** Retry hint when the adapter gives none. */
const DEFAULT_RETRY_AFTER_SECONDS = 5;
/** Retry hint for a busy optimiser: a run takes a few seconds. */
const BUSY_RETRY_AFTER_SECONDS = 2;

/** Where a failed result's error object sits in _meta. */
export const ERROR_META_KEY = "eft-toolset/error";

/**
 * Runs a tool body and turns what it returns into a tool result: JSON text plus the same
 * object as structured content, with dataAsOf (when the tarkov.dev data it used was last
 * confirmed) and a dataNotice when that data was stale. Tool reads accept any copy the server
 * has when tarkov.dev can't be reached or is slow, and say how old it is, rather than failing.
 * Errors become tool errors the model can act on: a sentence, then the error object (code,
 * retryable, retryAfterSeconds) as JSON, also in _meta. Not in structuredContent: clients check
 * that against the tool's output schema even on errors. Logs one structured line per call and
 * records one anonymous usage event (no user id, no arguments). An input error that refused a reference
 * logs why (no match, or several) and how many names it offered, never the reference.
 */
export async function runTool(
  context: ToolContext,
  call: { tool: string; gameMode?: GameMode; cacheKey?: string },
  body: (read: Read, noteSubject: NoteSubject) => Promise<object>
): Promise<CallToolResult> {
  const startedAt = performance.now();
  let subject: UsageSubject | undefined;
  const noteSubject: NoteSubject = (next) => {
    // Anything that isn't a real id is dropped here, so the call is still counted without it.
    if (!subject && isValidSubject(next.kind, next.id)) subject = { kind: next.kind, id: next.id };
  };
  let stale = false;
  let staleSource: DataSource = "tarkov.dev";
  let cached = false;
  let dataAgeMs: number | null = null;
  let prices: PriceSourceInfo | null = null;
  const snapshots: DataSnapshot[] = [];
  const read: Read = (work) =>
    runTarkovRead(work, {
      signal: context.signal,
      maxStaleMs: Number.POSITIVE_INFINITY,
      staleWaitMs: MCP_STALE_WAIT_MS,
      onStale: ({ source }) => {
        stale = true;
        if (source === "deployment") staleSource = source;
      },
      onDataAge: (ageMs) => {
        dataAgeMs = Math.max(dataAgeMs ?? 0, ageMs);
      },
      onPriceSource: (info) => {
        if (!prices || info.ageMs > prices.ageMs) prices = info;
      },
      onSnapshot: (snapshot) => {
        snapshots.push(snapshot);
      },
    });
  let outcome: ToolOutcome = "ok";
  let rejection: InputRejection | undefined;
  try {
    const hit = call.cacheKey ? readToolResult(call.cacheKey) : undefined;
    if (hit) {
      cached = true;
      return toolResult(hit);
    }
    const result = await body(read, noteSubject);
    const payload: Record<string, unknown> = { ...result };
    if (dataAgeMs !== null) payload.dataAsOf = new Date(Date.now() - dataAgeMs).toISOString();
    if (stale) payload.dataNotice = staleNotice(dataAgeMs, staleSource);
    if (prices) payload.priceSource = priceSource(prices);
    if (call.cacheKey && !stale) storeToolResult(call.cacheKey, payload, snapshots.flat());
    return toolResult(payload);
  } catch (error) {
    outcome = classifyError(error, context);
    if (outcome === "input_error") rejection = (error as InputError).rejection;
    if (outcome === "crash") console.error(`MCP ${call.tool} failed (request ${context.requestId})`, error);
    if (outcome === "refused") return refusedResult(error as DomainError | RouteError);
    const retryAfterSeconds =
      outcome === "upstream_error"
        ? Math.max(1, Math.ceil(((error as TarkovUpstreamError).retryAfterMs ?? DEFAULT_RETRY_AFTER_SECONDS * 1000) / 1000))
        : outcome === "busy"
          ? BUSY_RETRY_AFTER_SECONDS
          : null;
    const message =
      outcome === "input_error" || outcome === "busy"
        ? (error as Error).message
        : outcome === "crash"
          ? `${ERROR_MESSAGES.crash} Reference: ${context.requestId}.`
          : outcome === "upstream_error"
            ? `${ERROR_MESSAGES.upstream_error} Try again in ${retryAfterSeconds} seconds.`
            : ERROR_MESSAGES[outcome];
    const details = {
      code: ERROR_CODES[outcome],
      // Input errors need a different request; a crash is a bug, so the same call would fail again.
      retryable: outcome === "upstream_error" || outcome === "timeout" || outcome === "busy",
      ...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}),
      ...(outcome === "input_error" && (error as InputError).details ? { details: (error as InputError).details } : {}),
    };
    return {
      isError: true,
      content: [
        { type: "text", text: message },
        { type: "text", text: JSON.stringify({ error: details }) },
      ],
      _meta: { [ERROR_META_KEY]: details },
    };
  } finally {
    const durationMs = performance.now() - startedAt;
    recordUsage(
      {
        name: "mcp.tool_call",
        tool: call.tool,
        subject,
        gameMode: call.gameMode,
        // The usage stats count a busy server as a refusal (their outcomes are fixed).
        outcome: outcome === "busy" ? "refused" : outcome,
        duration: durationBucket(durationMs),
        country: context.usage?.country,
      },
      context.usage?.identity
    );
    console.info(
      JSON.stringify({
        event: "mcp_tool_call",
        requestId: context.requestId,
        tool: call.tool,
        signedIn: context.userId !== undefined,
        gameMode: call.gameMode ?? null,
        outcome,
        durationMs: Math.round(durationMs),
        stale,
        dataAgeSeconds: dataAgeMs === null ? null : Math.round(dataAgeMs / 1000),
        cached,
        // Why an input error refused a reference, without the reference: "other" for errors that don't say.
        ...(outcome === "input_error" ? { rejection: rejection ?? { reason: "other", offered: null } } : {}),
      })
    );
  }
}

function toolResult(payload: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload };
}

/**
 * Prices confirmed within this, by a check that didn't fail, count as live: tarkov.dev publishes about
 * every 10 minutes, and the refresher confirms them about a minute after each (refresh-schedule.ts).
 */
const LIVE_PRICE_AGE_MS = 12 * 60_000;

/** Where a result's prices came from: live, a cached copy, or the copy bundled with the server, and how old they are. */
function priceSource({ source, ageMs, stale }: PriceSourceInfo) {
  const kind = source === "snapshot" ? "snapshot" : !stale && ageMs <= LIVE_PRICE_AGE_MS ? "live" : "cached";
  return { kind, ageSeconds: Math.round(ageMs / 1000) };
}

function staleNotice(dataAgeMs: number | null, source: DataSource) {
  const minutes = dataAgeMs === null ? null : Math.max(1, Math.round(dataAgeMs / 60_000));
  const age =
    minutes === null
      ? ""
      : ` from about ${
          minutes < 90
            ? `${minutes} minute${minutes === 1 ? "" : "s"}`
            : minutes < 48 * 60
              ? `${Math.round(minutes / 60)} hours`
              : `${Math.round(minutes / (24 * 60))} days`
        } ago`;
  const copy = source === "deployment" ? "the copy bundled with this server" : "cached data";
  return `Fresh tarkov.dev data couldn't be fetched in time, so this uses ${copy}${age}. Prices may have changed.`;
}

/**
 * A request the library or a plan refused (§13): forbidden, limit (with details.limit and used),
 * conflict (with fields, yours and theirs), rate_limited (retryable, with retryAfterSeconds), and
 * not found, gone or invalid as invalid_input.
 */
function refusedResult(error: DomainError | RouteError): CallToolResult {
  const code = error instanceof DomainError ? error.code : (error.code ?? "invalid");
  const details = error.details;
  const mapped = code === "forbidden" || code === "unauthenticated" ? "forbidden" : code === "limit" || code === "conflict" || code === "rate_limited" ? code : "invalid_input";
  const retryAfterSeconds = typeof details?.retryAfterSeconds === "number" ? details.retryAfterSeconds : null;
  const object = {
    code: mapped,
    retryable: mapped === "rate_limited",
    ...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}),
    ...(details && mapped !== "rate_limited" ? { details } : {}),
  };
  return {
    isError: true,
    content: [
      { type: "text", text: error.message },
      { type: "text", text: JSON.stringify({ error: object }) },
    ],
    _meta: { [ERROR_META_KEY]: object },
  };
}

function classifyError(error: unknown, context: ToolContext): Exclude<ToolOutcome, "ok"> {
  if (error instanceof InputError) return "input_error";
  if (error instanceof OptimizerBusyError) return "busy";
  if (error instanceof DomainError || (error instanceof RouteError && error.code)) return "refused";
  if (error instanceof TarkovUpstreamError) return "upstream_error";
  const aborted = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  if (context.signal.aborted || aborted) return "timeout";
  // Anything else is a bug, including the adapter rejecting a request (TarkovRequestError),
  // since tools validate their own input.
  return "crash";
}

const nextTurn: (callback: () => void) => void =
  typeof setImmediate === "function" ? (callback) => setImmediate(callback) : (callback) => setTimeout(callback, 0);

/**
 * Lets other requests run between the items of a long list, then stops if the request has
 * ended or its deadline has passed. Synchronous work can't be interrupted, so loops over
 * many inputs call this between inputs.
 */
export async function betweenItems(signal: AbortSignal) {
  await new Promise<void>((resolve) => nextTurn(resolve));
  signal.throwIfAborted();
}

export function round(value: number | null | undefined, digits = 0): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export { InputError };
export type { GameMode };
