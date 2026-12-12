"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type TouchEvent as ReactTouchEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ArrowDown, CircleAlert, Clock, X } from "lucide-react";
import type { Metadata } from "@/app/lib/seo/metadata";
import { useSignedInHint } from "@/app/lib/account/signed-in";
import { useHydrated } from "@/app/lib/storage/use-store";
import { useGameMode } from "@/components/game-mode/context";
import { KnightComposer } from "@/app/components/knight/composer";
import { KnightGate, KnightLoadError, KnightUnconfigured } from "@/app/components/knight/knight-gate";
import { KnightCallSign, KnightStatusBar } from "@/app/components/knight/knight-header";
import { knightDayLabel, KnightMessageLog } from "@/app/components/knight/message-log";
import { knightResetTime, startOfToday, useKnightChat, type KnightNotice } from "@/app/components/knight/use-knight-chat";
import { PAGE_MAIN } from "@/app/components/global/page-header";
import { parseKnightAskParams } from "@/app/lib/knight/ask-link";
import { cn } from "@/lib/utils";

export const KNIGHT_PAGE_METADATA: Metadata = {
  title: "Knight: AI agent for Escape from Tarkov",
  description:
    "Chat with Knight, EFT Toolset's AI agent: keep-or-sell calls from your quest progress, gun builds to a budget, Raid Briefings, and tidying your saved library.",
  alternates: { canonical: "/knight" },
};

const STARTERS = [
  "Check my open quests",
  "Build a low-recoil M4A1 under 250k at LL2",
  "Create a Customs raid briefing for my open quests",
  "Price check LEDX & GPU — keep or sell?",
  "Where are the Goons?",
  "What ammo should I run in my AK-74N?",
];

const PHONE_QUERY = "(max-width: 639.98px)";

/** A question handed over in the URL (`/knight?q=...&send=1`) by the home page or a tool page. */
type KnightAsk = { prompt: string; autoSend: boolean };

/** Reads the handoff once, when the page opens (never on the server). */
function useKnightAsk(): KnightAsk | null {
  const [ask] = useState(() => (typeof window === "undefined" ? null : parseKnightAskParams(window.location.search)));
  return ask;
}

/** Drops `q` and `send` from the address (keeping anything else), so a refresh never asks twice. */
function clearKnightAskParams() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("q") && !url.searchParams.has("send")) return;
  url.searchParams.delete("q");
  url.searchParams.delete("send");
  // The router's own history state is kept, so back and forward still work.
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** Puts the text in the composer and the caret at its end, ready to edit and send. */
function focusComposer() {
  const textarea = document.getElementById("knight-message");
  if (!(textarea instanceof HTMLTextAreaElement) || textarea.disabled) return;
  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

/**
 * iOS Safari doesn't shrink the page for the on-screen keyboard (dvh ignores it): it pans the page up
 * to the composer instead, pushing the header and the log off the top. On a phone this sizes the
 * chat to the visible viewport (--knight-viewport, read by the shell's height) and undoes the pan,
 * so the log shrinks and the header and composer both stay on screen. Left alone while pinch-zoomed.
 */
function useVisualViewportHeight(shell: HTMLElement | null) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const phone = window.matchMedia?.(PHONE_QUERY);
    if (!shell || !viewport || !phone) return;
    const sync = () => {
      if (!phone.matches || Math.abs(viewport.scale - 1) > 0.01) {
        shell.style.removeProperty("--knight-viewport");
        return;
      }
      shell.style.setProperty("--knight-viewport", `${Math.round(viewport.height)}px`);
      if (viewport.offsetTop > 0 || window.scrollY > 0) window.scrollTo(0, 0);
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    phone.addEventListener("change", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      phone.removeEventListener("change", sync);
      shell.style.removeProperty("--knight-viewport");
    };
  }, [shell]);
}

/**
 * Keeps the log on the newest message while the player is at the bottom, and lets go as soon as
 * they scroll up to read (growing content never scrolls by itself, so only the player moves it up).
 * The signature follows the newest message, so earlier days loading in above never pull it down.
 */
