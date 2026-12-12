"use client";

import { Crosshair, LoaderCircle, LogIn, Radar, RotateCcw, ShieldCheck, Tag, WifiOff } from "lucide-react";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { askKnightHref } from "@/app/lib/knight/ask-link";
import { useNudge } from "@/app/lib/nudges/use-nudge";
import { Button } from "@/components/ui/button";
import { KnightCallSign } from "./knight-header";

export const KNIGHT_INTRO = "Knight. I run the Goons, and these days I run intel for you: prices, builds, raid plans.";

const CAPABILITIES = [
  { Icon: Tag, title: "Prices & keep/sell", text: "Live flea and trader prices, and whether your open quests still need it." },
  { Icon: Crosshair, title: "Gun builds", text: "Budget loadouts built for your trader levels." },
  { Icon: Radar, title: "Raid Briefings", text: "Maps marked with your active objectives and extracts." },
  { Icon: ShieldCheck, title: "Your library", text: "Saves builds and plans. Deletes always ask first." },
];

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

/** Who Knight is and what he can do, for a signed-out visitor (and while the page starts up). */
export function KnightGate({
  pending = false,
  queuedPrompt,
  autoSend = false,
}: {
  pending?: boolean;
  /** A question the visitor brought from the home page or a tool page, asked once they sign in. */
  queuedPrompt?: string;
  autoSend?: boolean;
}) {
  return (
    <section aria-labelledby="knight-title" className="flex flex-col gap-6 py-2">
      <KnightCallSign />
      <blockquote className="border-l-2 border-accent pl-4 text-base leading-relaxed text-ink-title">“{KNIGHT_INTRO}”</blockquote>
      <ul className="grid gap-4 py-1 sm:grid-cols-2">
        {CAPABILITIES.map(({ Icon, title, text }) => (
          <li key={title} className="flex items-start gap-2.5">
            <Icon className="mt-0.5 size-4 shrink-0 text-accent-hi" strokeWidth={1.75} aria-hidden />
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-bold uppercase tracking-widest text-ink-strong">{title}</span>
              <span className="text-xs text-ink-mid">{text}</span>
            </div>
          </li>
        ))}
      </ul>
      {queuedPrompt && !pending && (
        <div className="flex flex-col gap-1 border border-line-2 border-l-2 border-l-accent bg-panel/60 px-3 py-2.5">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-low">Queued question</span>
          <p className="break-words text-sm text-ink-strong">“{queuedPrompt}”</p>
          <span className="text-xs text-ink-muted">
            {autoSend ? "Sign in and Knight answers it straight away." : "Sign in and it's waiting in the chat for you to send."}
          </span>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        {pending ? (
          <p role="status" className="flex items-center gap-2 text-2xs uppercase tracking-widest text-ink-low">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> Raising Knight on the radio…
          </p>
        ) : (
          <KnightSignIn returnPath={knightReturnPath(queuedPrompt, autoSend)} />
        )}
      </div>
    </section>
  );
}

/** The gate's sign-in, counted as the "knight" nudge (shown and clicked); it comes back to /knight (with any queued question). */
function KnightSignIn({ returnPath }: { returnPath: string }) {
  const nudge = useNudge("knight", "gate", true);
  return (
    <>
      <Button asChild>
        <a href={signInHref("knight", returnPath)} onClick={nudge.onClick}>
          <LogIn aria-hidden /> Sign in to talk to Knight
        </a>
      </Button>
      <p className="text-xs text-ink-muted">this is free btw</p>
    </>
  );
}

/** Knight isn't set up on this server (no model key). */
export function KnightUnconfigured() {
  return (
    <div role="status" className="flex flex-col gap-2 border border-amber-800/50 bg-amber-950/15 p-5">
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-amber-300">
        <WifiOff className="size-4" aria-hidden /> Radio silence
      </p>
      <p className="text-sm leading-relaxed text-ink-body">Birdeye&apos;s lost the radio — Knight isn&apos;t enabled on this server yet.</p>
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
