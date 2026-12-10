"use client";

import { ClipboardList, Crosshair, LoaderCircle, LogIn, Radar, RotateCcw, ShieldCheck, Tag, WifiOff } from "lucide-react";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { useNudge } from "@/app/lib/nudges/use-nudge";
import { Button } from "@/components/ui/button";
import { KnightCallSign } from "./knight-header";

export const KNIGHT_INTRO = "Knight. I run the Goons, and these days I run intel for you: prices, builds, raid plans.";

const CAPABILITIES = [
  { Icon: Tag, title: "Keep or sell", text: "Flea and trader prices weighed against the quests and Hideout you still have open." },
  { Icon: Crosshair, title: "Gun builds", text: "Loadouts to a budget and trader level, opened straight in the Gun Builder." },
  { Icon: Radar, title: "Raid Briefings", text: "A map with your open objectives marked, the extracts and what to bring." },
  { Icon: ClipboardList, title: "Your library", text: "Saves and tidies builds, briefings and item groups in your account." },
  { Icon: ShieldCheck, title: "You stay in charge", text: "Anything that deletes or overwrites waits on a card for you to Accept or Deny." },
];

/** Who Knight is and what he can do, for a signed-out visitor (and while the page starts up). */
export function KnightGate({ pending = false }: { pending?: boolean }) {
  return (
    <section aria-labelledby="knight-title" className="flex flex-col gap-6 border border-line bg-panel p-5 sm:p-7">
      <KnightCallSign />
      <blockquote className="border-l-2 border-accent bg-accent-deep px-4 py-3 text-base leading-relaxed text-ink-title">“{KNIGHT_INTRO}”</blockquote>
      <div className="flex flex-col gap-3">
        <h2 className="text-xs font-bold uppercase tracking-widest text-accent">With your account, Knight can</h2>
        <ul className="grid gap-px border border-line bg-line sm:grid-cols-2">
          {CAPABILITIES.map(({ Icon, title, text }) => (
            <li key={title} className="flex gap-3 bg-raised p-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-accent-hi" strokeWidth={1.75} aria-hidden />
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-bold uppercase tracking-widest text-ink-strong">{title}</span>
                <span className="text-xs leading-relaxed text-ink-mid">{text}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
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
      <p className="text-xs text-ink-muted">Free with an EFT Toolset account. A daily message allowance keeps the radio clear.</p>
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
