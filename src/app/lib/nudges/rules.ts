import type { NudgePlacement } from "@/app/lib/usage/catalog";
import type { NudgeState } from "./store";

/**
 * When a sign-in nudge shows. Every nudge is for signed-out visitors on a server with accounts, and
 * never in a visitor's first session. "line" nudges are ordinary page text and still show when
 * storage can't be read; the plan Share box shrinks to a one-line link after PLAN_SHARE_FULL_SHOWS
 * page views, and shows only as that link when storage can't be read. A page shows at most one
 * nudge (NudgeSlot). A "gate" is the sign-in a feature needs (sharing an item group): it isn't a
 * nudge, so it shows to every signed-out visitor and takes no slot, but it is counted like one.
 */
export const PLAN_SHARE_FULL_SHOWS = 3;
/** The quest tracker's line waits until the visitor has ticked at least this many quests. */
export const QUEST_NUDGE_MIN_COMPLETED = 5;

export type NudgeLook = "full" | "compact" | "hidden";
export type NudgeKind = "line" | "box" | "gate";

export interface NudgeInputs {
  placement: NudgePlacement;
  /** "line": a sentence of page text; "box": the plan Share dialog's box; "gate": a sign-in a feature needs. */
  kind: NudgeKind;
  signedIn: boolean;
  /** Null until /api/account has answered. */
  accountsConfigured: boolean | null;
  /** Null when storage can't be read. */
  state: NudgeState | null;
  firstSession: boolean;
}

export function nudgeLook({ placement, kind, signedIn, accountsConfigured, state, firstSession }: NudgeInputs): NudgeLook {
  if (signedIn) return "hidden";
  if (kind === "gate") return "full";
  if (accountsConfigured !== true) return "hidden";
  if (!state) return kind === "line" ? "full" : "compact";
  if (firstSession || state.dismissed[placement] !== undefined) return "hidden";
  if (kind === "box" && (state.shown[placement] ?? 0) >= PLAN_SHARE_FULL_SHOWS) return "compact";
  return "full";
}

/**
 * At most one nudge per page: the first placement to claim the slot holds it until it lets go, and
 * the next one waiting takes it then.
 */
export class NudgeSlot {
  private claims: { placement: NudgePlacement; token: object }[] = [];
  private listeners = new Set<() => void>();

  claim(placement: NudgePlacement): () => void {
    const token = {};
    this.claims.push({ placement, token });
    this.emit();
    return () => {
      this.claims = this.claims.filter((claim) => claim.token !== token);
      this.emit();
    };
  }

  holder(): NudgePlacement | null {
    return this.claims[0]?.placement ?? null;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}

/**
 * Records `nudge.shown` once per placement per page view: true the first time a placement asks on a
 * page view (named by the router's history key), false after.
 */
export class ShownOncePerView {
  private view = "";
  private seen = new Set<NudgePlacement>();

  first(viewKey: string, placement: NudgePlacement): boolean {
    if (viewKey !== this.view) {
      this.view = viewKey;
      this.seen.clear();
    }
    if (this.seen.has(placement)) return false;
    this.seen.add(placement);
    return true;
  }
}
