"use client";

import { useState } from "react";
import { LoaderCircle, LogIn, Radio } from "lucide-react";
import type { RaidPlan } from "@/app/lib/maps/types";
import { useAccountMode } from "@/app/lib/account-sync/account-session";
import { currentReturnPath, signInHref } from "@/app/lib/account/sign-in-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SharePlan } from "@/app/components/maps/share-plan";
import { focusRing } from "@/app/components/maps/ui";
import { cn } from "@/lib/utils";

export const headerAction = cn(
  "flex h-9 shrink-0 items-center gap-1.5 border border-line-2 px-2.5 text-3xs font-bold uppercase tracking-widest text-ink-strong transition-colors hover:border-accent hover:text-accent-hi disabled:pointer-events-none disabled:opacity-50",
  focusRing
);

/**
 * "Share live" for a briefing that isn't in an account yet. Signed in, it saves the plan to the
 * account and opens it there, with invites (`onGoLive`). Signed out, it explains that live sharing
 * needs an account, offers sign-in (the plan waits in this browser), and a snapshot link meanwhile.
 */
export function ShareLiveButton({ plan, onGoLive }: { plan: RaidPlan; onGoLive: () => Promise<void> }) {
  const account = useAccountMode() === "account";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (account) {
    return (
      <div className="flex items-center gap-2">
        {error && (
          <span role="alert" className="text-xs text-red-300 max-sm:hidden">
            {error}
          </span>
        )}
        <button
          type="button"
          className={headerAction}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError("");
            onGoLive().catch((reason: unknown) => {
              setError(reason instanceof Error ? reason.message : "Couldn't share it.");
              setBusy(false);
            });
          }}
          title="Save to your account and invite your squad to follow along live"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Radio className="h-4 w-4" aria-hidden />}
          <span className="max-sm:sr-only">Share live</span>
        </button>
      </div>
    );
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className={headerAction} title="Share this briefing with your squad">
          <Radio className="h-4 w-4" aria-hidden />
          <span className="max-sm:sr-only">Share live</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Raid together, live</DialogTitle>
          <DialogDescription>
            Signed in, you can invite your squad to this briefing: everyone sees the same map, drawings and quests as they change, and
            editors can add to them. Your plan waits in this browser while you sign in.
          </DialogDescription>
        </DialogHeader>
        <Button asChild>
          <a href={signInHref("plan-share", currentReturnPath())}>
            <LogIn aria-hidden /> Sign in to share live
          </a>
        </Button>
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <p className="text-xs text-ink-muted">Or send a snapshot: a link with the plan as it is now.</p>
          <SharePlan plan={plan} noun="briefing" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
