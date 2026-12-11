"use client";

import { Crosshair, LoaderCircle, LogIn, Radar, RotateCcw, ShieldCheck, Tag, WifiOff } from "lucide-react";
import { signInHref } from "@/app/lib/account/sign-in-link";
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

/** Who Knight is and what he can do, for a signed-out visitor (and while the page starts up). */
export function KnightGate({ pending = false }: { pending?: boolean }) {
  return (
    <section aria-labelledby="knight-title" className="flex flex-col gap-6 py-2">
      <KnightCallSign />
      <blockquote className="border-l-2 border-accent pl-4 text-base leading-relaxed text-ink-title">“{KNIGHT_INTRO}”</blockquote>
      <ul className="grid gap-4 border-y border-line/60 py-5 sm:grid-cols-2">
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
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        {pending ? (
          <p role="status" className="flex items-center gap-2 text-2xs uppercase tracking-widest text-ink-low">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> Raising Knight on the radio…
          </p>
        ) : (
          <KnightSignIn />
        )}
      </div>
    </section>
  );
}

/** The gate's sign-in, counted as the "knight" nudge (shown and clicked); it comes back to /knight. */
function KnightSignIn() {
  const nudge = useNudge("knight", "gate", true);
  return (
    <>
      <Button asChild>
        <a href={signInHref("knight", "/knight")} onClick={nudge.onClick}>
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