function useStickToBottom(signature: string, ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const lastTop = useRef(0);
  const placed = useRef(false);
  const [away, setAway] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!ready || !element || !stuck.current) return;
    // First ready paint jumps straight to the bottom before paint (e.g. landing on Today with
    // yesterday preloaded above); subsequent updates glide smoothly.
    if (!placed.current) {
      element.scrollTop = element.scrollHeight;
      lastTop.current = element.scrollTop;
      placed.current = true;
      return;
    }
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }, [signature, ready]);

  const onScroll = () => {
    const element = ref.current;
    if (!element) return;
    const fromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    if (fromBottom < 48) {
      stuck.current = true;
      setAway(false);
    } else if (element.scrollTop < lastTop.current - 2) {
      stuck.current = false;
      setAway(true);
    }
    lastTop.current = element.scrollTop;
  };

  const jump = () => {
    const element = ref.current;
    stuck.current = true;
    setAway(false);
    element?.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  };

  return { ref, onScroll, away, jump };
}

/** How far (px) the log must sit from the top for scrolling up to fetch the day before. */
const EARLIER_TOP_PX = 24;
/** How far a touch must drag down at the top of a log too short to scroll. */
const EARLIER_PULL_PX = 36;

/**
 * Fetches the day before as the player reaches the top of the log: by scrolling, or (when today's
 * chat is too short to scroll at all) with an upward wheel or a downward pull at the top. The rows
 * that arrive go in above without moving what the player is reading.
 */
function useEarlierOnTop(
  ref: RefObject<HTMLDivElement | null>,
  chat: Pick<ReturnType<typeof useKnightChat>, "messages" | "hasEarlier" | "loadingEarlier" | "loadEarlier">,
  enabled: boolean,
  freshDay: boolean
) {
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const edges = useRef<{ first?: string; last?: string }>({});
  const touchStart = useRef<number | null>(null);
  const wasReadyFresh = useRef(enabled && freshDay);
  const suppressScrollUntil = useRef(0);

  const first = chat.messages[0]?.id;
  const last = chat.messages[chat.messages.length - 1]?.id;

  // Leaving a ready fresh-day welcome shrinks the scroll area; ignore any layout-shrink scroll event
  // from that transition so we don't fetch an extra older day just because the player sent a message.
  useLayoutEffect(() => {
    const readyFresh = enabled && freshDay;
    if (wasReadyFresh.current && enabled && !freshDay) suppressScrollUntil.current = Date.now() + 200;
    wasReadyFresh.current = readyFresh;
  }, [enabled, freshDay]);

  // Before paint: if rows went in above (the oldest changed, the newest didn't), shift by exactly
  // what was added so the view holds still.
  useLayoutEffect(() => {
    const previous = edges.current;
    edges.current = { first, last };
    const element = ref.current;
    const saved = anchor.current;
    if (element && saved && last !== undefined && first !== previous.first && last === previous.last) {
      element.scrollTop = saved.top + (element.scrollHeight - saved.height);
      anchor.current = null;
    }
    if (!chat.loadingEarlier) anchor.current = null;
  }, [ref, first, last, chat.loadingEarlier]);

  const trigger = () => {
    const element = ref.current;
    if (!enabled || !element || !chat.hasEarlier || chat.loadingEarlier) return;
    anchor.current = { height: element.scrollHeight, top: element.scrollTop };
    void chat.loadEarlier();
  };

  const onScroll = () => {
    const element = ref.current;
    if (!element || Date.now() < suppressScrollUntil.current) return;
    // In a real browser, a container that doesn't overflow only fires scroll on layout shrink;
    // upward wheel and touch pull handle loading earlier days there.
    if (element.clientHeight > 0 && element.scrollHeight <= element.clientHeight) return;
    if (element.scrollTop <= EARLIER_TOP_PX) trigger();
  };

  const onWheel = (event: ReactWheelEvent<HTMLElement>) => {
    if (event.deltaY < 0 && (ref.current?.scrollTop ?? 0) <= 2) trigger();
  };

  const onTouchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    touchStart.current = (ref.current?.scrollTop ?? 0) <= 2 ? (event.touches[0]?.clientY ?? null) : null;
  };

  const onTouchMove = (event: ReactTouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    const y = event.touches[0]?.clientY;
    if (start === null || y === undefined || (ref.current?.scrollTop ?? 0) > 2) return;
    if (y - start > EARLIER_PULL_PX) {
      touchStart.current = null;
      trigger();
    }
  };

  const onTouchEnd = () => {
    touchStart.current = null;
  };

  return { onScroll, onWheel, onTouchStart, onTouchMove, onTouchEnd };
}

