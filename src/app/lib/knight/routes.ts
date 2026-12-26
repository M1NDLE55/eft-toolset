// Knight's API: today's chat (GET /api/knight), earlier days one at a time (GET
// /api/knight/history), a streamed turn (POST /api/knight/chat), the player's answer to a
// confirmation card (POST /api/knight/confirm), clearing the chat (DELETE /api/knight) and rating a
// reply (POST and DELETE /api/knight/feedback).
import { knightFeedbackObject, userObject, type Remote } from "@/app/lib/durable/access";
import type { UserDO } from "@/app/lib/durable/user-do";
import { clampTzOffset } from "@/app/lib/durable/user-store";
import { signalWithDeadline } from "@/app/lib/mcp/context";
import { gameModeOf as cookieGameMode } from "@/app/lib/server/page-cache";
import { platform } from "@/app/lib/server/platform";
import { bindings, fail, json, limitIp, readJson, requireSameOrigin, route, unwrapOutcome } from "@/app/lib/sharing/server/http";
import { knightFeedbackAdminIds } from "@/app/lib/usage/admin";
import { recordRequestUsage } from "@/app/lib/usage/record";
import { requireUser, withSession } from "@/app/lib/sharing/server/session";
import { isGameMode, type GameMode } from "@/components/game-mode/mode";
import type {
  KnightChatRequest,
  KnightClearResponse,
  KnightConfirmRequest,
  KnightConfirmResponse,
  KnightDisplayMessage,
  KnightFeedbackDeleteResponse,
  KnightFeedbackRating,
  KnightFeedbackReason,
  KnightFeedbackResponse,
  KnightHistoryResponse,
  KnightPublicCard,
  KnightQuota,
  KnightSseEvent,
  KnightStateResponse,
} from "./api-types.ts";
import { isKnightFeedbackReason, KNIGHT_FEEDBACK_COMMENT_MAX, KNIGHT_MAX_MESSAGE } from "./api-types.ts";
import { buildTurnTrace } from "./feedback-snapshot.ts";
import { knightToolLabel } from "./tool-labels.ts";
import { resolveConfirmation } from "./confirm.ts";
import { DEFAULT_MODEL, runKnight, upstreamErrorSummary, type KnightRunResult } from "./engine.ts";
import { normalizeMcpResult } from "./tools.ts";
import {
  cachedAssetLookup,
  chargeSharedKnight,
  displayId,
  DurablePendingActionStore,
  fleaUnlockLevel,
  inProcessMcp,
  knightApiKey,
  knightLimits,
  knightOrigin,
  publicCard,
  readPlayer,
  restoreSession,
  serializeSession,
  type StoredKnight,
} from "./worker.ts";

/** A whole turn (several model calls and tools) stops here. */
const TURN_DEADLINE_MS = 110_000;
/** The turn lock outlives the turn's deadline, so it never lapses while a turn still runs. */
const TURN_LOCK_MS = 120_000;
const CONFIRM_LOCK_MS = 60_000;

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

const BUSY_MESSAGE = "Knight is still answering your last message. Wait for it to finish.";
/** The deployment a turn ran on, for its trace (vite.config.ts sets it at build time). */
const BUILD_ID: string | undefined = import.meta.env.EFT_BUILD_ID;

function requestGameMode(request: Request, given?: unknown): GameMode {
  if (isGameMode(given)) return given;
  const query = new URL(request.url).searchParams.get("gameMode");
  return isGameMode(query) ? query : cookieGameMode(request);
}

/** Cards still marked pending in the log whose action is gone (expired, or settled elsewhere) show as expired. */
function withCardStatuses(display: readonly KnightDisplayMessage[], pendingIds: ReadonlySet<string>): KnightDisplayMessage[] {
  return display.map((message) =>
    message.cards?.some((card) => card.status === "pending" && !pendingIds.has(card.actionId))
      ? { ...message, cards: message.cards.map((card) => (card.status === "pending" && !pendingIds.has(card.actionId) ? { ...card, status: "expired" as const } : card)) }
      : message
  );
}

async function pendingCards(store: DurablePendingActionStore): Promise<KnightPublicCard[]> {
  return (await store.list()).map((action) => publicCard(action.card));
}

// ---------- GET /api/knight ----------

