"use client";

import { useEffect, useRef, useState } from "react";
import type { GameMode } from "@/components/game-mode/mode";
import type {
  KnightCardStatus,
  KnightChatRequest,
  KnightConfirmRequest,
  KnightConfirmResponse,
  KnightDisplayMessage,
  KnightFeedbackRating,
  KnightFeedbackReason,
  KnightFeedbackRequest,
  KnightHistoryResponse,
  KnightPublicCard,
  KnightQuota,
  KnightSseEvent,
  KnightStateResponse,
  KnightVisual,
} from "@/app/lib/knight/api-types";
import { KNIGHT_MAX_MESSAGE } from "@/app/lib/knight/api-types";
import { mergeVisual } from "@/app/lib/knight/visual-merge";
import { KnightSseParser, formatWait, readKnightError, type KnightHttpError } from "@/app/lib/knight/sse-client";

/**
 * The /knight chat's state and its calls to the Worker. Knight is one continuous radio channel: the
 * page opens on today's messages (GET /api/knight?since=<local midnight>), earlier days come in one
 * at a time as the player scrolls up (GET /api/knight/history), a reply streams in (POST
 * /api/knight/chat, server-sent events) and Accept/Deny settles a confirmation card (POST
 * /api/knight/confirm).
 */

type KnightLoad = { status: "loading" } | { status: "unauthorized" } | { status: "error"; message: string } | { status: "ready" };

export interface KnightStreaming {
  /** The reply so far. */
  text: string;
  /** What Knight is doing right now ("Checking item intel"), while a tool runs. */
  toolLabel: string | null;
  /** Cards the reply's tools have produced so far, shown as they arrive. */
  visuals: KnightVisual[];
}

export interface KnightNotice {
  kind: "rate" | "busy" | "error" | "info";
  title: string;
  message: string;
}

export interface KnightCardUpdate {
  status: KnightCardStatus;
  resolutionSummary?: string;
}

export type KnightPlayerSummary = KnightStateResponse["playerSummary"];

/** How a rating call went: saved, refused because the reply is gone (unsaved or cleared), or failed. */
export type KnightFeedbackOutcome = "ok" | "gone" | "error";

/** Whether a reply can be rated: Knight's saved replies only, not a partial kept after a dropped stream. */
export function isRateable(message: KnightDisplayMessage) {
  return message.role === "assistant" && message.id.startsWith("a_");
}

async function feedbackErrorMessage(response: Response) {
  try {
    const body = (await response.json()) as { error?: { message?: unknown } | string };
    const message = typeof body.error === "string" ? body.error : body.error?.message;
    if (typeof message === "string" && message) return message;
  } catch {
    // Not JSON: the status says enough.
  }
  return response.status === 429 ? "Too many ratings at once. Try again in a little while." : `Feedback couldn't be saved (HTTP ${response.status}).`;
}

const JSON_HEADERS = { "content-type": "application/json", accept: "application/json" };

/** Local midnight today, in epoch ms. */
export const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** After a failed earlier-messages load, scrolling up again retries only after this long. */
const EARLIER_RETRY_MS = 3000;

let localIds = 0;
const localId = (prefix: string) => `local-${prefix}-${Date.now().toString(36)}-${++localIds}`;

