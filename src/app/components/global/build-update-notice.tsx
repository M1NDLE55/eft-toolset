"use client";

import { useState, useSyncExternalStore } from "react";
import { RefreshCw, X } from "lucide-react";
import { applyBuildUpdate, isApplyingBuildUpdate, isBuildUpdateAvailable, subscribeBuildUpdate } from "@/app/lib/build-update";

/**
 * Offers a reload once a newer build is live, for a visitor who stays on one page. Dismissing it
 * changes nothing else: links to other pages still load the new build (build-update.ts).
 */
export function BuildUpdateNotice() {
  const available = useSyncExternalStore(subscribeBuildUpdate, isBuildUpdateAvailable, () => false);
  const reloading = useSyncExternalStore(subscribeBuildUpdate, isApplyingBuildUpdate, () => false);
  const [dismissed, setDismissed] = useState(false);

  if (!available || dismissed) return null;

  return (
    <div role="status" className="pointer-events-auto flex max-w-sm items-start gap-3 border border-line-2 bg-panel p-3 text-xs text-ink-body shadow-lg">
      <RefreshCw className={`mt-0.5 h-4 w-4 shrink-0 text-accent${reloading ? " animate-spin" : ""}`} aria-hidden />
      <div className="flex min-w-0 flex-col gap-2">
        <p>A new version of EFT Toolset is ready.</p>
        <button
          type="button"
          disabled={reloading}
          onClick={() => void applyBuildUpdate()}
          className="self-start border border-accent-muted bg-accent-wash px-2.5 py-1 font-bold text-accent-gold hover:bg-accent-wash focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {reloading ? "Reloading…" : "Reload"}
        </button>
      </div>
      <button type="button" title="Dismiss" onClick={() => setDismissed(true)} className="text-ink-muted hover:text-ink-strong">
        <X className="h-4 w-4" aria-hidden />
        <span className="sr-only">Dismiss</span>
      </button>
    </div>
  );
}
