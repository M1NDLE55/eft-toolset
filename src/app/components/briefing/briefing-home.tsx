"use client";

import { useState, type ReactNode } from "react";
import { ArrowRight, Check, ChevronRight, Layers, Trash2 } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { useRouter, useSearchParams } from "@/app/lib/navigation/hooks";
import { getMapConfig, mapConfigs } from "@/app/lib/maps/maps-config";
import { prefetchMap } from "@/app/lib/maps/prefetch";
import { getDefaultLayers } from "@/app/lib/maps/layer-options";
import { clearDraft, hasMarks, RAID_DRAFT_SLOT, useDraft, writeDraft } from "@/app/lib/maps/draft-store";
import { clearRaidSpots } from "@/app/lib/briefing/spot-store";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { activeLibrary } from "@/app/lib/account-sync/account-session";
import { mapPageKey } from "@/app/lib/quests/maps";
import { questMatches } from "@/app/lib/quests/filters";
import { raidLayers, raidQuestIds } from "@/app/lib/maps/plan-kind";
import { readSketchMarks, withSketchMarks, type SketchMarks } from "@/app/lib/briefing/sketch-source";
import { useGameMode } from "@/components/game-mode/context";
import { trackUsage } from "@/app/lib/usage/track";
import { useHydrated } from "@/app/lib/storage/use-store";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { SavedDocuments } from "@/app/components/maps/saved-documents";
import { focusRing } from "@/app/components/maps/ui";
import { cn } from "@/lib/utils";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";
import { QuestPicker, useMapQuests } from "./quest-picker";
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
 * How many quests on each map are available to the player now, by map page key; null until the
 * quests and the player's progress are in (and on the server, which has neither).
 */
function useAvailableByMap() {
  const { list, statuses } = useMapQuests(null);
  if (!list || !statuses) return null;
  const counts = new Map<string, number>();
  for (const quest of list.quests) {
    if (statuses.get(quest.id)?.state !== "available" || statuses.get(quest.id)?.otherFaction) continue;
    const pages = new Set(quest.maps.map((key) => list.maps[key]?.page ?? mapPageKey(key)).filter(Boolean));
    for (const page of pages) counts.set(page!, (counts.get(page!) ?? 0) + 1);
  }
  return counts;
}

/**
 * Raid Briefing's start: where you're heading, then what you're doing there. Starting opens
 * the raid as a draft in this browser, ready to use at once and to save, share or throw away.
 * Below are the briefings you saved.
 */
export function BriefingHome({ children }: { children?: ReactNode }) {
  const router = useRouter();
  const { gameMode } = useGameMode();
  const search = useSearchParams();
  const asked = search.get("map");
  const askedQuest = search.get("quest");
  const hydrated = useHydrated();
  const [picked, setMapKey] = useState<string | null>(null);
  // From a map page's "Plan a raid": that map, picked. Read after hydration, as the page is prerendered.
  const mapKey = picked ?? (hydrated && asked && getMapConfig(asked) ? asked : null);
  const { list: questList } = useMapQuests(null);
  const [chosenQuests, setQuests] = useState<string[] | null>(null);
  // From a quest's "Plan a raid with it": that quest, picked, if it has an objective on the map.
  const askedOnMap =
    mapKey && askedQuest && questList?.quests.some((quest) => quest.id === askedQuest && questMatches(quest, { map: mapKey }, questList));
  const quests = chosenQuests ?? (askedOnMap ? [askedQuest] : []);
  const [sketch, setSketch] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const draft = useDraft(RAID_DRAFT_SLOT);
  const available = useAvailableByMap();
  const config = mapKey ? getMapConfig(mapKey) : undefined;
  const draftConfig = draft ? getMapConfig(draft.mapKey) : undefined;
  const draftQuests = draft ? raidQuestIds(draft).length : 0;
  const inProgress = Boolean(draft && draftConfig && (draftQuests > 0 || hasMarks(draft)));

  function pickMap(next: MapConfig) {
    if (next.key !== mapKey) {
      setQuests([]);
      setSketch(null);
    }
    setMapKey(next.key);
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
          actions={<AskKnightLink prompt="Create a raid briefing for my open quests" label="Have Knight brief a raid" />}
          intro="Plan a raid around your quests. Pick the map you're heading to and the quests you'll do there. You get one page with the map (objectives marked, draw on it), a tab per quest, and the keys and items to bring with prices. Use it and throw it away, save it, or share it live with your squad."
        />

        {inProgress && draft && draftConfig && (
          <div className="flex flex-col gap-3 border border-accent-line bg-accent-deep p-4 sm:flex-row sm:items-center">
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
          <div role="group" aria-label="Choose a map" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {mapConfigs.map((entry) => {
              const on = entry.key === mapKey;
              const count = available?.get(entry.key) ?? 0;
              return (
                <button
                  key={entry.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => pickMap(entry)}
                  onPointerEnter={() => prefetchMap(entry, gameMode)}
                  onFocus={() => prefetchMap(entry, gameMode)}
                  className={cn(
                    "group flex min-h-16 items-center justify-between gap-2 border px-3 py-2.5 text-left transition-colors",
                    on ? "border-accent bg-accent-deep" : "border-line-2 bg-base hover:border-accent hover:bg-accent-deep",
                    focusRing
                  )}
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className={cn("line-clamp-2 text-xs font-bold uppercase tracking-widest", on ? "text-ink-title" : "text-ink group-hover:text-accent-hi")}>
                      {entry.name}
                    </span>
                    {/* Blank until the player's quests are in, rather than "No quests" on the server's copy. */}
                    <span className="min-h-[1lh] text-3xs uppercase tracking-widest text-ink-low">
                      {available && (count > 0 ? `${count} quest${count === 1 ? "" : "s"} available` : "No quests available")}
                    </span>
                  </span>
                  {on ? <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint group-hover:text-accent" aria-hidden />}
                </button>
              );
            })}
          </div>
        </section>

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
