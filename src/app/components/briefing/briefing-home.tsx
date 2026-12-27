"use client";

import { useState, type ReactNode } from "react";
import { ArrowRight, Layers, Trash2 } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { useRouter, useSearchParams } from "@/app/lib/navigation/hooks";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { getFloorPlanMap } from "@/app/lib/maps/undrawn";
import { MapThumbnail } from "@/app/components/maps/map-card";
import { MapPicker } from "@/app/components/maps/map-picker";
import { getDefaultLayers } from "@/app/lib/maps/layer-options";
import { clearDraft, hasMarks, RAID_DRAFT_SLOT, useDraft, writeDraft } from "@/app/lib/maps/draft-store";
import { clearRaidSpots } from "@/app/lib/briefing/spot-store";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { activeLibrary } from "@/app/lib/account-sync/account-session";
import { useQuestSummary } from "@/app/lib/quests/summary";
import { questMatches } from "@/app/lib/quests/filters";
import { raidLayers, raidQuestIds } from "@/app/lib/maps/plan-kind";
import { readSketchMarks, withSketchMarks, type SketchMarks } from "@/app/lib/briefing/sketch-source";
import { trackUsage } from "@/app/lib/usage/track";
import { useHydrated } from "@/app/lib/storage/use-store";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { SavedDocuments } from "@/app/components/maps/saved-documents";
import { focusRing } from "@/app/components/maps/ui";
import { cn } from "@/lib/utils";
import { KnightStrip } from "@/app/components/home/knight-strip";
import { QuestPicker } from "./quest-picker";
import { FloorPlanBriefing } from "./floor-plan-briefing";
import { useSketchChoices } from "./sketch-picker";

const step = "flex size-6 shrink-0 items-center justify-center border border-accent text-2xs font-bold text-accent-hi";

function StepHeading({ number, children, id }: { number: number; children: ReactNode; id: string }) {
  return (
    <h2 id={id} className={cn(SECTION_HEADING, "flex items-center gap-2")}>
      <span className={step} aria-hidden>
        {number}
      </span>
      {children}
    </h2>
  );
}

/**
 * Raid Briefing's start: where you're heading, then what you're doing there. Starting opens
 * the raid as a draft in this browser, ready to use at once and to save, share or throw away.
 * Below are the briefings you saved.
 */