/**
 * The top of the log while there are earlier days: an empty slot that holds its height (so nothing
 * shifts when it lights up), then a quiet "Earlier messages" while they load. Never a button: the
 * player only has to scroll up.
 */
function EarlierSlot({ loading, failed }: { loading: boolean; failed: boolean }) {
  return (
    <div className="flex h-7 items-start justify-center">
      {loading ? (
        <p role="status" className="flex items-center gap-2 text-3xs uppercase tracking-widest text-ink-dim">
          <span className="size-1.5 animate-pulse bg-accent" aria-hidden /> Earlier messages
        </p>
      ) : failed ? (
        <p className="text-3xs uppercase tracking-widest text-ink-faint">Earlier messages unavailable. Scroll up to retry</p>
      ) : null}
    </div>
  );
}

function NoticeBar({ notice, onDismiss }: { notice: KnightNotice; onDismiss: () => void }) {
  const rate = notice.kind === "rate" || notice.kind === "busy";
  const Icon = rate ? Clock : CircleAlert;
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2.5 border px-3 py-2",
        rate ? "border-amber-800/60 bg-amber-950/20 text-amber-200" : "border-red-900/60 bg-red-950/25 text-red-200"
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="flex-1 text-xs leading-relaxed">
        <span className="mr-1.5 text-3xs font-bold uppercase tracking-widest">{notice.title}</span>
        {notice.message}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        className="flex size-6 shrink-0 items-center justify-center text-ink-dim transition-colors hover:text-ink-body focus-visible:outline-2 focus-visible:outline-accent"
        title="Dismiss"
      >
        <X className="size-3.5" aria-hidden />
        <span className="sr-only">Dismiss</span>
      </button>
    </div>
  );
}