/** A whole number of milliseconds since the epoch in the query, or undefined when absent or not one. */
function queryEpochMs(request: Request, name: string): number | undefined {
  const raw = new URL(request.url).searchParams.get(name)?.trim();
  if (!raw || !/^\d{1,16}$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

function utcMidnight(now = Date.now()) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * The log from `?since=` (epoch ms; the page sends its local midnight) on, or from today's UTC
 * midnight without one, with whether anything is older, and the session's state.
 */
export function getKnight(request: Request) {
  return route(async () => {
    const session = await requireUser(request);
    await limitIp(request, "web");
    const env = bindings();
    const user = userObject(env, session.userId);
    const gameMode = requestGameMode(request);
    const store = new DurablePendingActionStore(user, session.userId);
    const now = Date.now();
    const given = queryEpochMs(request, "since");
    const since = given === undefined ? utcMidnight(now) : Math.min(given, now);
    const rawOffset = new URL(request.url).searchParams.get("tzOffset")?.trim();
    const tzOffset = rawOffset && /^-?\d{1,4}$/.test(rawOffset) ? Number(rawOffset) : undefined;
    const [initialPage, cards, quota, player] = await Promise.all([user.knightMessagesSince(since), pendingCards(store), user.knightQuota(knightLimits()), readPlayer(env, session.userId, gameMode)]);
    // On a fresh day with earlier history, preload the previous active day in the same request so
    // scrolling up glides smoothly into yesterday instead of snapping abruptly.
    const page =
      initialPage.messages.length === 0 && initialPage.hasEarlier && tzOffset !== undefined && Number.isSafeInteger(tzOffset)
        ? await user.knightPreviousDay(since, tzOffset)
        : initialPage;
    const body: KnightStateResponse = {
      messages: withCardStatuses(page.messages, new Set(cards.map((card) => card.actionId))),
      hasEarlier: page.hasEarlier,
      pendingCards: cards,
      quota,
      configured: knightApiKey() !== undefined,
      playerSummary: player.summary,
    };
    return withSession(json(body), session);
  });
}

// ---------- GET /api/knight/history ----------

/**
 * The latest day with messages before `?before=` (epoch ms), in the player's time zone
 * (`?tzOffset=`, Date.prototype.getTimezoneOffset's minutes; UTC without one).
 */
export function getKnightHistory(request: Request) {
  return route(async () => {
    const session = await requireUser(request);
    await limitIp(request, "web");
    const before = queryEpochMs(request, "before");
    if (before === undefined || before <= 0) fail("invalid", "before must be a time in epoch milliseconds.");
    const rawOffset = new URL(request.url).searchParams.get("tzOffset")?.trim();
    if (rawOffset && !/^[-+]?\d{1,5}$/.test(rawOffset)) fail("invalid", "tzOffset must be a whole number of minutes.");
    const tzOffset = clampTzOffset(rawOffset ? Number(rawOffset) : 0);
    const user = userObject(bindings(), session.userId);
    const store = new DurablePendingActionStore(user, session.userId);
    const [page, cards] = await Promise.all([user.knightPreviousDay(before, tzOffset), pendingCards(store)]);
    const body: KnightHistoryResponse = { messages: withCardStatuses(page.messages, new Set(cards.map((card) => card.actionId))), hasEarlier: page.hasEarlier };
    return withSession(json(body), session);
  });
}

// ---------- DELETE /api/knight ----------

export function deleteKnight(request: Request) {
  return route(async () => {
    requireSameOrigin(request);
    const session = await requireUser(request);
    await limitIp(request, "web");
    const user = userObject(bindings(), session.userId);
    // A turn still running finds its lock gone and doesn't save the old chat back.
    await user.clearKnight();
    const body: KnightClearResponse = { cleared: true, quota: await user.knightQuota(knightLimits()) };
    return withSession(json(body), session);
  });
}

// ---------- POST /api/knight/chat ----------

function quotaRefusal(quota: KnightQuota, reason: "daily" | "minute" | undefined) {
  const retryAfterSec = quota.retryAfterSec ?? 60;
  const message =
    reason === "daily"
      ? `That's today's ${quota.dailyLimit} messages to Knight. The limit resets at midnight UTC.`
      : `Knight takes at most ${quota.perMinuteLimit} messages a minute. Try again in ${retryAfterSec} seconds.`;
  return json({ error: { code: "rate_limited", message, details: { retryAfterSeconds: retryAfterSec, reason: reason ?? "minute" } }, quota }, 429, {
    "Retry-After": String(retryAfterSec),
  });
}

export function postKnightChat(request: Request) {
  return route(async () => {
    requireSameOrigin(request);
    const session = await requireUser(request);
    await limitIp(request, "web");
    const body = await readJson<Partial<KnightChatRequest>>(request, 16 * 1024);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (body && Object.keys(body).some((key) => key !== "message" && key !== "gameMode")) fail("invalid", "Unexpected chat field.");
    if (!message) fail("invalid", "Write a message for Knight.");
    if (message.length > KNIGHT_MAX_MESSAGE) fail("invalid", `Messages to Knight are at most ${KNIGHT_MAX_MESSAGE} characters.`);
    if (body.gameMode !== undefined && !isGameMode(body.gameMode)) fail("invalid", "gameMode must be regular, pve or pvp-season.");
    const gameMode = requestGameMode(request, body.gameMode);
    const apiKey = knightApiKey();
    if (!apiKey) return json({ error: { code: "unavailable", message: "Knight isn't switched on here yet." } }, 503);

    const env = bindings();
    const user = userObject(env, session.userId);
    const limits = knightLimits();
    const lock = await user.acquireKnightLock(TURN_LOCK_MS);
    if (!lock.acquired || !lock.lockToken) return json({ error: { code: "conflict", message: BUSY_MESSAGE } }, 409);
    const lockToken = lock.lockToken;
    let charge: Awaited<ReturnType<Remote<UserDO>["chargeKnight"]>>;
    try {
      charge = await user.chargeKnight(limits);
      if (charge.allowed) {
        const retry = await chargeSharedKnight(request, env).catch(async (error) => {
          await user.refundKnight();
          throw error;
        });
        if (retry) {
          await user.refundKnight();
          await user.releaseKnightLock(lockToken);
          return json({ error: { code: "rate_limited", message: "Knight has reached a shared usage limit.", details: { retryAfterSeconds: retry } } }, 429, {
            "Retry-After": String(retry),
          });
        }
      }
    } catch (error) {
      await user.releaseKnightLock(lockToken);
      throw error;
    }
    if (!charge.allowed) {
      await user.releaseKnightLock(lockToken);
      return quotaRefusal(charge.quota, charge.reason);
    }

    const encoder = new TextEncoder();
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();
    let open = true;
    const send = async (event: KnightSseEvent) => {
      if (!open) return;
      try {
        await writer.write(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
      } catch {
        // The browser went away; the turn still finishes and is saved.
        open = false;
      }
    };
    const turn = runTurn({ request, user, userId: session.userId, env, gameMode, message, apiKey, lockToken, limits, send }).finally(async () => {
      await user.releaseKnightLock(lockToken).catch((error) => console.error("Knight lock release failed", error));
      open = false;
      await writer.close().catch(() => undefined);
    });
    // The turn keeps running (and saves) if the browser disconnects.
    platform().waitUntil(turn);
    return withSession(new Response(readable, { headers: SSE_HEADERS }), session);
  });
}

interface TurnInput {
  request: Request;
  user: Remote<UserDO>;
  userId: string;
  env: ReturnType<typeof bindings>;
  gameMode: GameMode;
  message: string;
  apiKey: string;
  lockToken: string;
  limits: ReturnType<typeof knightLimits>;
  send: (event: KnightSseEvent) => Promise<void>;
}

async function runTurn(input: TurnInput) {
  const { request, user, userId, env, gameMode, message, apiKey, lockToken, limits, send } = input;
  let produced = false;
  let ranTools = false;
  try {
    const mcp = inProcessMcp(request, userId);
    const store = new DurablePendingActionStore(user, userId);
    const [stored, player, fleaLevel] = await Promise.all([user.knightThread(), readPlayer(env, userId, gameMode), fleaUnlockLevel(gameMode)]);
    // After KNIGHT_IDLE_RESET_MS without a turn, the model starts from a fresh context; the log stays.
    const restored = restoreSession(stored as Partial<StoredKnight> | null, { gameMode, mcp, store, owner: userId, site: knightOrigin(request), assets: cachedAssetLookup(), player: player.summary, fleaUnlockLevel: fleaLevel });
    // The cost and wiki notes belong to the reply of the turn that used those tools.
    restored.session.flags = { buildReturned: false, wikiRan: false };
    restored.session.usedFleaBuild = false;
    const userMessage: KnightDisplayMessage = { id: displayId("u"), role: "user", content: message, createdAt: Date.now() };
    // Deltas are sent in order, without holding up the model stream.
    let chain = Promise.resolve();
    const queue = (event: KnightSseEvent) => {
      chain = chain.then(() => send(event));
    };
    const result: KnightRunResult = await runKnight({
      conversation: [...restored.messages, { role: "user", content: message }],
      player: player.context,
      mcp,
      apiKey,
      session: restored.session,
      onDelta: (text) => {
        produced = true;
        queue({ type: "delta", text });
      },
      onToolStart: (name) => {
        ranTools = true;
        queue({ type: "tool", name, label: knightToolLabel(name) });
      },
      // Cards come from the tools' own data: nothing extra reaches the model.
      onVisual: (visual) => queue({ type: "visual", visual }),
      signal: signalWithDeadline(request.signal, TURN_DEADLINE_MS),
      site: restored.session.links.site,
    });
    await chain;
    if (result.error) console.error("Knight turn failed upstream", upstreamErrorSummary(result.error));
    if (result.error && !produced && !ranTools && !result.rawReply) {
      // Nothing happened: the turn is given back and nothing is saved.
      await user.refundKnight();
      await send({ type: "error", code: "upstream_unavailable", message: "Knight couldn't reach the radio. Try again in a moment.", quota: await user.knightQuota(limits) });
      return;
    }
    const toolsUsed = [...new Set(result.toolCalls.map((call) => call.name))];
    const reply: KnightDisplayMessage = {
      id: displayId("a"),
      role: "assistant",
      content: result.reply,
      createdAt: Date.now(),
      ...(result.pendingConfirmations.length ? { cards: result.pendingConfirmations.map((card) => publicCard(card)) } : {}),
      ...(toolsUsed.length ? { toolsUsed } : {}),
      ...(result.visuals.length ? { visuals: result.visuals } : {}),
    };
    // The turn's technical trace (tools, timings, model), kept a day for a rating's snapshot. A
    // trace that can't be made never costs the reply.
    let trace: { messageId: string; json: string } | undefined;
    try {
      trace = { messageId: reply.id, json: buildTurnTrace(result, { model: DEFAULT_MODEL, buildId: BUILD_ID, player: player.summary }) };
    } catch (error) {
      console.error("Knight trace failed", error);
    }
    // Only while this turn still holds the lock: a turn whose chat was cleared meanwhile saves nothing.
    if (await user.knightAppendMessages([userMessage, reply], lockToken, trace)) {
      await user.saveKnightThread(serializeSession(restored.session, result.messages), lockToken);
    }
    const [cards, quota] = await Promise.all([pendingCards(store), user.knightQuota(limits)]);
    await send({ type: "done", message: reply, pendingCards: cards, quota });
  } catch (error) {
    console.error("Knight turn failed", error);
    if (!produced && !ranTools) await user.refundKnight().catch(() => undefined);
    const quota = await user.knightQuota(limits).catch(() => undefined);
    await send({ type: "error", code: "internal", message: "Knight's comms dropped. Try again.", ...(quota ? { quota } : {}) });
  }
}

// ---------- POST /api/knight/confirm ----------

/** A failed tool's message, for the player: its first sentence, without the error JSON. */
function failureText(text: string) {
  const line = text.split("\n")[0]?.replace(/^MCP error -?\d+:\s*/, "").trim() ?? "";
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}

export function postKnightConfirm(request: Request) {
  return route(async () => {
    requireSameOrigin(request);
    const session = await requireUser(request);
    await limitIp(request, "web");
    const body = await readJson<Partial<KnightConfirmRequest>>(request, 4 * 1024);
    const actionId = typeof body?.actionId === "string" ? body.actionId.trim() : "";
    if (!actionId || actionId.length > 128) fail("invalid", "actionId is missing.");
    if (body.decision !== "accept" && body.decision !== "deny") fail("invalid", "decision must be accept or deny.");
    const decision = body.decision;

    const user = userObject(bindings(), session.userId);
    const store = new DurablePendingActionStore(user, session.userId);
    const lock = await user.acquireKnightLock(CONFIRM_LOCK_MS);
    if (!lock.acquired || !lock.lockToken) return json({ error: { code: "conflict", message: BUSY_MESSAGE } }, 409);
    try {
      const resolved = await resolveConfirmation(store, actionId, decision, inProcessMcp(request, session.userId), { owner: session.userId });
      let status: KnightConfirmResponse["status"];
      let summary: string;
      if (resolved.status === "not_found" || resolved.status === "forbidden") {
        status = "not_found";
        summary = "That confirmation card isn't there any more.";
      } else if (resolved.status === "executed") {
        const outcome = normalizeMcpResult(resolved.result);
        status = outcome.ok ? "executed" : "failed";
        summary = outcome.ok ? `Done: ${resolved.title}.` : `Failed: ${resolved.title}. ${failureText(outcome.text)}`.trim();
      } else if (resolved.status === "cancelled") {
        status = "cancelled";
        summary = `Cancelled: ${resolved.title}. Nothing was changed.`;
      } else if (resolved.status === "expired") {
        status = "expired";
        summary = `Expired: ${resolved.title}. Ask Knight again if you still want it.`;
      } else {
        status = "already_settled";
        summary = "That card was already answered.";
      }

      let systemMessage: KnightDisplayMessage | undefined;
      if (status !== "not_found" && status !== "already_settled") {
        systemMessage = { id: displayId("s"), role: "system", content: summary, createdAt: Date.now() };
        await user.knightUpdateCardStatus(actionId, status, summary);
        await user.knightAppendMessages([systemMessage], lock.lockToken);
      }
      const response: KnightConfirmResponse = { actionId, status, summary, ...(systemMessage ? { systemMessage } : {}), pendingCards: await pendingCards(store) };
      return withSession(json(response), session);
    } finally {
      await user.releaseKnightLock(lock.lockToken);
    }
  });
}

// ---------- POST and DELETE /api/knight/feedback ----------

const FEEDBACK_KEYS = new Set(["messageId", "rating", "reason", "comment"]);
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const NOT_RATEABLE = "That reply isn't in your chat any more.";

function feedbackMessageId(value: unknown): string {
  if (typeof value !== "string" || !MESSAGE_ID.test(value)) fail("invalid", "messageId is missing.");
  return value;
}

interface FeedbackInput {
  messageId: string;
  rating: KnightFeedbackRating;
  /** undefined: unchanged; null: cleared. */
  reason: KnightFeedbackReason | null | undefined;
  comment: string | null | undefined;
}

function readFeedback(body: unknown): FeedbackInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) fail("invalid", "The request body must be an object.");
  const fields = body as Record<string, unknown>;
  if (Object.keys(fields).some((key) => !FEEDBACK_KEYS.has(key))) fail("invalid", "Unexpected feedback field.");
  const messageId = feedbackMessageId(fields.messageId);
  if (fields.rating !== "up" && fields.rating !== "down") fail("invalid", "rating must be up or down.");
  const rating = fields.rating;
  if (fields.reason !== undefined && fields.reason !== null && !isKnightFeedbackReason(fields.reason)) fail("invalid", "That isn't a feedback reason.");
  let comment: string | null | undefined;
  if (fields.comment === undefined || fields.comment === null) comment = fields.comment;
  else if (typeof fields.comment !== "string") fail("invalid", "comment must be text.");
  else {
    comment = fields.comment.trim();
    if (comment.length > KNIGHT_FEEDBACK_COMMENT_MAX) fail("invalid", `Notes are at most ${KNIGHT_FEEDBACK_COMMENT_MAX} characters.`);
    if (!comment) comment = null;
  }
  // A thumbs-up has no reason.
  const reason = rating === "up" ? null : (fields.reason as KnightFeedbackReason | null | undefined);
  return { messageId, rating, reason, comment };
}

/**
 * Rates a saved reply. The first rating of a reply sends a frozen snapshot of it and the chat session
 * before it (up to the 8-hour context window, redacted) for review, under an opaque owner token, and
 * counts one anonymous usage event. Flipping it, or adding a reason or note, changes the stored
 * rating without a new snapshot or event. While no reviewer is set up (KNIGHT_FEEDBACK_ADMIN_USER_IDS)
 * the rating is kept on the reply only.
 */
export function postKnightFeedback(request: Request) {
  return route(async () => {
    requireSameOrigin(request);
    const session = await requireUser(request);
    await limitIp(request, "web");
    const input = readFeedback(await readJson(request, 4 * 1024));
    const env = bindings();
    const user = userObject(env, session.userId);
    const message = await user.knightMessageFeedback(input.messageId);
    if (!message || message.role !== "assistant") fail("not_found", NOT_RATEABLE);
    const created = message.feedback === null;
    const flip = !created && message.feedback !== input.rating;
    // New ratings are limited (each sends a snapshot); a note costs a little; flips and undo never.
    const rate = created ? "knightFeedback" : flip ? null : "knightFeedbackNotes";
    if (rate) unwrapOutcome(await user.charge(rate));
    let snapshotStored = false;
    try {
      if (knightFeedbackAdminIds().size > 0) {
        const ownerToken = await user.knightFeedbackOwnerToken();
        const feedback = knightFeedbackObject(env);
        const change = { rating: input.rating, ...(input.reason !== undefined ? { reason: input.reason } : {}), ...(input.comment !== undefined ? { comment: input.comment } : {}) };
        const updated = created ? null : unwrapOutcome(await feedback.update(ownerToken, input.messageId, change));
        if (!updated) {
          // First rating, or the snapshot is missing (review was switched on after the reply was rated).
          const snapshot = await user.knightFeedbackSnapshot(input.messageId);
          if (!snapshot) fail("not_found", NOT_RATEABLE);
          unwrapOutcome(
            await feedback.submit({
              ownerToken,
              messageId: input.messageId,
              rating: input.rating,
              reason: input.reason ?? null,
              comment: input.comment ?? null,
              snapshot: snapshot.snapshot,
              messageCreatedAt: snapshot.messageCreatedAt,
              hasTrace: snapshot.hasTrace,
            })
          );
        }
        snapshotStored = true;
        if (!(await user.knightSetMessageFeedback(input.messageId, input.rating))) {
          // The chat was cleared meanwhile: nothing is left to undo from, so nothing is kept.
          await feedback.deleteForMessage(ownerToken, input.messageId);
          fail("not_found", NOT_RATEABLE);
        }
      } else if (!(await user.knightSetMessageFeedback(input.messageId, input.rating))) {
        fail("not_found", NOT_RATEABLE);
      }
    } catch (error) {
      if (rate) await user.refund(rate).catch(() => undefined);
      throw error;
    }
    if (created) recordRequestUsage(request, { name: input.rating === "up" ? "knight.feedback_up" : "knight.feedback_down" }, session.userId);
    const body: KnightFeedbackResponse = { saved: true, rating: input.rating, snapshotStored, created };
    return withSession(json(body), session);
  });
}

/**
 * Undo: deletes the snapshot first, then the rating on the reply, so a failure part way leaves the
 * reply still rated and Undo can be tried again. Never rate limited beyond the IP pool. The message
 * id comes from `?messageId=` or a JSON body.
 */
export function deleteKnightFeedback(request: Request) {
  return route(async () => {
    requireSameOrigin(request);
    const session = await requireUser(request);
    await limitIp(request, "web");
    const query = new URL(request.url).searchParams.get("messageId");
    let messageId: string;
    if (query !== null) messageId = feedbackMessageId(query);
    else {
      const body = await readJson<Record<string, unknown>>(request, 1024);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "messageId")) fail("invalid", "Send { messageId }.");
      messageId = feedbackMessageId(body.messageId);
    }
    const env = bindings();
    const user = userObject(env, session.userId);
    const message = await user.knightMessageFeedback(messageId);
    if (!message || message.role !== "assistant") fail("not_found", NOT_RATEABLE);
    const ownerToken = await user.readKnightFeedbackOwnerToken();
    if (ownerToken) await knightFeedbackObject(env).deleteForMessage(ownerToken, messageId);
    await user.knightSetMessageFeedback(messageId, null);
    const body: KnightFeedbackDeleteResponse = { deleted: true };
    return withSession(json(body), session);
  });
}
