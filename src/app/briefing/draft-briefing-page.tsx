"use client";

import { useEffect, useState } from "react";
import { Save, Trash2 } from "lucide-react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { RAID_DRAFT_SLOT, useDraft } from "@/app/lib/maps/draft-store";
import { saveDocument } from "@/app/lib/maps/store";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { useLibraryHydrated } from "@/app/lib/account-sync/account-session";
import { trackUsage } from "@/app/lib/usage/track";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { MapStageSkeleton } from "@/app/components/maps/map-chrome";
import { useDraftSession } from "@/app/components/maps/draft-session";
import { BriefingWorkspace } from "@/app/components/briefing/briefing-workspace";
import { headerAction, ShareLiveButton } from "@/app/components/briefing/share-live";

/**
 * /briefing/go: the raid in progress. It lives in this browser only (so a reload keeps it) until
 * it's saved, shared live (which saves it to the account) or discarded. With none in progress, back
 * to the start.
 */
export function DraftBriefingPage() {
  const router = useRouter();
  const hydrated = useLibraryHydrated();
  const draft = useDraft(RAID_DRAFT_SLOT);
  const config = draft ? getMapConfig(draft.mapKey) : undefined;
  // Saving or discarding clears the draft on the way to another page: not a reason to go back to the start.
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (hydrated && !config && !leaving) router.replace("/briefing");
  }, [hydrated, config, leaving, router]);

  if (!hydrated || !draft || !config) return <MapStageSkeleton>Loading your raid</MapStageSkeleton>;
  return <DraftBriefing initial={draft} config={config} onLeave={() => setLeaving(true)} />;
}

function content(plan: RaidPlan) {
  const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = plan;
  void [_id, _created, _updated];
  return rest;
}

function DraftBriefing({ initial, config, onLeave }: { initial: RaidPlan; config: MapConfig; onLeave: () => void }) {
  const router = useRouter();
  const draft = useDraftSession(RAID_DRAFT_SLOT, { initial });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(query = "") {
    const url = await saveDocument(content(draft.plan), `${config.name} raid`);
    trackUsage("plan.create", { subject: config.key });
    onLeave();
    draft.clear();
    router.push(`${url}${query}`);
  }

  return (
    <BriefingWorkspace
      plan={draft.plan}
      config={config}
      editor={{
        ...draft.editor,
        banner:
          error || draft.error ? (
            <p role="alert" className="border border-red-900/60 bg-base/92 px-3 py-2 text-xs text-red-200">
              {error || draft.error}
            </p>
          ) : undefined,
      }}
      status={<span className="text-accent-gold">Not saved</span>}
      actions={
        <>
          <ShareLiveButton plan={draft.plan} onGoLive={() => save("?invite=1")} />
          <button
            type="button"
            className={headerAction}
            disabled={saving}
            title="Keep this briefing to come back to"
            onClick={() => {
              setSaving(true);
              setError("");
              save().catch((reason: unknown) => {
                setError(reason instanceof Error ? reason.message : "Couldn't save it.");
                setSaving(false);
              });
            }}
          >
            <Save className="h-4 w-4" aria-hidden />
            <span className="max-sm:sr-only">{saving ? "Saving…" : "Save"}</span>
          </button>
          <ConfirmDialog
            trigger={
              <button type="button" className={headerAction} title="Discard this briefing">
                <Trash2 className="h-4 w-4" aria-hidden />
                <span className="sr-only">Discard</span>
              </button>
            }
            title="Discard this raid?"
            description="The quests you picked and what you drew are removed. Your quest progress is kept."
            confirmLabel="Discard"
            onConfirm={() => {
              onLeave();
              draft.clear();
              router.push("/briefing");
            }}
          />
        </>
      }
    />
  );
}