export function BriefingHome({ children }: { children?: ReactNode }) {
  const router = useRouter();
  const search = useSearchParams();
  const asked = search.get("map");
  const askedQuest = search.get("quest");
  const hydrated = useHydrated();
  const [picked, setMapKey] = useState<string | null>(null);
  // From a map page's "Plan a raid": that map, picked. Read after hydration, as the page is prerendered.
  const mapKey = picked ?? (hydrated && asked && (getMapConfig(asked) || getFloorPlanMap(asked)) ? asked : null);
  const { list: questList, summary } = useQuestSummary();
  const [chosenQuests, setQuests] = useState<string[] | null>(null);
  // From a quest's "Plan a raid with it": that quest, picked, if it has an objective on the map.
  const askedOnMap =
    mapKey && askedQuest && questList?.quests.some((quest) => quest.id === askedQuest && questMatches(quest, { map: mapKey }, questList));
  const quests = chosenQuests ?? (askedOnMap ? [askedQuest] : []);
  const [sketch, setSketch] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const draft = useDraft(RAID_DRAFT_SLOT);
  const config = mapKey ? getMapConfig(mapKey) : undefined;
  // A map with no drawing, only the game's floor plan: shown as a picture, with no raid to start.
  const floorPlanMap = mapKey && !config ? getFloorPlanMap(mapKey) : undefined;
  const draftConfig = draft ? getMapConfig(draft.mapKey) : undefined;
  const draftQuests = draft ? raidQuestIds(draft).length : 0;
  const inProgress = Boolean(draft && draftConfig && (draftQuests > 0 || hasMarks(draft)));

  function pickMap(next: string) {
    if (next !== mapKey) {
      setQuests([]);
      setSketch(null);
    }
    setMapKey(next);
    requestAnimationFrame(() => document.getElementById("raid-quests")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function start(chosen: MapConfig, sketchMarks: SketchMarks | undefined) {
    const now = Date.now();
    const base: RaidPlan = {
      id: "raid-draft",
      name: `${chosen.name} raid`,
      mapKey: chosen.key,
      createdAt: now,
      updatedAt: now,
      enabledLayers: raidLayers(getDefaultLayers(chosen, null), quests),
      route: [],
      drawings: [],
      notes: [],
    };
    writeDraft(RAID_DRAFT_SLOT, sketchMarks ? withSketchMarks(base, sketchMarks) : base);
    // A new raid: the last one's ticked-off spots don't carry over.
    clearRaidSpots(base.id);
    trackUsage("briefing.start", { subject: chosen.key });
    router.push("/briefing/go");
  }

  function begin() {
    if (!config) return;
    setStarting(true);
    setError("");
    const choice = sketch ? sketchChoices.find((entry) => entry.key === sketch) : undefined;
    (choice ? readSketchMarks(choice.source, activeLibrary()) : Promise.resolve(undefined))
      .then((marks) => start(config, marks))
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Couldn't start the raid.");
        setStarting(false);
      });
  }

  const sketchChoices = useSketchChoices(mapKey ?? "");
  const startButton = (
    <Button size="lg" disabled={!config || starting} onClick={inProgress ? undefined : begin} className="max-sm:w-full">
      {starting ? "Starting…" : quests.length > 0 ? `Start raid with ${quests.length} quest${quests.length === 1 ? "" : "s"}` : "Start raid"}
      <ArrowRight aria-hidden />
    </Button>
  );

  return (
    <div className={PAGE_MAIN}>
      <div className={PAGE_COLUMN}>
        <PageHeader
          title={
            <>
              Raid Briefing<span className="sr-only"> for Escape from Tarkov</span>
            </>
          }
          intro="Pick a map and your quests. Get marked objectives, quest steps and a packing list with prices. Save the briefing or share it live with your squad."
        />

        {inProgress && draft && draftConfig && (
          <div className="flex flex-col gap-3 border border-accent-line bg-accent-deep p-4 sm:flex-row sm:items-center">
            <MapThumbnail mapKey={draftConfig.key} className="hidden sm:block" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm font-bold text-ink-title">Your raid in progress</p>
              <p className="text-xs text-ink-mid">
                {draftConfig.name} · {draftQuests} quest{draftQuests === 1 ? "" : "s"} · not saved
              </p>
            </div>
            <div className="flex gap-2">
              <Button asChild>
                <Link href="/briefing/go">
                  Continue <ArrowRight aria-hidden />
                </Link>
              </Button>
              <ConfirmDialog
                trigger={
                  <Button variant="outline" title="Discard the raid in progress">
                    <Trash2 aria-hidden />
                    <span className="sr-only">Discard</span>
                  </Button>
                }
                title="Discard the raid in progress?"
                description="Its quests and drawings are removed. Your quest progress is kept."
                confirmLabel="Discard"
                onConfirm={() => clearDraft(RAID_DRAFT_SLOT)}
              />
            </div>
          </div>
        )}

        <section aria-labelledby="raid-map" className="flex flex-col gap-3">
          <StepHeading number={1} id="raid-map">
            Where are you heading?
          </StepHeading>
          <MapPicker selected={mapKey} available={summary?.byMap} onPick={pickMap} />
        </section>

        {floorPlanMap && (
          <section aria-labelledby="raid-quests" className="flex scroll-mt-20 flex-col gap-3">
            <StepHeading number={2} id="raid-quests">
              {floorPlanMap.name}: floor plan only
            </StepHeading>
            <FloorPlanBriefing map={floorPlanMap} available={summary?.byMap.get(floorPlanMap.key)} />
          </section>
        )}

        {config && (
          <section aria-labelledby="raid-quests" className="flex scroll-mt-20 flex-col gap-3">
            <StepHeading number={2} id="raid-quests">
              What are you doing on {config.name}?
            </StepHeading>
            <p className="text-sm text-ink-muted">Pick any number of quests, or none to just take the map. You can add and remove them later.</p>
            <QuestPicker
              mapKey={config.key}
              selected={quests}
              onToggle={(quest) => setQuests(quests.includes(quest.id) ? quests.filter((id) => id !== quest.id) : [...quests, quest.id])}
            />

            {sketchChoices.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="flex items-center gap-2 text-3xs font-bold uppercase tracking-widest text-accent-hi">
                  <Layers className="h-3.5 w-3.5" aria-hidden /> Start from a sketch (optional)
                </h3>
                <div className="flex flex-wrap gap-2">
                  {[{ key: null, name: "Blank map" }, ...sketchChoices].map((choice) => (
                    <button
                      key={choice.key ?? "blank"}
                      type="button"
                      aria-pressed={sketch === choice.key}
                      onClick={() => setSketch(choice.key)}
                      className={cn(
                        "border px-3 py-2 text-xs transition-colors",
                        sketch === choice.key ? "border-accent bg-accent-deep text-ink-title" : "border-line-2 text-ink-soft hover:border-line-3",
                        focusRing
                      )}
                    >
                      {choice.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-line bg-base/95 px-4 py-3 backdrop-blur-xs sm:mx-0 sm:flex-row sm:items-center sm:border sm:px-3">
              <p className="min-w-0 flex-1 text-xs text-ink-muted">
                {config.name}
                {quests.length > 0 ? ` · ${quests.length} quest${quests.length === 1 ? "" : "s"}` : " · no quests yet"}
              </p>
              {error && (
                <p role="alert" className="text-xs text-red-300">
                  {error}
                </p>
              )}
              {inProgress ? (
                <ConfirmDialog
                  trigger={startButton}
                  title="Replace the raid in progress?"
                  description="You have a raid in progress that isn't saved. Starting this one replaces it."
                  confirmLabel="Start this raid"
                  onConfirm={begin}
                />
              ) : (
                startButton
              )}
            </div>
          </section>
        )}

        <KnightStrip layout="briefing" />
        <SavedDocuments
          kind="raid"
          title="Saved briefings"
          onError={setError}
          empty={
            <>
              <p className="text-sm font-bold uppercase tracking-widest text-ink">No saved briefings</p>
              <p className="text-sm text-ink-muted">
                A raid works without saving. Save one from its page to come back to it here, for a route you run often or a quest line you&apos;re
                working through.
              </p>
            </>
          }
        />
        {children}
      </div>
    </div>
  );
}
