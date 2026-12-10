"use client";

import { useEffect, useRef, useState } from "react";
import type { GameMode } from "@/components/game-mode/mode";
import type {
  KnightCardStatus,
  KnightChatRequest,
  KnightClearResponse,
  KnightConfirmRequest,
  KnightConfirmResponse,
  KnightDisplayMessage,
  KnightPublicCard,
  KnightQuota,
  KnightSseEvent,
  KnightStateResponse,
} from "@/app/lib/knight/api-types";
import { KnightSseParser, formatWait, readKnightError, type KnightHttpError } from "@/app/lib/knight/sse-client";

/**
 * The /knight chat's state and its calls to the Worker: the saved conversation (GET /api/knight), a
 * streamed reply (POST /api/knight/chat, server-sent events), Accept/Deny on a confirmation card
 * (POST /api/knight/confirm) and New chat (DELETE /api/knight).
 */

export type KnightLoad = { status: "loading" } | { status: "unauthorized" } | { status: "error"; message: string } | { status: "ready" };

export interface KnightStreaming {
  /** The reply so far. */
  text: string;
  /** What Knight is doing right now ("Checking item intel"), while a tool runs. */
  toolLabel: string | null;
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

export const KNIGHT_MAX_MESSAGE = 2000;

const JSON_HEADERS = { "content-type": "application/json", accept: "application/json" };

let localIds = 0;
const localId = (prefix: string) => `local-${prefix}-${Date.now().toString(36)}-${++localIds}`;

/** When the day's messages come back, as a local time. */
export function knightResetTime(quota: KnightQuota | undefined | null): string {
  if (!quota?.resetAtIso) return "";
  const date = new Date(quota.resetAtIso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** What to tell the player about an error answer, and whether the composer should wait. */
export function describeKnightError(error: KnightHttpError): { notice: KnightNotice; cooldownSec?: number; unconfigured?: boolean } {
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

const CONFIRM_STATUS: Record<KnightConfirmResponse["status"], KnightCardStatus | null> = {
  executed: "executed",
  cancelled: "cancelled",
  expired: "expired",
  failed: "failed",
  not_found: "expired",
  already_settled: null,
};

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
  const [clearing, setClearing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // The saved conversation, once signed in (and again after Retry).
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const run = async () => {
      try {
        const response = await fetch("/api/knight", { headers: { accept: "application/json" }, cache: "no-store", signal: controller.signal });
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
    return () => ref.current?.abort();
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
    setStreaming({ text: "", toolLabel: null });

    let text = "";
    let finished = false;
    let accepted = false;
    const dropUserMessage = () => setMessages((current) => current.filter((entry) => entry.id !== userMessage.id));
    const keepPartial = (note: string) => {
      if (!text.trim()) return;
      const partial: KnightDisplayMessage = { id: localId("partial"), role: "assistant", content: `${text.trimEnd()}\n\n_${note}_`, createdAt: Date.now() };
      setMessages((current) => [...current, partial]);
    };

    const handle = (event: KnightSseEvent) => {
      switch (event.type) {
        case "tool":
          setStreaming({ text, toolLabel: event.label || event.name });
          break;
        case "delta":
          text += event.text;
          setStreaming({ text, toolLabel: null });
          break;
        case "done":
          finished = true;
          setMessages((current) => [...current, event.message]);
          setPendingCards(event.pendingCards ?? []);
          if (event.quota) setQuota(event.quota);
          break;
        case "error":
          finished = true;
          showError({ status: 0, code: event.code, message: event.message, retryAfterSec: event.retryAfterSec, quota: event.quota });
          if (text.trim()) keepPartial("Transmission cut.");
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
      const status = CONFIRM_STATUS[result.status];
      if (status) setCardUpdates((current) => ({ ...current, [actionId]: { status, resolutionSummary: result.summary } }));
      const systemMessage = result.systemMessage;
      if (systemMessage) setMessages((current) => (current.some((entry) => entry.id === systemMessage.id) ? current : [...current, systemMessage]));
      setPendingCards(result.pendingCards ?? []);
      // Settled somewhere else (another tab): read back what happened.
      if (!status && !abortRef.current) reload();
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

  /** New chat: forgets the conversation (and any card still waiting). */
  const clear = async () => {
    abortRef.current?.abort();
    setClearing(true);
    try {
      const response = await fetch("/api/knight", { method: "DELETE", headers: { accept: "application/json" }, cache: "no-store" });
      if (response.status === 401) {
        setLoad({ status: "unauthorized" });
        return;
      }
      if (!response.ok) {
        showError(await readKnightError(response));
        return;
      }
      const result = (await response.json()) as KnightClearResponse;
      setMessages([]);
      setPendingCards([]);
      setCardUpdates({});
      setNotice(null);
      if (result.quota) setQuota(result.quota);
    } catch (reason) {
      setNotice({
        kind: "error",
        title: "Couldn't start a new chat",
        message: reason instanceof Error && reason.message ? reason.message : "Couldn't reach Knight.",
      });
    } finally {
      setClearing(false);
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
    clearing,
    send,
    stop,
    confirm,
    clear,
  };
}

export type KnightChat = ReturnType<typeof useKnightChat>;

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
