import type { LibraryView } from "@/app/lib/account-sync/account-library";

/** Cached documents and active plans still downloading, newest first. */
export function accountPlans(view: Pick<LibraryView, "cachedPlans" | "plans">) {
  const known = new Set(view.cachedPlans.map((plan) => plan.planId));
  return [
    ...view.cachedPlans,
    // Index entries not cached yet (they download in the background).
    ...view.plans
      .filter((plan) => plan.status === "active" && !known.has(plan.id))
      .map((plan) => ({
        planId: plan.id,
        name: plan.name ?? "Untitled raid",
        mapKey: plan.mapKey ?? "",
        role: plan.role,
        relation: plan.relation,
        kind: "synced" as const,
        queued: 0,
        updatedAt: plan.updatedAt ?? plan.since,
        counts: null,
        documentKind: null,
        quests: 0,
      })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
}