/** When the day's messages come back, as a local time. */
export function knightResetTime(quota: KnightQuota | undefined | null): string {
  if (!quota?.resetAtIso) return "";
  const date = new Date(quota.resetAtIso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** What to tell the player about an error answer, and whether the composer should wait. */
function describeKnightError(error: KnightHttpError): { notice: KnightNotice; cooldownSec?: number; unconfigured?: boolean } {
  const code = error.code.toLowerCase();
  if (error.status === 429 || code.includes("rate") || code.includes("quota") || code.includes("limit")) {
    if (error.quota?.remainingDaily === 0) {
      const at = knightResetTime(error.quota);
      return {
        notice: {
          kind: "rate",
          title: "Daily limit reached",
          message: `You've used all ${error.quota.dailyLimit} of today's messages. Knight's back on the radio ${at ? `at ${at}` : "tomorrow"}.`,
        },
      };
    }
    const wait = error.retryAfterSec ?? error.quota?.retryAfterSec;
    return {
      notice: {
        kind: "rate",
        title: "Radio cooling down",
        message: wait ? `Too many messages at once. Try again in ${formatWait(wait)}.` : error.message || "Too many messages at once. Try again shortly.",
      },
      cooldownSec: wait,
    };
  }
  if (error.status === 409 || code.includes("busy") || code.includes("locked")) {
    return {
      notice: {
        kind: "busy",
        title: "Already on the radio",
        message: "Knight is still answering in another tab. Let that reply finish, then send again.",
      },
    };
  }
  if (code.includes("not_configured") || code.includes("unconfigured")) {
    return { notice: { kind: "error", title: "Radio down", message: "Knight isn't enabled on this server yet." }, unconfigured: true };
  }
  return {
    notice: {
      kind: "error",
      title: "Transmission failed",
      message: error.message || (error.status ? `Knight couldn't answer (HTTP ${error.status}). Try again.` : "Knight couldn't answer. Try again."),
    },
  };
}

export function useKnightChat({ enabled, gameMode }: { enabled: boolean; gameMode: GameMode }) {
  const [load, setLoad] = useState<KnightLoad>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [configured, setConfigured] = useState(true);
  const [messages, setMessages] = useState<KnightDisplayMessage[]>([]);
  const [pendingCards, setPendingCards] = useState<KnightPublicCard[]>([]);
  const [cardUpdates, setCardUpdates] = useState<Record<string, KnightCardUpdate>>({});
  const [busyCards, setBusyCards] = useState<Record<string, KnightConfirmRequest["decision"]>>({});
  const [quota, setQuota] = useState<KnightQuota | null>(null);
  const [playerSummary, setPlayerSummary] = useState<KnightPlayerSummary>(undefined);
  const [streaming, setStreaming] = useState<KnightStreaming | null>(null);
  const [notice, setNotice] = useState<KnightNotice | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierFailed, setEarlierFailed] = useState(false);
  // Replies being rated right now, and replies the server says can't be rated (gone from the log).
  const [feedbackBusy, setFeedbackBusy] = useState<Record<string, boolean>>({});
  const [feedbackGone, setFeedbackGone] = useState<Record<string, boolean>>({});
  const abortRef = useRef<AbortController | null>(null);
  // Mirrors of the state the earlier-messages load reads, so rapid scroll events can't double-fire it.
  const messagesRef = useRef<KnightDisplayMessage[]>([]);
  const earlierRef = useRef({ hasEarlier: false, loading: false, failedAt: 0 });
  const earlierAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // The saved conversation, once signed in (and again after Retry).
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    // A reload starts over from today: drop any earlier-messages load still in flight.
    earlierAbortRef.current?.abort();
    earlierAbortRef.current = null;
    earlierRef.current = { hasEarlier: false, loading: false, failedAt: 0 };
    const run = async () => {
      try {
        const response = await fetch(`/api/knight?since=${startOfToday()}&tzOffset=${new Date().getTimezoneOffset()}`, {
          headers: { accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 401) {
          setLoad({ status: "unauthorized" });
          return;
        }
        if (!response.ok) {
          const error = await readKnightError(response);
          setLoad({ status: "error", message: error.message || `Knight's radio is down (HTTP ${response.status}).` });
          return;
        }
        const state = (await response.json()) as KnightStateResponse;
        setMessages(state.messages ?? []);
        earlierRef.current.hasEarlier = state.hasEarlier === true;
        setHasEarlier(state.hasEarlier === true);
        setLoadingEarlier(false);
        setEarlierFailed(false);
        setPendingCards(state.pendingCards ?? []);
        setCardUpdates({});
        setQuota(state.quota ?? null);
        setConfigured(state.configured !== false);
        setPlayerSummary(state.playerSummary);
        setLoad({ status: "ready" });
      } catch (reason) {
        if (controller.signal.aborted) return;
        setLoad({ status: "error", message: reason instanceof Error && reason.message ? `Couldn't reach Knight: ${reason.message}` : "Couldn't reach Knight." });
      }
    };
    void run();
    return () => controller.abort();
  }, [enabled, reloadKey]);

  // A reply still streaming stops when the page goes away.
  useEffect(() => {
    const ref = abortRef;
    const earlier = earlierAbortRef;
    return () => {
      ref.current?.abort();
      earlier.current?.abort();
    };
  }, []);

  // After a per-minute limit, wait it out, then let the composer send again.
  useEffect(() => {
    if (cooldownUntil === null) return;
    const timer = window.setTimeout(() => {
      setCooldownUntil(null);
      setNotice((current) => (current?.kind === "rate" ? null : current));
    }, Math.max(0, cooldownUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [cooldownUntil]);

  const showError = (error: KnightHttpError) => {
    if (error.quota) setQuota(error.quota);
    const described = describeKnightError(error);
    setNotice(described.notice);
    if (described.cooldownSec) setCooldownUntil(Date.now() + described.cooldownSec * 1000);
    if (described.unconfigured) setConfigured(false);
  };

  const reload = () => setReloadKey((key) => key + 1);

  const retry = () => {
    setLoad({ status: "loading" });
    reload();
  };

  /** Sends a message and streams the reply. False if it wasn't taken (so the composer keeps the text). */
  const send = async (raw: string): Promise<boolean> => {
    const message = raw.trim();
    if (!message || streaming || abortRef.current || message.length > KNIGHT_MAX_MESSAGE) return false;
    const controller = new AbortController();
    abortRef.current = controller;
    setNotice(null);
    const userMessage: KnightDisplayMessage = { id: localId("user"), role: "user", content: message, createdAt: Date.now() };
    setMessages((current) => [...current, userMessage]);
    setStreaming({ text: "", toolLabel: null, visuals: [] });

    let text = "";
    let visuals: KnightVisual[] = [];
    let finished = false;
    let accepted = false;
    const dropUserMessage = () => setMessages((current) => current.filter((entry) => entry.id !== userMessage.id));
    const keepPartial = (note: string) => {
      if (!text.trim() && visuals.length === 0) return;
      const partial: KnightDisplayMessage = {
        id: localId("partial"),
        role: "assistant",
        content: `${text.trimEnd()}\n\n_${note}_`,
        createdAt: Date.now(),
        ...(visuals.length > 0 ? { visuals } : {}),
      };
      setMessages((current) => [...current, partial]);
    };

    const handle = (event: KnightSseEvent) => {
      switch (event.type) {
        case "tool":
          setStreaming({ text, toolLabel: event.label || event.name, visuals });
          break;
        case "visual":
          // A raid plan's card replaces the plain card streamed earlier for the same map.
          visuals = mergeVisual(visuals, event.visual);
          setStreaming((current) => ({ text, toolLabel: current?.toolLabel ?? null, visuals }));
          break;
        case "delta":
          text += event.text;
          setStreaming({ text, toolLabel: null, visuals });
          break;
        case "done": {
          finished = true;
          // The saved message carries its cards; an older server that only streamed them still keeps them.
          const message = event.message.visuals?.length || visuals.length === 0 ? event.message : { ...event.message, visuals };
          setMessages((current) => [...current, message]);
          setPendingCards(event.pendingCards ?? []);
          if (event.quota) setQuota(event.quota);
          break;
        }
        case "error":
          finished = true;
          showError({ status: 0, code: event.code, message: event.message, retryAfterSec: event.retryAfterSec, quota: event.quota });
          if (text.trim() || visuals.length > 0) keepPartial("Transmission cut.");
          else if (!accepted) dropUserMessage();
          break;
      }
    };

    try {
      const body: KnightChatRequest = { message, gameMode };
      const response = await fetch("/api/knight/chat", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status === 401) {
        dropUserMessage();
        setLoad({ status: "unauthorized" });
        return false;
      }
      if (!response.ok || !response.body) {
        dropUserMessage();
        showError(await readKnightError(response));
        return false;
      }
      accepted = true;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new KnightSseParser();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const event of parser.push(decoder.decode(value, { stream: true }))) handle(event);
      }
      for (const event of [...parser.push(decoder.decode()), ...parser.flush()]) handle(event);
      if (!finished) {
        keepPartial("Signal lost.");
        setNotice({ kind: "error", title: "Signal lost", message: "The connection dropped before Knight finished. Send again to retry." });
      }
      return true;
    } catch (reason) {
      if (controller.signal.aborted) {
        keepPartial("Stopped.");
        return true;
      }
      if (!accepted) dropUserMessage();
      else keepPartial("Signal lost.");
      setNotice({
        kind: "error",
        title: "Signal lost",
        message: reason instanceof Error && reason.message ? `Couldn't reach Knight: ${reason.message}` : "Couldn't reach Knight.",
      });
      return accepted;
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(null);
    }
  };

  const stop = () => abortRef.current?.abort();

  const confirm = async (actionId: string, decision: KnightConfirmRequest["decision"]) => {
    if (busyCards[actionId]) return;
    setBusyCards((current) => ({ ...current, [actionId]: decision }));
    try {
      const body: KnightConfirmRequest = { actionId, decision };
      const response = await fetch("/api/knight/confirm", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body), cache: "no-store" });
      if (response.status === 401) {
        setLoad({ status: "unauthorized" });
        return;
      }
      if (!response.ok) {
        showError(await readKnightError(response));
        return;
      }
      const result = (await response.json()) as KnightConfirmResponse;
      const status = result.status === "not_found" ? "expired" : result.status;
      if (status === "already_settled") {
        // Another tab answered the card. Reload the resolution unless a turn is streaming.
        if (!abortRef.current) reload();
      } else {
        setCardUpdates((current) => ({ ...current, [actionId]: { status, resolutionSummary: result.summary } }));
      }
      const systemMessage = result.systemMessage;
      if (systemMessage) setMessages((current) => (current.some((entry) => entry.id === systemMessage.id) ? current : [...current, systemMessage]));
      setPendingCards(result.pendingCards ?? []);
    } catch (reason) {
      setNotice({
        kind: "error",
        title: "Action not sent",
        message: reason instanceof Error && reason.message ? `Couldn't reach Knight: ${reason.message}` : "Couldn't reach Knight.",
      });
    } finally {
      setBusyCards((current) => {
        const next = { ...current };
        delete next[actionId];
        return next;
      });
    }
  };

  const setFeedback = (messageId: string, feedback: KnightFeedbackRating | undefined) =>
    setMessages((current) =>
      current.map((entry) => {
        if (entry.id !== messageId) return entry;
        const next = { ...entry };
        if (feedback) next.feedback = feedback;
        else delete next.feedback;
        return next;
      })
    );

  /** One call to the feedback route, with the reply's controls marked busy and errors shown. */
  const feedbackCall = async (messageId: string, init: RequestInit, onSuccess: () => void, onFailure: () => void): Promise<KnightFeedbackOutcome> => {
    setFeedbackBusy((current) => ({ ...current, [messageId]: true }));
    try {
      const response = await fetch("/api/knight/feedback", { ...init, headers: JSON_HEADERS, cache: "no-store" });
      if (response.status === 401) {
        onFailure();
        setLoad({ status: "unauthorized" });
        return "error";
      }
      if (response.status === 404) {
        onFailure();
        setFeedbackGone((current) => ({ ...current, [messageId]: true }));
        return "gone";
      }
      if (!response.ok) {
        onFailure();
        setNotice({ kind: "error", title: "Feedback not sent", message: await feedbackErrorMessage(response) });
        return "error";
      }
      onSuccess();
      return "ok";
    } catch (reason) {
      onFailure();
      setNotice({
        kind: "error",
        title: "Feedback not sent",
        message: reason instanceof Error && reason.message ? `Couldn't reach Knight: ${reason.message}` : "Couldn't reach Knight.",
      });
      return "error";
    } finally {
      setFeedbackBusy((current) => {
        const next = { ...current };
        delete next[messageId];
        return next;
      });
    }
  };

  /**
   * Rates a saved reply. The rating it already has, clicked again, is an undo; the other one flips it.
   * Shown at once, and put back if the server refuses.
   */
  const rate = async (messageId: string, rating: KnightFeedbackRating): Promise<KnightFeedbackOutcome> => {
    const message = messagesRef.current.find((entry) => entry.id === messageId);
    if (!message || !isRateable(message) || feedbackBusy[messageId] || feedbackGone[messageId]) return "error";
    const previous = message.feedback;
    if (previous === rating) {
      setFeedback(messageId, undefined);
      return feedbackCall(messageId, { method: "DELETE", body: JSON.stringify({ messageId }) }, () => undefined, () => setFeedback(messageId, previous));
    }
    setFeedback(messageId, rating);
    const body: KnightFeedbackRequest = { messageId, rating };
    return feedbackCall(messageId, { method: "POST", body: JSON.stringify(body) }, () => undefined, () => setFeedback(messageId, previous));
  };

  /** A thumbs-down's reason and note. Undefined leaves one as it is. */
  const saveFeedbackNote = async (messageId: string, note: { reason?: KnightFeedbackReason | null; comment?: string | null }): Promise<KnightFeedbackOutcome> => {
    const message = messagesRef.current.find((entry) => entry.id === messageId);
    if (!message || message.feedback !== "down" || feedbackBusy[messageId] || feedbackGone[messageId]) return "error";
    const body: KnightFeedbackRequest = { messageId, rating: "down", ...note };
    return feedbackCall(messageId, { method: "POST", body: JSON.stringify(body) }, () => undefined, () => undefined);
  };

  /** Loads the day of messages before the oldest one shown, and puts it above. */
  const loadEarlier = async () => {
    const guard = earlierRef.current;
    if (!guard.hasEarlier || guard.loading || Date.now() - guard.failedAt < EARLIER_RETRY_MS) return;
    guard.loading = true;
    setLoadingEarlier(true);
    setEarlierFailed(false);
    const controller = new AbortController();
    earlierAbortRef.current = controller;
    const oldest = messagesRef.current[0];
    const before = oldest ? oldest.createdAt : startOfToday();
    let failed = false;
    try {
      const response = await fetch(`/api/knight/history?before=${before}&tzOffset=${new Date().getTimezoneOffset()}`, {
        headers: { accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        guard.hasEarlier = false;
        setHasEarlier(false);
        setLoad({ status: "unauthorized" });
        return;
      }
      if (!response.ok) {
        failed = true;
        return;
      }
      const history = (await response.json()) as KnightHistoryResponse;
      if (controller.signal.aborted) return;
      const older = history.messages ?? [];
      setMessages((current) => {
        const seen = new Set(current.map((entry) => entry.id));
        const fresh = older.filter((entry) => !seen.has(entry.id));
        return fresh.length > 0 ? [...fresh, ...current] : current;
      });
      guard.hasEarlier = history.hasEarlier === true;
      setHasEarlier(history.hasEarlier === true);
    } catch {
      if (!controller.signal.aborted) failed = true;
    } finally {
      // A reload (or leaving the page) owns the state now; only the load still current settles it.
      if (earlierAbortRef.current === controller) {
        earlierAbortRef.current = null;
        guard.loading = false;
        if (failed) guard.failedAt = Date.now();
        setEarlierFailed(failed);
        setLoadingEarlier(false);
      }
    }
  };

  return {
    load,
    retry,
    configured,
    messages,
    pendingCards,
    cardUpdates,
    busyCards,
    quota,
    playerSummary,
    streaming,
    notice,
    dismissNotice: () => setNotice(null),
    coolingDown: cooldownUntil !== null,
    hasEarlier,
    loadingEarlier,
    earlierFailed,
    loadEarlier,
    send,
    stop,
    confirm,
    feedbackBusy,
    feedbackGone,
    rate,
    saveFeedbackNote,
  };
}

/**
 * A card as it stands now: the answer to Accept/Deny if there was one, else the server's pending
 * copy, else the message's own. A card the message still calls pending that the server no longer
 * lists as pending has lapsed.
 */
export function currentCard(card: KnightPublicCard, pending: Map<string, KnightPublicCard>, updates: Record<string, KnightCardUpdate>): KnightPublicCard {
  const update = updates[card.actionId];
  if (update) return { ...card, ...update };
  const live = pending.get(card.actionId);
  if (live) return { ...card, ...live };
  if (card.status === "pending") return { ...card, status: "expired" };
  return card;
}
