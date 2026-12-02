"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation, useMatches } from "@tanstack/react-router";
import { useSignedInHint } from "@/app/lib/account/signed-in";
import { useAccountsConfigured } from "@/app/lib/account/configured";
import { signInHref } from "@/app/lib/account/sign-in-link";
import { STORE_KEYS } from "@/app/lib/storage/store-keys";
import { QUEST_PROGRESS_STORE } from "@/app/lib/quests/progress-store";
import { usageRoute, type NudgePlacement } from "@/app/lib/usage/catalog";
import { trackUsage } from "@/app/lib/usage/track";
import { NudgeSlot, ShownOncePerView, nudgeLook, type NudgeKind, type NudgeLook } from "./rules";
import { countShown, dismissNudge, inFirstSession, loadNudgeState, type NudgeState } from "./store";

const slot = new NudgeSlot();
const shownOnce = new ShownOncePerView();

/** Something was saved in this browser before the nudge state was made: a returning visitor. */
function hasSavedData() {
  try {
    return [...Object.values(STORE_KEYS), QUEST_PROGRESS_STORE.key].some((key) => window.localStorage.getItem(key) !== null);
  } catch {
    return false;
  }
}

export interface Nudge {
  look: NudgeLook;
  href: string;
  /** Records nudge.click; the link itself navigates. */
  onClick: () => void;
  /** Hides the nudge for good and records nudge.dismiss. */
  dismiss: () => void;
}

/**
 * One nudge on a page (or a gate, which shows whenever signed out; see rules.ts). `wanted` is the placement's own condition (the visitor has saved something,
 * has ticked enough quests); while it's false the nudge neither shows nor claims the page's slot.
 * Shown once, it records `nudge.shown` once per page view.
 */
export function useNudge(placement: NudgePlacement, kind: NudgeKind, wanted: boolean): Nudge {
  const signedIn = useSignedInHint();
  const accountsConfigured = useAccountsConfigured();
  const location = useLocation();
  const viewKey = (location.state as { __TSR_key?: string; key?: string } | undefined)?.__TSR_key ?? location.href;
  const returnPath = `${location.pathname}${location.searchStr}`;
  const route = usageRoute(useMatches({ select: (matches) => matches.at(-1)?.routeId ?? "other" }));
  const [dismissed, setDismissed] = useState(false);
  const holder = useSyncExternalStore(
    (listener) => slot.subscribe(listener),
    () => slot.holder(),
    () => null
  );
  const hydrated = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  );

  // Read once per page view, so counting this view's show doesn't change how it looks mid-view.
  const [read, setRead] = useState<{ viewKey: string; state: NudgeState | null; firstSession: boolean } | null>(null);
  if (hydrated && read?.viewKey !== viewKey) {
    const state = loadNudgeState({ returning: hasSavedData() });
    setRead({ viewKey, state, firstSession: state ? inFirstSession(state) : false });
  }
  const stored = read?.viewKey === viewKey ? read : null;
  const look =
    !stored || !wanted || dismissed ? "hidden" : nudgeLook({ placement, kind, signedIn, accountsConfigured, state: stored.state, firstSession: stored.firstSession });
  const eligible = look !== "hidden";

  useEffect(() => {
    if (!eligible || kind === "gate") return;
    return slot.claim(placement);
  }, [eligible, placement, kind]);

  const showing = eligible && (kind === "gate" || holder === placement);
  useEffect(() => {
    if (!showing || !shownOnce.first(viewKey, placement)) return;
    if (kind === "box") countShown(placement);
    trackUsage("nudge.shown", { placement, route });
  }, [showing, viewKey, placement, kind, route]);

  return {
    look: showing ? look : "hidden",
    href: signInHref(placement, returnPath),
    onClick: () => trackUsage("nudge.click", { placement, route }),
    dismiss: () => {
      dismissNudge(placement);
      setDismissed(true);
      trackUsage("nudge.dismiss", { placement, route });
    },
  };
}