function EmptyChat({
  onPick,
  disabled,
  hasAbove = false,
  dayLabel,
}: {
  onPick: (prompt: string) => void;
  disabled: boolean;
  /** Earlier days are preloaded above, so fill the viewport below them and separate with today's date rule. */
  hasAbove?: boolean;
  dayLabel: string;
}) {
  return (
    <div className={cn("knight-column mx-auto flex w-full max-w-4xl flex-col gap-3.5 sm:gap-5", hasAbove ? "mt-4 min-h-full pt-1 pb-4 sm:mt-6 sm:pb-6" : "py-3 sm:py-6")}>
      {hasAbove && (
        <div role="separator" aria-label={dayLabel} className="flex items-center gap-3 text-3xs uppercase tracking-widest tabular-nums text-ink-faint">
          <span className="h-px flex-1 bg-line/70" aria-hidden />
          <span aria-hidden>{dayLabel}</span>
          <span className="h-px flex-1 bg-line/70" aria-hidden />
        </div>
      )}
      <div className="flex flex-col gap-2 sm:gap-3">
        <KnightCallSign />
        <p className="text-sm leading-relaxed text-ink-body">
          Knight on the line. Tell me what you&apos;re hunting, what&apos;s in your stash, or where you&apos;re dropping in.
        </p>
      </div>
      <div className="flex flex-col gap-1.5 sm:gap-2">
        <h2 className="text-3xs font-bold uppercase tracking-widest text-ink-low">Try</h2>
        {/* A phone gets two columns of 40px-tall chips, easy to tap; wider screens a wrapping row. */}
        <ul className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {STARTERS.map((prompt, index) => (
            <li key={prompt} className={index >= 4 ? "hidden sm:block" : "max-sm:flex"}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(prompt)}
                className="flex min-h-10 w-full items-center border border-line/80 bg-transparent px-3 py-2 text-left text-xs text-ink-soft max-sm:leading-snug transition-colors hover:border-accent-line hover:bg-accent-wash/50 hover:text-accent-hi focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 sm:block sm:min-h-0 sm:w-auto"
              >
                {prompt}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function KnightChatView({ ask }: { ask: KnightAsk | null }) {
  const { gameMode } = useGameMode();
  const chat = useKnightChat({ enabled: true, gameMode });
  const [draft, setDraft] = useState("");
  const ready = chat.load.status === "ready";
  const streaming = chat.streaming !== null;
  const todayStart = startOfToday();
  const hasTodayMessages = chat.messages.some((message) => message.createdAt >= todayStart);
  const freshDay = !hasTodayMessages && chat.pendingCards.length === 0 && !streaming;

  const { ref: logRef, onScroll: onLogScroll, away, jump } = useStickToBottom(
    `${freshDay ? "fresh" : "active"}:${chat.messages[chat.messages.length - 1]?.id ?? "-"}:${chat.streaming ? `${chat.streaming.text.length}:${chat.streaming.toolLabel ?? ""}` : "-"}:${chat.notice?.title ?? ""}:${chat.pendingCards.length}`,
    ready
  );

  const earlier = useEarlierOnTop(logRef, chat, ready && chat.configured, freshDay);
  const [shell, setShell] = useState<HTMLElement | null>(null);
  useVisualViewportHeight(shell);

  // A question handed over in the URL: once the chat is up, send it (`send=1`) or leave it in the
  // composer to review. Taken once and cleared from the address, so a refresh never asks again.
  const askTaken = useRef(false);
  useEffect(() => {
    if (!ask || askTaken.current || !ready || !chat.configured) return;
    askTaken.current = true;
    clearKnightAskParams();
    const canSend = ask.autoSend && !streaming && !chat.coolingDown && (chat.quota?.remainingDaily ?? 1) > 0;
    if (canSend) {
      void chat.send(ask.prompt).then((accepted) => {
        if (accepted) return;
        setDraft((current) => current || ask.prompt);
        requestAnimationFrame(focusComposer);
      });
      return;
    }
    queueMicrotask(() => {
      setDraft((current) => current || ask.prompt);
      requestAnimationFrame(focusComposer);
    });
  }, [ask, ready, streaming, chat]);

  if (chat.load.status === "unauthorized") {
    return (
      <main className={PAGE_MAIN}>
        <div className="flex w-full max-w-4xl flex-col">
          <KnightGate queuedPrompt={ask?.prompt} autoSend={ask?.autoSend} />
        </div>
      </main>
    );
  }

  const dailyExhausted = chat.quota?.remainingDaily === 0;
  const blockedReason = dailyExhausted
    ? "Daily limit reached. Knight's back after the reset"
    : chat.coolingDown
      ? "Radio cooling down"
      : null;

  const send = (text: string) => {
    setDraft("");
    void chat.send(text).then((accepted) => {
      // Not taken (a limit, another tab answering, no connection): give the text back.
      if (!accepted) setDraft((current) => current || text);
    });
  };

  return (
    <main ref={setShell} className="knight-chat-shell relative flex h-[calc(var(--knight-viewport,100dvh)-var(--shell-top))] min-h-0 min-w-0 shrink-0 flex-col">
      <div aria-hidden className="knight-glass-backdrop pointer-events-none absolute inset-x-0 hidden px-4 sm:px-6">
        <div className="knight-glass-sheet mx-auto h-full w-full max-w-4xl" />
      </div>

      {!freshDay && <h1 className="sr-only">Knight</h1>}

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div
          ref={logRef}
          onScroll={() => {
            onLogScroll();
            earlier.onScroll();
          }}
          onWheel={earlier.onWheel}
          onTouchStart={earlier.onTouchStart}
          onTouchMove={earlier.onTouchMove}
          onTouchEnd={earlier.onTouchEnd}
          data-knight-scroll
          className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:px-6 sm:py-6"
        >
          {ready && chat.configured && (chat.hasEarlier || chat.loadingEarlier) && (
            <div className="knight-column mx-auto w-full max-w-4xl">
              <EarlierSlot loading={chat.loadingEarlier} failed={chat.earlierFailed} />
            </div>
          )}
          {chat.load.status === "loading" && (
            <div className="knight-column mx-auto w-full max-w-4xl">
              <p role="status" className="flex items-center gap-2 py-6 text-2xs uppercase tracking-widest text-ink-low">
                <span className="size-2 animate-pulse bg-accent" aria-hidden /> Raising Knight on the radio…
              </p>
            </div>
          )}
          {chat.load.status === "error" && (
            <div className="knight-column mx-auto w-full max-w-4xl">
              <KnightLoadError message={chat.load.message} onRetry={chat.retry} />
            </div>
          )}
          {ready && !chat.configured && (
            <div className="knight-column mx-auto w-full max-w-4xl">
              <KnightUnconfigured />
            </div>
          )}
          {ready && (chat.messages.length > 0 || chat.pendingCards.length > 0 || streaming) && (
            <div className="knight-column mx-auto w-full max-w-4xl">
              <KnightMessageLog
                messages={chat.messages}
                pendingCards={chat.pendingCards}
                cardUpdates={chat.cardUpdates}
                busyCards={chat.busyCards}
                streaming={chat.streaming}
                forceDayDividers={freshDay}
                onDecide={(actionId, decision) => void chat.confirm(actionId, decision)}
              />
            </div>
          )}
          {ready && chat.configured && freshDay && (
            <EmptyChat onPick={send} disabled={Boolean(blockedReason)} hasAbove={chat.messages.length > 0} dayLabel={knightDayLabel(todayStart)} />
          )}
        </div>
        {away && (
          <button
            type="button"
            onClick={jump}
            // A phone keeps it on the right edge, out of the reading line of Knight's messages.
            className="absolute bottom-3 flex items-center gap-1.5 border border-accent-line bg-panel px-3 py-1.5 text-3xs font-bold uppercase tracking-widest text-accent-hi shadow-lg transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-accent max-sm:right-3 max-sm:min-h-9 max-sm:bg-panel/85 max-sm:shadow-black/40 max-sm:backdrop-blur-sm sm:left-1/2 sm:-translate-x-1/2"
          >
            <ArrowDown className="size-3.5" aria-hidden /> Latest
          </button>
        )}
      </div>

      {ready && chat.configured && (
        <div className="knight-composer-bar relative z-10 shrink-0 px-3 pt-1.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-2 sm:pb-4">
          <div className="knight-column mx-auto flex w-full max-w-4xl flex-col gap-2">
            {chat.notice && <NoticeBar notice={chat.notice} onDismiss={chat.dismissNotice} />}
            {dailyExhausted && chat.quota && !chat.notice && (
              <p className="text-xs text-amber-300">
                You&apos;ve used today&apos;s {chat.quota.dailyLimit} messages.
                {knightResetTime(chat.quota) ? ` Knight's back at ${knightResetTime(chat.quota)}.` : " Knight's back after the daily reset."}
              </p>
            )}
            <KnightComposer
              value={draft}
              onChange={setDraft}
              onSend={() => send(draft)}
              onStop={chat.stop}
              streaming={streaming}
              blockedReason={blockedReason}
              locked={dailyExhausted}
              meta={<KnightStatusBar gameMode={gameMode} playerSummary={chat.playerSummary} quota={chat.quota} />}
            />
          </div>
        </div>
      )}
    </main>
  );
}

export function KnightPage() {
  const hydrated = useHydrated();
  const signedIn = useSignedInHint();
  const ask = useKnightAsk();

  if (hydrated && signedIn) return <KnightChatView ask={ask} />;

  if (!hydrated) {
    return (
      <main className={PAGE_MAIN}>
        <div className="flex w-full max-w-4xl flex-col py-6">
          <p role="status" className="flex items-center gap-2 text-2xs uppercase tracking-widest text-ink-low">
            <span className="size-2 animate-pulse bg-accent" aria-hidden /> Raising Knight on the radio…
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className={PAGE_MAIN}>
      <div className="flex w-full max-w-4xl flex-col">
        <KnightGate queuedPrompt={ask?.prompt} autoSend={ask?.autoSend} />
      </div>
    </main>
  );
}
