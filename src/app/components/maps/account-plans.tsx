"use client";

import { useState } from "react";
import { CloudOff, LoaderCircle, Map as MapIcon, Trash2, Users } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { prefetchMap } from "@/app/lib/maps/prefetch";
import type { LibraryView } from "@/app/lib/account-sync/account-library";
import { activeLibrary } from "@/app/lib/account-sync/account-session";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useGameMode } from "@/components/game-mode/context";
import { documentPath, type DocumentKind } from "@/app/lib/maps/plan-kind";
import { eyebrow, focusRing } from "./ui";
import { cn } from "@/lib/utils";

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

/**
 * The account's sketches or briefings (§4): the ones the user owns and the ones shared with them, as cached in this
 * browser (so the list works offline), plans made offline that haven't saved yet, and offline copies.
 * Each opens at its kind's account page; members, links and copying are in its menu. The owner can
 * also delete one from here.
 */
export function AccountPlanRows({ view, kind = "sketch" }: { view: LibraryView; kind?: DocumentKind }) {
  const [filter, setFilter] = useState<"all" | "owned" | "shared">("all");
  const known = new Set(view.cachedPlans.map((plan) => plan.planId));
  const rows = [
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
  ]
    // Not cached yet, a document's kind is unknown: it lists with the sketches until it downloads.
    .filter((plan) => (plan.documentKind ?? "sketch") === kind)
    .filter((plan) => filter === "all" || plan.relation === filter)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const shared = view.cachedPlans.some((plan) => plan.relation === "shared") || view.plans.some((plan) => plan.relation === "shared");

  return (
    <>
      {shared && (
        <div className="flex gap-2" role="group" aria-label="Show">
          {(["all", "owned", "shared"] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              onClick={() => setFilter(choice)}
              aria-pressed={filter === choice}
              className={cn(eyebrow, "border px-2 py-1", filter === choice ? "border-accent text-ink-title" : "border-line-2 text-ink-muted")}
            >
              {choice === "all" ? "All" : choice === "owned" ? "Mine" : "Shared with me"}
            </button>
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 border border-dashed border-line-2 p-5">
          <p className="text-sm font-bold uppercase tracking-widest text-ink">{kind === "raid" ? "No saved briefings" : "No sketches yet"}</p>
          <p className="text-sm text-ink-muted">
            {kind === "raid"
              ? "Saved briefings are kept in your account, on every device you sign in on. Start one above, or save the raid you're on."
              : "Sketches are saved to your account, on every device you sign in on. Open a map, draw on it and press Save, or import a file."}
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((plan) => (
            <AccountPlanRow key={plan.planId} plan={plan} kind={kind} />
          ))}
        </ul>
      )}
    </>
  );
}

function AccountPlanRow({ plan, kind }: { plan: LibraryView["cachedPlans"][number]; kind: DocumentKind }) {
  const { gameMode } = useGameMode();
  const config = getMapConfig(plan.mapKey);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const noun = kind === "raid" ? "briefing" : "sketch";
  const name = plan.name || (kind === "raid" ? "Untitled raid" : "Untitled sketch");
  // Only a plan that's on the server, and the owner's: others leave from its menu instead.
  const deletable = plan.relation === "owned" && plan.kind === "synced";

  async function remove() {
    setDeleting(true);
    setError("");
    try {
      const response = await fetch(`/api/plans/${encodeURIComponent(plan.planId)}`, { method: "DELETE", cache: "no-store" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body.error?.message ?? "Couldn't delete it.");
      }
      await activeLibrary()?.catchUp();
    } catch (reason) {
      setError(reason instanceof Error && reason.message !== "Failed to fetch" ? reason.message : "Couldn't delete it. Deleting needs a connection.");
      setDeleting(false);
    }
  }

  const badge =
    plan.kind === "offline-copy" ? "Offline copy" : plan.kind === "pending-create" ? "Not saved yet" : plan.relation === "shared" ? (plan.role === "editor" ? "Editor" : "Viewer") : null;
  return (
    <li className="flex items-stretch border border-line-2 bg-base transition-colors hover:border-line-3">
      <Link
        href={documentPath(kind, plan.planId, true)}
        onPointerEnter={() => config && prefetchMap(config, gameMode)}
        onFocus={() => config && prefetchMap(config, gameMode)}
        className={cn("group flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-3 sm:px-4", focusRing)}
      >
        <span className="flex items-center gap-2 truncate text-sm font-bold text-ink-strong group-hover:text-accent-hi">
          {plan.name || (kind === "raid" ? "Untitled raid" : "Untitled sketch")}
          {badge && <span className="border border-accent-line px-1.5 text-3xs font-bold uppercase tracking-widest text-accent-hi">{badge}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-3xs uppercase tracking-widest text-ink-muted">
          <span className="flex items-center gap-1 text-accent">
            <MapIcon className="h-3 w-3" aria-hidden />
            {config?.name ?? "Unknown map"}
          </span>
          {plan.relation === "shared" && (
            <span className="flex items-center gap-1">
              <Users className="h-3 w-3" aria-hidden /> Shared with you
            </span>
          )}
          {kind === "raid" && plan.quests > 0 && <span>{plan.quests} quest{plan.quests === 1 ? "" : "s"}</span>}
          {plan.counts && (
            <span className="max-sm:hidden">
              {plan.counts.route} waypoints · {plan.counts.drawings} drawings · {plan.counts.notes} notes
            </span>
          )}
          {plan.queued > 0 && (
            <span className="flex items-center gap-1 text-accent-hi">
              <CloudOff className="h-3 w-3" aria-hidden /> {plan.queued} waiting
            </span>
          )}
          {plan.updatedAt > 0 && <span>{dateFormat.format(plan.updatedAt)}</span>}
        </span>
        {error && (
          <span role="alert" className="text-xs text-red-300">
            {error}
          </span>
        )}
      </Link>
      {deletable && (
        <div className="flex shrink-0 items-center border-l border-line">
          <ConfirmDialog
            trigger={
              <button
                type="button"
                title={`Delete ${noun}`}
                disabled={deleting}
                className={cn(
                  "flex h-full min-h-12 w-12 items-center justify-center text-ink-muted transition-colors hover:bg-[#1a0e0e] hover:text-red-300 disabled:opacity-50",
                  focusRing
                )}
              >
                {deleting ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
                <span className="sr-only">Delete {name}</span>
              </button>
            }
            title={`Delete ${name}?`}
            description={`The ${noun} is deleted for everyone in it, and its links stop working. This can't be undone.`}
            confirmLabel="Delete"
            onConfirm={() => void remove()}
          />
        </div>
      )}
    </li>
  );
}
