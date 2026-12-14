"use client";

import { LogIn, MessageSquare, RotateCcw, WifiOff } from "lucide-react";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { askKnightHref } from "@/app/lib/knight/ask-link";
import { useNudge } from "@/app/lib/nudges/use-nudge";
import { Button } from "@/components/ui/button";
import { KnightAvatar, KnightCallSign } from "./knight-header";

/** The sign-in return path is capped (safeReturnPath), and an encoded question can run long. */
const MAX_RETURN_PATH = 500;

/**
 * Where sign-in comes back to: /knight with the queued question (shortened if its encoded form
 * would pass the return-path cap), so Knight picks it up straight after.
 */
export function knightReturnPath(queuedPrompt?: string, autoSend = false): string {
  let prompt = queuedPrompt?.trim() ?? "";
  let href = askKnightHref(prompt, { send: autoSend });
  while (href.length > MAX_RETURN_PATH && prompt.length > 0) {
    prompt = prompt.slice(0, -8).trimEnd();
    href = askKnightHref(prompt, { send: autoSend });
  }
  return href;
}

export function KnightGate({ queuedPrompt, autoSend = false }: { queuedPrompt?: string; autoSend?: boolean }) {
  const nudge = useNudge("knight", "gate", true);
  const returnPath = knightReturnPath(queuedPrompt, autoSend);

  return (
    <section aria-labelledby="knight-title" className="border border-line-2 bg-panel/95">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-6">
        <KnightCallSign />
        <span className="border-l border-line-2 pl-4 text-xs text-ink-mid">Tarkov AI assistant</span>
      </header>

      <div className="flex flex-col gap-4 px-4 py-5 text-sm leading-relaxed sm:gap-5 sm:p-6">
        <p className="max-w-prose text-ink-body">
          I’m Knight, your AI teammate for Escape from Tarkov. Ask me to check live prices, put together a kit for your budget, or plan a raid around your quests.
        </p>

        <div className="flex items-center gap-3 text-3xs font-bold uppercase tracking-widest text-ink-low">
          <span className="h-px flex-1 bg-line" />
          {queuedPrompt ? "Queued question" : "Example chat"}
          <span className="h-px flex-1 bg-line" />
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-mid">You</span>
          <p className="max-w-[88%] border border-line-2 bg-raised px-3.5 py-2 text-ink-strong [overflow-wrap:anywhere]">
            {queuedPrompt ? `“${queuedPrompt}”` : "Just found a gas analyzer. Keep it or sell it?"}
          </p>
        </div>
        {queuedPrompt ? (
          <p className="text-right text-xs text-ink-muted">
            {autoSend ? "Your question will be sent when you sign in." : "Sign in to review your question before sending it."}
          </p>
        ) : (
          <div className="flex max-w-prose items-start gap-3">
            <KnightAvatar size="sm" className="mt-0.5 size-6" />
            <p className="border-l-2 border-accent pl-3 text-ink-body">
              <span className="sr-only">Knight: </span>
              <strong className="text-ink-title">Keep it.</strong> You still need one found in raid for Therapist. Want me to check what else you need for her quests?
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-col items-center justify-between gap-3 border-t border-line bg-well/60 p-4 sm:flex-row sm:px-6">
        <div className="flex flex-col gap-1 max-sm:items-center">
          <p className="flex items-center gap-2 text-xs text-ink-mid">
            <MessageSquare className="size-4 text-accent-hi" aria-hidden /> Free to chat with your account
          </p>
          <a href="/policies/disclaimer-and-use-policy#knight-feedback" className="text-3xs text-ink-faint underline underline-offset-2 hover:text-ink-body">
            How Knight handles your chats
          </a>
        </div>
        <Button asChild className="max-sm:w-full max-sm:whitespace-normal">
          <a href={signInHref("knight", returnPath)} onClick={nudge.onClick}>
            <LogIn aria-hidden /> Sign in to talk to Knight
          </a>
        </Button>
      </div>
    </section>
  );
}

/** Knight isn't set up on this server (no model key). */
export function KnightUnconfigured() {
  return (
    <div role="status" className="flex flex-col gap-2 border border-amber-800/50 bg-amber-950/15 p-5">
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-amber-300">
        <WifiOff className="size-4" aria-hidden /> Radio silence
      </p>
      <p className="text-sm leading-relaxed text-ink-body">Birdeye&apos;s lost the radio. Knight isn&apos;t enabled on this server yet.</p>
      <p className="text-xs text-ink-muted">Every other tool on the site works as usual.</p>
    </div>
  );
}

/** The conversation couldn't be loaded. */
export function KnightLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 border border-red-900/60 bg-red-950/20 p-5">
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-red-300">
        <WifiOff className="size-4" aria-hidden /> No signal
      </p>
      <p className="text-sm text-ink-body">{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        <RotateCcw aria-hidden /> Try again
      </Button>
    </div>
  );
}
