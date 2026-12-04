"use client";

import { useRouter } from "@/app/lib/navigation/hooks";
import { PlanEditor } from "@/app/components/maps/plan-editor";
import { SharePlan } from "@/app/components/maps/share-plan";
import { AccountPlan } from "./account-plan";
import { PlanMembersButton } from "./plan-members";

const HOME = { href: "/maps", label: "Back to maps" };

/** /maps/p/<planId>: a sketch saved to an account. Shared as a snapshot link; not live. */
export function AccountSketchPage() {
  const router = useRouter();
  return (
    <AccountPlan kind="sketch" live={false} home={HOME}>
      {({ planId, session, view, config, editor }) => (
        <PlanEditor
          key={planId}
          storedPlan={view.plan}
          config={config}
          session={{
            ...editor,
            share: (
              <>
                {(view.role === "owner" || view.allowCopy) && <SharePlan plan={view.plan} />}
                <PlanMembersButton session={session} view={view} collaborative={false} noun="sketch" onLeft={() => router.push(HOME.href)} />
              </>
            ),
          }}
        />
      )}
    </AccountPlan>
  );
}
