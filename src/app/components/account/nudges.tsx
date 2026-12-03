"use client";

import { LogIn, Users, X } from "lucide-react";
import { useAccountMode } from "@/app/lib/account-sync/account-session";
import { useNudge } from "@/app/lib/nudges/use-nudge";
import { QUEST_NUDGE_MIN_COMPLETED } from "@/app/lib/nudges/rules";
import type { NudgePlacement } from "@/app/lib/usage/catalog";
import { Button } from "@/components/ui/button";

/**
 * The sign-in nudges (see src/app/lib/nudges): quiet, in the page's own flow, and never about
 * losing anything. Each shows only to signed-out visitors on a server with accounts.
 */

const link = "text-accent-hi underline-offset-2 hover:text-ink-title hover:underline focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Under a list page's description: where the list is kept, and for a signed-out visitor with at
 * least one item, "Sign in to keep them on every device".
 */
export function LibraryPlaceLine({ placement, count }: { placement: Extract<NudgePlacement, `${string}-list`>; count: number }) {
  const account = useAccountMode() === "account";
  const nudge = useNudge(placement, "line", !account && count > 0);
  if (account) return <p className="text-xs text-ink-muted">Saved to your account, on every device you sign in on.</p>;
  if (nudge.look === "hidden") return <p className="text-xs text-ink-muted">Saved in this browser.</p>;
  return (
    <p className="text-xs text-ink-muted">
      Saved in this browser ·{" "}
      <a href={nudge.href} onClick={nudge.onClick} className={link}>
        Sign in to keep them on every device
      </a>
    </p>
  );
}

/** The quest tracker's line, once the visitor has ticked a few quests. They can hide it. */
export function QuestProgressNudge({ completed }: { completed: number }) {
  const account = useAccountMode() === "account";
  const nudge = useNudge("quests", "line", !account && completed >= QUEST_NUDGE_MIN_COMPLETED);
  if (nudge.look === "hidden") return null;
  return (
    <p className="flex items-center gap-1 text-xs text-ink-muted">
      <span>
        Progress saved in this browser ·{" "}
        <a href={nudge.href} onClick={nudge.onClick} className={link}>
          Sign in to keep it on every device
        </a>
      </span>
      <button
        type="button"
        onClick={nudge.dismiss}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-ink-dim hover:text-ink-body focus-visible:outline-2 focus-visible:outline-accent"
        title="Hide"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
        <span className="sr-only">Hide this note</span>
      </button>
    </p>
  );
}

/** The raid plan Share dialog's "Plan it together, live" box; a one-line link after a few showings. */
export function PlanLiveNudge() {
  const account = useAccountMode() === "account";
  const nudge = useNudge("plan-share", "box", !account);
  if (nudge.look === "hidden") return null;
  if (nudge.look === "compact") {
    return (
      <p className="text-xs text-ink-muted">
        Plan it together, live:{" "}
        <a href={nudge.href} onClick={nudge.onClick} className={link}>
          sign in to share live
        </a>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 border border-accent-line bg-accent-deep p-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 gap-2">
        <Users className="mt-0.5 h-4 w-4 shrink-0 text-accent-hi" aria-hidden />
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-bold text-ink-title">Plan it together, live</p>
          <p className="text-xs text-ink-mid">
            Signed in, you can invite your squad to see or edit this plan as you draw. The link above keeps working either way.
          </p>
        </div>
      </div>
      <Button asChild variant="outline" size="sm" className="shrink-0">
        <a href={nudge.href} onClick={nudge.onClick}>
          <LogIn aria-hidden /> Sign in to share live
        </a>
      </Button>
    </div>
  );
}
