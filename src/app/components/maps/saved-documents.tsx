"use client";

import type { ReactNode } from "react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { deletePlan, duplicatePlan, usePlans } from "@/app/lib/maps/store";
import { downloadPlanFile } from "@/app/lib/maps/plan-file";
import { documentKind, documentPath, type DocumentKind } from "@/app/lib/maps/plan-kind";
import { useAccountView, useLibraryHydrated } from "@/app/lib/account-sync/account-session";
import { LibraryPlaceLine } from "@/app/components/account/nudges";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { AccountPlanRows } from "./account-plans";
import { cn } from "@/lib/utils";
import { DocumentRow } from "./document-row";

/** This browser's saved documents of one kind, newest first. */
export function useLocalDocuments(kind: DocumentKind) {
  return usePlans().filter((plan) => documentKind(plan) === kind);
}

/** How many sketches or briefings the user has saved (the account's when signed in), or null until known. */
export function useSavedDocumentCount(kind: DocumentKind) {
  const hydrated = useLibraryHydrated();
  const account = useAccountView();
  const local = useLocalDocuments(kind).length;
  if (account) return account.cachedPlans.filter((plan) => (plan.documentKind ?? "sketch") === kind).length;
  return hydrated ? local : null;
}

/** The id of a kind's saved list heading, to link to it. */
export function savedDocumentsId(kind: DocumentKind) {
  return `${kind}-saved-heading`;
}

/**
 * The user's saved sketches or briefings: the account's when signed in, otherwise this browser's,
 * with duplicate, download and delete on each browser row.
 */
export function SavedDocuments({
  kind,
  title,
  empty,
  onError,
}: {
  kind: DocumentKind;
  title: string;
  /** What to say when there are none, signed out. */
  empty: ReactNode;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const hydrated = useLibraryHydrated();
  const account = useAccountView();
  const plans = useLocalDocuments(kind);
  const allPlans = usePlans();
  const accountCount = account?.cachedPlans.filter((plan) => (plan.documentKind ?? "sketch") === kind).length ?? 0;

  function run(action: () => void, fallback: string) {
    try {
      action();
      onError("");
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : fallback);
    }
  }

  return (
    <section aria-labelledby={savedDocumentsId(kind)} className="flex scroll-mt-20 flex-col gap-3">
      <h2 id={savedDocumentsId(kind)} className={cn(SECTION_HEADING, "scroll-mt-20")}>
        {title}
        {account ? ` · ${accountCount}` : hydrated && plans.length > 0 ? ` · ${plans.length}` : ""}
      </h2>
      {hydrated && (account || allPlans.length > 0) && <LibraryPlaceLine placement="plans-list" count={allPlans.length} />}
      {account ? (
        <AccountPlanRows view={account} kind={kind} />
      ) : !hydrated ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {[0, 1].map((index) => (
            <div key={index} className="h-16.5 animate-pulse border border-line bg-panel" />
          ))}
        </div>
      ) : plans.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {plans.map((plan) => (
            <DocumentRow
              key={plan.id}
              plan={plan}
              kind={kind}
              onDuplicate={() =>
                run(() => {
                  const copy = duplicatePlan(plan.id);
                  if (copy) router.push(documentPath(kind, copy.id, false));
                }, "Couldn't duplicate it.")
              }
              onExport={() => run(() => downloadPlanFile([plan]), "Couldn't download it.")}
              onDelete={() => run(() => deletePlan(plan.id), "Couldn't delete it.")}
            />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-start gap-2 border border-dashed border-line-2 p-5">{empty}</div>
      )}
    </section>
  );
}
