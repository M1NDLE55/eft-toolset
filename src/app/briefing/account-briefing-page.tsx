"use client";

import { useEffect, useState } from "react";
import { Radio, WifiOff } from "lucide-react";
import { useRouter, useSearchParams } from "@/app/lib/navigation/hooks";
import { AccountPlan } from "@/app/maps/plan/account-plan";
import { deleteAccountPlan, PlanMembersButton } from "@/app/maps/plan/plan-members";
import { PresenceStack } from "@/app/maps/plan/presence";
import { BriefingWorkspace } from "@/app/components/briefing/briefing-workspace";

const HOME = { href: "/briefing", label: "Raid Briefing" };

/**
 * /briefing/p/<planId>: a briefing in an account, live for everyone in it: the quests, the
 * map's drawings and who's here update as they change. Members and invites are in its menu;
 * `?invite=1` (after "Share live") opens that menu at once.
 */
export function AccountBriefingPage() {
  const router = useRouter();
  const [invite] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("invite") === "1");
  const asked = useSearchParams().get("invite") === "1";

  // The menu opens once; a reload shouldn't open it again.
  useEffect(() => {
    if (asked) router.replace(window.location.pathname, { scroll: false });
  }, [asked, router]);

  return (
    <AccountPlan kind="raid" live home={HOME}>
      {({ session, view, config, editor }) => (
        <BriefingWorkspace
          plan={view.plan}
          config={config}
          home={HOME}
          editor={{ ...editor, share: null }}
          onDelete={
            view.role === "owner"
              ? {
                  description: "It's deleted for everyone, and its links stop working. This can't be undone. To keep it and just stop sharing, use Stop sharing instead.",
                  run: async () => {
                    if (!view.online) throw new Error("Deleting needs a connection.");
                    await deleteAccountPlan(session.planId);
                    router.push(HOME.href);
                  },
                }
              : undefined
          }
          status={
            <>
              {view.live ? (
                <span className="flex items-center gap-1 text-[#9bc878]">
                  <Radio className="h-3 w-3" aria-hidden /> Live
                </span>
              ) : (
                <span className="flex items-center gap-1">
                  <WifiOff className="h-3 w-3" aria-hidden /> {view.online ? "Connecting" : "Offline"}
                </span>
              )}
              <PresenceStack view={view} />
            </>
          }
          actions={
            <PlanMembersButton
              session={session}
              view={view}
              noun="briefing"
              defaultOpen={invite && view.role === "owner"}
              onLeft={() => router.push(HOME.href)}
            />
          }
        />
      )}
    </AccountPlan>
  );
}
