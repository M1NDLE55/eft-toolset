"use client";

import { useEffect, useMemo, useState } from "react";
import { Crosshair, KeyRound, Save, Trash2 } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { useRouter } from "@/app/lib/navigation/hooks";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { getDefaultLayers } from "@/app/lib/maps/layer-options";
import { useStoredLayers, writeStoredLayers } from "@/app/lib/maps/layer-store";
import { hasMarks, mapDraftSlot } from "@/app/lib/maps/draft-store";
import { saveDocument } from "@/app/lib/maps/store";
import type { RaidPlan } from "@/app/lib/maps/types";
import { useMapDetails } from "@/app/lib/cache/raidPlanner";
import { trackUsage } from "@/app/lib/usage/track";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { cn } from "@/lib/utils";
import { useDraftSession } from "./draft-session";
import { PlanEditor } from "./plan-editor";
import { SharePlan } from "./share-plan";
import { focusRing, iconButton } from "./ui";

/**
 * A map page's map: open it and draw. What's drawn is kept in this browser as a draft until it's
 * saved as a sketch (to the account when signed in), shared as a link, or cleared. The layers shown
 * are the viewer's choice for this map, kept across visits.
 *
 * withGuide leaves room under the map for the strip that links down to the written guide.
 */
export function MapWorkspace({ mapKey, withGuide = false, hasKeys = false }: { mapKey: string; withGuide?: boolean; hasKeys?: boolean }) {
  const config = getMapConfig(mapKey)!;
  const router = useRouter();
  const { details } = useMapDetails(config.key);
  const storedLayers = useStoredLayers(config.key);
  const layers = useMemo(() => storedLayers ?? getDefaultLayers(config, details), [storedLayers, config, details]);
  const [now] = useState(() => Date.now());
  const initial = useMemo<RaidPlan>(
    () => ({
      id: `draft-${config.key}`,
      name: `${config.name} sketch`,
      mapKey: config.key,
      createdAt: now,
      updatedAt: now,
      enabledLayers: [],
      route: [],
      drawings: [],
      notes: [],
    }),
    [config, now]
  );
  const draft = useDraftSession(mapDraftSlot(config.key), { initial, layers: { value: layers, write: (ids) => writeStoredLayers(config.key, ids) } });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const marked = hasMarks(draft.plan);

  useEffect(() => {
    trackUsage("map.view", { subject: config.key });
  }, [config.key]);

  function save() {
    setSaving(true);
    const { id: _id, createdAt: _created, updatedAt: _updated, ...content } = draft.plan;
    void [_id, _created, _updated];
    saveDocument(content, `${config.name} sketch`)
      .then((url) => {
        trackUsage("sketch.save", { subject: config.key });
        draft.clear();
        router.push(url);
      })
      .catch((reason: unknown) => {
        setSaveError(reason instanceof Error ? reason.message : "Couldn't save this sketch.");
        setSaving(false);
      });
  }

  const actionClass = cn(
    // A phone shows the icon alone, so the map's name has room.
    "flex h-10 shrink-0 items-center gap-1.5 border-l border-line-2 px-3 text-3xs font-bold uppercase tracking-widest transition-colors max-sm:w-10 max-sm:justify-center max-sm:px-0 sm:h-9",
    focusRing
  );

  return (
    <>
      <PlanEditor
        storedPlan={draft.plan}
        config={config}
        className={cn(withGuide && "h-[calc(100dvh-var(--shell-top)-(--spacing(11)))]")}
        home={{ href: "/maps", label: "All maps" }}
        trackOpen={false}
        title={
          <>
            {config.name}
            <span className="sr-only"> interactive map</span>
          </>
        }
        subtitle={
          details?.raidDuration || details?.players
            ? [details.raidDuration && `${details.raidDuration} min`, details.players && `${details.players} players`].filter(Boolean).join(" · ")
            : "Interactive map"
        }
        actions={
          <>
            {hasKeys && (
              <Link href={`/keys/${encodeURIComponent(config.key)}`} className={cn(iconButton, "max-sm:hidden")} title={`${config.name} keys: every key, live price and quest use`}>
                <KeyRound className="h-4 w-4" aria-hidden />
                <span className="sr-only">{config.name} keys and prices</span>
              </Link>
            )}
            <Link href={`/briefing?map=${encodeURIComponent(config.key)}`} className={cn(iconButton, "max-sm:hidden")} title={`Brief a raid on ${config.name}: your quests, the keys and items to bring`}>
              <Crosshair className="h-4 w-4" aria-hidden />
              <span className="sr-only">Start a raid briefing for {config.name}</span>
            </Link>
            {draft.started && (
              <ConfirmDialog
                trigger={
                  <button type="button" className={iconButton} title="Clear the map">
                    <Trash2 className="h-4 w-4" aria-hidden />
                    <span className="sr-only">Clear what you drew</span>
                  </button>
                }
                title="Clear the map?"
                description="Everything you drew on this map and haven't saved is removed."
                confirmLabel="Clear"
                onConfirm={() => draft.clear()}
              />
            )}
            <button
              type="button"
              onClick={save}
              disabled={!marked || saving}
              title={marked ? "Save as a sketch" : "Draw something first, then save it as a sketch"}
              className={cn(actionClass, marked ? "text-accent hover:bg-line hover:text-accent-hi" : "text-ink-faint")}
            >
              <Save className="h-4 w-4" aria-hidden />
              <span className="max-sm:sr-only">
                {saving ? "Saving…" : "Save"}
                <span className="sr-only"> as a sketch</span>
              </span>
            </button>
          </>
        }
        session={{
          ...draft.editor,
          share: <SharePlan plan={draft.plan} />,
          banner:
            saveError || draft.error ? (
              <p role="alert" className="border border-red-900/60 bg-base/92 px-3 py-2 text-xs text-red-200">
                {saveError || draft.error}
              </p>
            ) : undefined,
        }}
      />
    </>
  );
}
