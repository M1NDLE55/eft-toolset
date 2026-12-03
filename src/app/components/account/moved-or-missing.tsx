"use client";

import { useEffect } from "react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { useAccountMode } from "@/app/lib/account-sync/account-session";
import { useMovedPath, type MovedKind } from "@/app/lib/account-sync/moved-ids";
import { useStore } from "@/app/lib/storage/use-store";
import { BUILD_STORE } from "@/app/lib/builds/store";
import { PLAN_STORE } from "@/app/lib/raid-planner/store";
import { LocalMissing } from "@/components/local-missing";
import { Button } from "@/components/ui/button";
import { openLibraryMigration, useLibraryMigrationShowing } from "./library-migration";

const LABELS: Record<MovedKind, { title: string; backHref: string; backLabel: string; noun: string }> = {
  build: { title: "Build not found", backHref: "/gun-builder", backLabel: "Back to builds", noun: "build" },
  plan: { title: "Plan not found", backHref: "/raid-planner", backLabel: "Back to plans", noun: "plan" },
};

/**
 * A build or plan page whose id isn't in the library being read. Signed in, an id that moved to the
 * account goes on to the account's copy (`suffix` keeps a sub-page such as `/list`); one still in
 * this browser's signed-out library offers the move. Otherwise it's "not found".
 */
export function MovedOrMissing({ kind, id, suffix = "" }: { kind: MovedKind; id: string; suffix?: string }) {
  const router = useRouter();
  const account = useAccountMode() === "account";
  const moved = useMovedPath(kind, id);
  const builds = useStore(BUILD_STORE);
  const plans = useStore(PLAN_STORE);
  // Not while the move dialog is open: the account's page may be a full page load.
  const migrating = useLibraryMigrationShowing();
  const target = account && moved ? `${moved}${suffix}` : null;

  useEffect(() => {
    if (target && !migrating) router.replace(target);
  }, [router, target, migrating]);

  const labels = LABELS[kind];
  if (target) {
    return (
      <p role="status" className="py-16 text-center text-sm text-ink-muted">
        Opening it from your account…
      </p>
    );
  }
  const inBrowser = account && (kind === "build" ? builds.some((build) => build.id === id) : plans.some((plan) => plan.id === id));
  if (inBrowser) {
    return (
      <LocalMissing title={`This ${labels.noun} is in this browser`} backHref={labels.backHref} backLabel={labels.backLabel}>
        <p className="text-sm text-muted-foreground">It&apos;s saved in this browser, not in your account yet. Move it to open it here.</p>
        <Button onClick={openLibraryMigration}>Move to your account</Button>
      </LocalMissing>
    );
  }
  return <LocalMissing title={labels.title} backHref={labels.backHref} backLabel={labels.backLabel} />;
}
