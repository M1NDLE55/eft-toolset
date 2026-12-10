"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, CircleAlert, Clock, Radio, X } from "lucide-react";
import type { Metadata } from "@/app/lib/seo/metadata";
import { useSignedInHint } from "@/app/lib/account/signed-in";
import { useHydrated } from "@/app/lib/storage/use-store";
import { useGameMode } from "@/components/game-mode/context";
import { KnightComposer } from "@/app/components/knight/composer";
import { KnightGate, KnightLoadError, KnightUnconfigured } from "@/app/components/knight/knight-gate";
import { KnightHeader } from "@/app/components/knight/knight-header";
import { KnightMessageLog } from "@/app/components/knight/message-log";
import { knightResetTime, useKnightChat, type KnightNotice } from "@/app/components/knight/use-knight-chat";
import { PAGE_MAIN } from "@/app/components/global/page-header";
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

/**
 * Keeps the log on the newest message while the player is at the bottom, and lets go as soon as
 * they scroll up to read (growing content never scrolls by itself, so only the player moves it up).
 */
function useStickToBottom(signature: string) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const lastTop = useRef(0);
  const placed = useRef(false);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || !stuck.current) return;
    // The first time there is something to show, jump; after that, glide.
    element.scrollTo({ top: element.scrollHeight, behavior: placed.current ? "smooth" : "auto" });
    placed.current = true;
  }, [signature]);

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

function EmptyChat({ onPick, disabled }: { onPick: (prompt: string) => void; disabled: boolean }) {
  return (
    <div className="flex flex-col gap-5 py-6">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
          <Radio className="size-4" aria-hidden />
        </span>
        <div className="flex flex-col gap-1">
          <span className="text-3xs font-bold uppercase tracking-widest text-accent-hi">Knight · Intel</span>
          <p className="text-sm leading-relaxed text-ink-body">
            Knight on the line. Tell me what you&apos;re hunting, what&apos;s in your stash, or where you&apos;re dropping in.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="text-3xs font-bold uppercase tracking-widest text-ink-low">Try</h2>
        <ul className="flex flex-wrap gap-2">
          {STARTERS.map((prompt) => (
            <li key={prompt}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(prompt)}
                className="border border-line-2 bg-raised px-3 py-2 text-left text-xs text-ink-strong transition-colors hover:border-accent hover:bg-accent-wash hover:text-accent-hi focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50"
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

function KnightChatView() {
  const { gameMode } = useGameMode();
  const chat = useKnightChat({ enabled: true, gameMode });
  const [draft, setDraft] = useState("");
  const { ref: logRef, onScroll: onLogScroll, away, jump } = useStickToBottom(
    `${chat.messages.length}:${chat.streaming ? `${chat.streaming.text.length}:${chat.streaming.toolLabel ?? ""}` : "-"}:${chat.notice?.title ?? ""}:${chat.pendingCards.length}`
  );

  if (chat.load.status === "unauthorized") {
    return (
      <main className={PAGE_MAIN}>
        <div className="flex w-full max-w-4xl flex-col">
          <KnightGate />
        </div>
      </main>
    );
  }

  const ready = chat.load.status === "ready";
  const streaming = chat.streaming !== null;
  const dailyExhausted = chat.quota?.remainingDaily === 0;
  const blockedReason = dailyExhausted
    ? "Daily limit reached. Knight's back after the reset"
    : chat.coolingDown
      ? "Radio cooling down"
      : null;
  const empty = chat.messages.length === 0 && chat.pendingCards.length === 0 && !streaming;

  const send = (text: string) => {
    setDraft("");
    void chat.send(text).then((accepted) => {
      // Not taken (a limit, another tab answering, no connection): give the text back.
      if (!accepted) setDraft((current) => current || text);
    });
  };

  return (
    <main className="flex h-[calc(100dvh-var(--shell-top))] min-h-[30rem] min-w-0 flex-1 justify-center bg-base sm:px-4">
      <div className="flex min-h-0 w-full max-w-4xl flex-col border-line bg-well sm:border-x">
        <KnightHeader
          gameMode={gameMode}
          playerSummary={chat.playerSummary}
          quota={chat.quota}
          canClear={ready && chat.configured && (chat.messages.length > 0 || chat.pendingCards.length > 0)}
          clearing={chat.clearing}
          onClear={() => void chat.clear()}
        />

        <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={logRef} onScroll={onLogScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
            {chat.load.status === "loading" && (
              <p role="status" className="flex items-center gap-2 py-6 text-2xs uppercase tracking-widest text-ink-low">
                <span className="size-2 animate-pulse bg-accent" aria-hidden /> Raising Knight on the radio…
              </p>
            )}
            {chat.load.status === "error" && <KnightLoadError message={chat.load.message} onRetry={chat.retry} />}
            {ready && !chat.configured && <KnightUnconfigured />}
            {ready && chat.configured && (empty ? <EmptyChat onPick={send} disabled={Boolean(blockedReason)} /> : null)}
            {ready && (chat.messages.length > 0 || chat.pendingCards.length > 0 || streaming) && (
              <KnightMessageLog
                messages={chat.messages}
                pendingCards={chat.pendingCards}
                cardUpdates={chat.cardUpdates}
                busyCards={chat.busyCards}
                streaming={chat.streaming}
                onDecide={(actionId, decision) => void chat.confirm(actionId, decision)}
              />
            )}
          </div>
          {away && (
            <button
              type="button"
              onClick={jump}
              className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 border border-accent-line bg-panel px-3 py-1.5 text-3xs font-bold uppercase tracking-widest text-accent-hi shadow-lg transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ArrowDown className="size-3.5" aria-hidden /> Latest
            </button>
          )}
        </div>

        {ready && chat.configured && (
          <div className="flex flex-col gap-2 border-t border-line bg-panel px-4 pt-3 pb-3">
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
            />
          </div>
        )}
      </div>
    </main>
  );
}

export function KnightPage() {
  const hydrated = useHydrated();
  const signedIn = useSignedInHint();

  if (hydrated && signedIn) return <KnightChatView />;

  // Signed out, or the static page before it starts in the browser (no sign-in button until it
  // knows, so a signed-in player doesn't see one flash past).
  return (
    <main className={PAGE_MAIN}>
      <div className="flex w-full max-w-4xl flex-col">
        <KnightGate pending={!hydrated} />
      </div>
    </main>
  );
}
