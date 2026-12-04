"use client";

import { useEffect } from "react";
import { Trash2 } from "lucide-react";
import { useParams, useRouter } from "@/app/lib/navigation/hooks";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { deletePlan, getPlan, savePlan, saveDocument, usePlans } from "@/app/lib/maps/store";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { documentPath, isRaidPlan } from "@/app/lib/maps/plan-kind";
import { useLibraryHydrated } from "@/app/lib/account-sync/account-session";
import { LocalMissing } from "@/components/local-missing";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { MovedOrMissing } from "@/app/components/account/moved-or-missing";
import { MapStageSkeleton } from "@/app/components/maps/map-chrome";
import { useStoredSession } from "@/app/components/maps/draft-session";
import { BriefingWorkspace } from "@/app/components/briefing/briefing-workspace";
import { headerAction, ShareLiveButton } from "@/app/components/briefing/share-live";

const HOME = { href: "/briefing", label: "Raid Briefing" };

/**
 * /briefing/<id>: a briefing saved in this browser. Before Maps and Raid Briefing split,
 * sketches had these URLs, so a sketch's id goes on to its page on Maps.
 */
export function LocalBriefingPage() {
  const { plan: id } = useParams<{ plan: string }>();
  const router = useRouter();
  const hydrated = useLibraryHydrated();
  const plan = usePlans().find((candidate) => candidate.id === id);
  const sketch = plan ? !isRaidPlan(plan) : false;

  useEffect(() => {
    if (sketch) router.replace(documentPath("sketch", id, false));
  }, [sketch, id, router]);

  if (!hydrated || sketch) return <MapStageSkeleton>Loading briefing</MapStageSkeleton>;
  if (!plan) return <MovedOrMissing kind="plan" id={id} />;
  const config = getMapConfig(plan.mapKey);
  if (!config) return <LocalMissing title="This briefing's map is no longer available" backHref={HOME.href} backLabel="Back to Raid Briefing" />;
  return <LocalBriefing key={plan.id} plan={plan} config={config} />;
}

function LocalBriefing({ plan: stored, config }: { plan: RaidPlan; config: MapConfig }) {
  const router = useRouter();
  const session = useStoredSession({
    plan: stored,
    read: () => getPlan(stored.id) ?? stored,
    write: (next) => void savePlan(next),
  });

  return (
    <BriefingWorkspace
      plan={session.plan}
      config={config}
      home={HOME}
      editor={{
        ...session.editor,
        banner: session.error ? (
          <p role="alert" className="border border-red-900/60 bg-base/92 px-3 py-2 text-xs text-red-200">
            Not saved: {session.error}
          </p>
        ) : undefined,
      }}
      status={<span>Saved in this browser</span>}
      actions={
        <>
          <ShareLiveButton
            plan={session.plan}
            onGoLive={async () => {
              // Signed in now: the account gets a copy, which is the one shared from here on.
              const { id: _id, createdAt: _created, updatedAt: _updated, ...content } = session.plan;
              void [_id, _created, _updated];
              const url = await saveDocument(content, `${config.name} raid`);
              router.push(`${url}?invite=1`);
            }}
          />
          <ConfirmDialog
            trigger={
              <button type="button" className={headerAction} title="Delete this briefing">
                <Trash2 className="h-4 w-4" aria-hidden />
                <span className="sr-only">Delete</span>
              </button>
            }
            title="Delete this briefing?"
            description="It's removed from this browser. Your quest progress is kept."
            confirmLabel="Delete"
            onConfirm={() => {
              deletePlan(stored.id);
              router.push(HOME.href);
            }}
          />
        </>
      }
    />
  );
}
