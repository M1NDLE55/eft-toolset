"use client";

import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, Columns2, LoaderCircle, Map as MapIcon, Package, Pencil, PencilRuler, Plus, Rows2, Trash2 } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { useRouter } from "@/app/lib/navigation/hooks";
import { questName } from "@/app/lib/quests/display";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { MAX_PLAN_NAME_LENGTH } from "@/app/lib/maps/limits";
import { raidQuestIds, withRaidQuests } from "@/app/lib/maps/plan-kind";
import { withSketchMarks } from "@/app/lib/briefing/sketch-source";
import { useBriefingQuests } from "@/app/lib/briefing/use-briefing-quests";
import { clearRaidSpots, setSpotDone, useRaidSpots } from "@/app/lib/briefing/spot-store";
import { QUEST_PROGRESS_STORE, setObjectiveDone, useQuestProgress } from "@/app/lib/quests/progress-store";
import { readStore } from "@/app/lib/storage/versioned-store";
import { useHydrated } from "@/app/lib/storage/use-store";
import { useRaidLayout, useRaidPanelWidth, writeRaidLayout } from "@/app/lib/briefing/layout-store";
import { useGameMode } from "@/components/game-mode/context";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { ObjectiveLocatorProvider, QuestTrackingProvider, type ObjectiveLocator } from "@/app/components/quests/quest-tracker";
import { mapPageKey } from "@/app/lib/quests/maps";
import { PlanEditor, type EditorSession } from "@/app/components/maps/plan-editor";
import { focusRing, iconButton } from "@/app/components/maps/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { cn } from "@/lib/utils";
import { EndRaidButton, type EndRaid } from "./end-raid";
import { ItemsPanel } from "./items-panel";
import { PANEL_WIDTH_VAR, PanelResizer } from "./panel-resizer";
import { QuestMarkers, questColor, type QuestTicks } from "./quest-markers";
import { QuestPanel } from "./quest-panel";
import { QuestPicker } from "./quest-picker";
import { QuestTabs } from "./quest-tabs";
import { SketchPicker } from "./sketch-picker";

type Tab = "map" | "items" | `quest:${string}`;

export interface BriefingWorkspaceProps {
  plan: RaidPlan;
  config: MapConfig;
  editor: EditorSession;
  /** Shown after the name: whether a live briefing is connected. */
  status?: ReactNode;
  /** Buttons beside the name, such as saving. */
  titleActions?: ReactNode;
  /** The header's buttons: save, share live, discard and the like. */
  actions: ReactNode;
  home?: { href: string; label: string };
  /** What "End raid" does once the quests are marked; by default it keeps the briefing and goes home. */
  endRaid?: EndRaid;
  /** Deleting the briefing, offered in its Edit dialog: what happens, and doing it (it may throw). */
  onDelete?: { description: string; run: () => Promise<void> | void };
  /** Counts the open in usage stats: a saved briefing, not a new one's draft (counted as briefing.start). */
  trackOpen?: boolean;
}

/**
 * The raid in one place: the map (draw on it; the quests' objectives are marked) and a tab for
 * each quest and for the keys and items to bring. On a wide screen the map can stay beside the
 * open tab; otherwise one tab shows at a time. Which tab is open is each viewer's own; the quests
 * and the drawings are the plan's, so a live plan shares them.
 *
 * Quests the player has marked complete stay in the briefing but go to the end of the tabs, so
 * the next one comes up; each keeps its colour. Ticking objectives and spots off on the map is
 * each player's own too: objectives are their quest progress, spots this browser's for the raid.
 */
export function BriefingWorkspace({
  plan,
  config,
  editor,
  status,
  titleActions,
  actions,
  home = { href: "/briefing", label: "Raid Briefing" },
  endRaid,
  onDelete,
  trackOpen = true,
}: BriefingWorkspaceProps) {
  const router = useRouter();
  const { gameMode } = useGameMode();
  const layout = useRaidLayout();
  const panelWidth = useRaidPanelWidth();
  const row = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const questIds = raidQuestIds(plan);
  const { quests, details, loading, error, retry } = useBriefingQuests(questIds);
  const hydrated = useHydrated();
  const progress = useQuestProgress(gameMode);
  const spots = useRaidSpots(plan.id);
  const [active, setActive] = useState<Tab>("map");
  const [panelTab, setPanelTab] = useState<Exclude<Tab, "map"> | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const [pulse, setPulse] = useState<{ objectiveId: string; key: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [sketching, setSketching] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [notice, setNotice] = useState("");
  const readOnly = editor.readOnly;
  const split = layout === "split";

  const questKey = questIds.join("\n");
  // Each quest keeps the colour of its place in the plan, wherever its tab goes.
  const colorOf = useMemo(() => {
    const ids = questKey.split("\n");
    return (id: string) => questColor(Math.max(0, ids.indexOf(id)));
  }, [questKey]);
  const completed = useMemo(() => new Set(hydrated ? progress.completed : []), [hydrated, progress.completed]);
  // Not done first, then the completed ones, each in the plan's order.
  const orderedIds = [...questIds.filter((id) => !completed.has(id)), ...questIds.filter((id) => completed.has(id))];
  const ticks = useMemo((): QuestTicks => {
    const objectives = new Set(hydrated ? progress.objectives : []);
    for (const detail of details) {
      if (completed.has(detail.quest.id)) for (const objective of detail.objectives) objectives.add(objective.id);
    }
    const saving = (work: () => void) => {
      try {
        work();
      } catch (reason) {
        setNotice(reason instanceof Error ? reason.message : "Could not save your progress.");
      }
    };
    return {
      objectives,
      spots,
      ready: hydrated,
      completedQuests: completed,
      setObjective: (objectiveId, done) => saving(() => setObjectiveDone(gameMode, objectiveId, done)),
      setSpot: (key, done) => saving(() => setSpotDone(plan.id, key, done)),
    };
  }, [hydrated, progress.objectives, details, completed, spots, gameMode, plan.id]);

  const firstPanel: Exclude<Tab, "map"> = orderedIds.length > 0 ? `quest:${orderedIds[0]}` : "items";
  const openPanel: Exclude<Tab, "map"> =
    active !== "map" ? active : panelTab && (panelTab === "items" || questIds.includes(panelTab.slice(6))) ? panelTab : firstPanel;

  function open(tab: Tab) {
    setActive(tab);
    if (tab !== "map") {
      setPanelTab(tab);
      setFocus(tab.startsWith("quest:") ? tab.slice(6) : null);
    }
  }

  function apply(next: RaidPlan) {
    const refused = editor.apply(next, { undoable: false });
    if (refused) setNotice(refused);
    else setNotice("");
  }

  function setQuests(ids: string[]) {
    apply(withRaidQuests(plan, ids));
  }

  function toggleQuest(id: string) {
    setQuests(questIds.includes(id) ? questIds.filter((entry) => entry !== id) : [...questIds, id]);
  }

  function removeQuest(id: string) {
    setQuests(questIds.filter((entry) => entry !== id));
    if (active === `quest:${id}`) setActive("map");
    if (focus === id) setFocus(null);
  }

  /** The quest was just ticked complete in its tab: its tab goes to the end, and the next quest not done opens. */
  function questCompleted(id: string) {
    const done = new Set(readStore(QUEST_PROGRESS_STORE)[gameMode].completed);
    const at = questIds.indexOf(id);
    const next = [...questIds.slice(at + 1), ...questIds.slice(0, Math.max(0, at))].find((entry) => !done.has(entry));
    const detail = detailFor(id);
    const name = detail ? questName(detail.quest) : "The quest";
    if (!next) {
      setNotice(`${name} is marked complete.`);
      return;
    }
    setNotice(`${name} is marked complete: its tab moved to the end.`);
    open(`quest:${next}`);
  }

  // An objective's map button: the map moves to its places on this map and flashes them.
  const locator: ObjectiveLocator = {
    places: (objective) => objective.locations.filter((location) => mapPageKey(location.map) === config.key).length,
    locate: (objective) => {
      setPulse((current) => ({ objectiveId: objective.id, key: (current?.key ?? 0) + 1 }));
      setActive("map");
    },
  };

  function showOnMap(id: string) {
    setFocus(id);
    setFocusKey((value) => value + 1);
    setActive("map");
  }

  const detailFor = (id: string) => details.find((detail) => detail.quest.id === id);
  const endQuests = orderedIds.flatMap((id) => {
    const detail = detailFor(id);
    return detail ? [{ id, name: questName(detail.quest), color: colorOf(id) }] : [];
  });
  const closeRaid = endRaid ?? { note: "The briefing stays saved to come back to.", onClose: () => router.push(home.href) };
  const tabClass = (selected: boolean) =>
    cn(
      // A little shorter and tighter on a phone: more of the map, and more of each quest's name.
      "flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-semibold transition-colors max-sm:h-9 max-sm:gap-1.5 max-sm:px-2.5",
      selected ? "border-accent text-ink-title" : "border-transparent text-ink-mid hover:text-ink-strong",
      focusRing
    );
  // A tab that's an icon on a phone still gets a finger-sized target.
  const iconTab = "max-sm:min-w-10 max-sm:justify-center";
  // On the panel (split view on a wide screen) its open tab looks selected while the map is "active".
  const onPanel = (tab: Tab) => active === tab || (split && active === "map" && tab === openPanel);
  const onTop = (tab: Tab) => active === tab;

  const panel = (() => {
    if (openPanel === "items") return <ItemsPanel details={details} mapKey={config.key} />;
    const id = openPanel.slice(6);
    const entry = quests.find((candidate) => candidate.detail.quest.id === id);
    if (!entry) {
      return (
        <div className="flex flex-col items-start gap-3 p-4 text-sm text-ink-muted">
          {error ? (
            <>
              <p className="text-red-200">This quest couldn&apos;t be loaded.</p>
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            </>
          ) : loading.includes(id) ? (
            <p className="flex items-center gap-2">
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Loading the quest…
            </p>
          ) : (
            <>
              <p>This quest isn&apos;t in the {MODE_LABEL[gameMode]} quest list.</p>
              {!readOnly && (
                <Button size="sm" variant="outline" onClick={() => removeQuest(id)}>
                  Remove it
                </Button>
              )}
            </>
          )}
        </div>
      );
    }
    return (
      <ObjectiveLocatorProvider value={locator}>
        <QuestPanel
          quest={entry}
          color={colorOf(id)}
          mapKey={config.key}
          onShowOnMap={() => showOnMap(id)}
          onRemove={readOnly ? undefined : () => removeQuest(id)}
          onCompleted={() => questCompleted(id)}
        />
      </ObjectiveLocatorProvider>
    );
  })();

  const tabQuests = orderedIds.map((id) => ({ id, name: detailFor(id)?.quest.name ?? "Loading…", color: colorOf(id), done: completed.has(id) }));
  // The tabs for the panel: in split view on a wide screen they sit on top of the panel they switch.
  // As many quests as fit get a tab, the rest a menu; Items and adding a quest stay in view.
  const panelTabs = (isSelected: (tab: Tab) => boolean) => (
    <QuestTabs
      quests={tabQuests}
      selected={questIds.find((id) => isSelected(`quest:${id}`)) ?? null}
      onSelect={(id) => open(`quest:${id}`)}
      tabClass={tabClass}
      trailing={
        <>
          <button
            type="button"
            role="tab"
            aria-selected={isSelected("items")}
            onClick={() => open("items")}
            title="Keys and items to bring"
            className={cn(tabClass(isSelected("items")), iconTab)}
          >
            <Package className="h-4 w-4" aria-hidden />
            <span className="sr-only">Items</span>
          </button>
          {!readOnly && (
            <button type="button" onClick={() => setAdding(true)} title="Add a quest" className={cn(tabClass(false), iconTab, "text-accent")}>
              <Plus className="h-4 w-4" aria-hidden />
              <span className="sr-only">Add a quest</span>
            </button>
          )}
        </>
      }
    />
  );
  const sketchButton = !readOnly && (
    <button type="button" onClick={() => setSketching(true)} className={cn(iconButton, "size-8 sm:size-8")} title="Add a sketch to the map">
      <PencilRuler className="h-4 w-4" aria-hidden />
      <span className="sr-only">Add a sketch to the map</span>
    </button>
  );
  // Wide screens only (narrow ones always show one tab at a time); it sits before the tabs it rearranges.
  const layoutToggle = (
    <button
      type="button"
      onClick={() => writeRaidLayout(split ? "tabs" : "split")}
      className={cn(iconButton, "mb-1 hidden size-8 shrink-0 self-end sm:size-8 lg:flex")}
      title={split ? "Show one tab at a time" : "Keep the map beside the tabs"}
    >
      {split ? <Rows2 className="h-4 w-4" aria-hidden /> : <Columns2 className="h-4 w-4" aria-hidden />}
      <span className="sr-only">{split ? "Show one tab at a time" : "Keep the map beside the tabs"}</span>
    </button>
  );

  return (
    <QuestTrackingProvider gameMode={gameMode}>
      <div className="flex h-[calc(100dvh-var(--shell-top))] min-h-[28rem] flex-col bg-well">
        <header className="flex shrink-0 flex-col border-b border-line bg-base">
          <div className="flex min-h-10 items-center gap-1 px-1 sm:min-h-12 sm:gap-2 sm:px-2">
            <Link href={home.href} className={iconButton} title={home.label}>
              <ArrowLeft className="h-4 w-4" aria-hidden />
              <span className="sr-only">{home.label}</span>
            </Link>
            {/* One line: the name (it shortens first), renaming, then saving and any status. */}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h1 className="flex min-w-0 items-center gap-1 text-xs font-bold uppercase tracking-widest text-accent-hi sm:text-sm">
                <span className="truncate">{plan.name || `${config.name} raid`}</span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError("");
                      setRenaming(plan.name);
                    }}
                    className={cn(iconButton, "size-7 sm:size-7")}
                    title="Edit briefing"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">Edit this briefing</span>
                  </button>
                )}
              </h1>
              {titleActions && <div className="flex shrink-0 items-center gap-1">{titleActions}</div>}
              {status && <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-3xs uppercase tracking-widest text-ink-muted">{status}</div>}
            </div>
            {split && sketchButton && <div className="hidden shrink-0 items-center lg:flex">{sketchButton}</div>}
            <div className="flex shrink-0 items-center gap-1">
              {actions}
              <EndRaidButton
                quests={endQuests}
                endRaid={{
                  ...closeRaid,
                  // Spots ticked off were this raid's: the next raid starts with every spot.
                  onClose: () => {
                    clearRaidSpots(plan.id);
                    closeRaid.onClose();
                  },
                }}
              />
            </div>
          </div>
          <div className={cn("flex items-end gap-1 px-1 sm:px-2", split && "lg:hidden")} role="tablist" aria-label="Briefing">
            {!split && layoutToggle}
            <button type="button" role="tab" aria-selected={active === "map"} onClick={() => open("map")} className={cn(tabClass(active === "map"), iconTab, split && "lg:hidden")}>
              <MapIcon className="h-4 w-4" aria-hidden />
              {/* The icon alone on a phone, leaving the room to the quests' names. */}
              <span className="max-sm:sr-only">Map</span>
            </button>
            {panelTabs(onTop)}
            {sketchButton && <div className="hidden shrink-0 items-center pb-1 lg:flex">{sketchButton}</div>}
          </div>
        </header>

        {notice && (
          <p role="status" className="border-b border-line bg-base px-3 py-2 text-xs text-ink-strong">
            {notice}
          </p>
        )}

        {/* Its own stacking context, so the map and this panel stay under dialogs and menus. */}
        <div ref={row} className="relative isolate flex min-h-0 flex-1">
          {/* Its own stacking context too, so the map's panes stay under the resize handle. */}
          <div className="relative isolate min-w-0 flex-1">
            <PlanEditor
              storedPlan={plan}
              config={config}
              session={editor}
              noun="briefing"
              trackOpen={trackOpen}
              embedded
              className="h-full min-h-0"
              overlay={(map) => (
                <QuestMarkers map={map} details={details} colorOf={colorOf} mapKey={config.key} focus={focus} focusKey={focusKey} ticks={ticks} pulse={pulse} />
              )}
            />
          </div>
          {split && <PanelResizer panel={aside} row={row} />}
          <aside
            ref={aside}
            aria-label="Quest details"
            // The width the viewer dragged it to, if any; the map always keeps at least 20rem.
            style={panelWidth === null ? undefined : ({ [PANEL_WIDTH_VAR]: `${panelWidth}px` } as CSSProperties)}
            className={cn(
              "z-10 overflow-y-auto bg-base",
              split
                ? cn(
                    "max-lg:absolute max-lg:inset-0 lg:w-[var(--panel-w,27rem)] lg:max-w-[calc(100%-20rem)] lg:min-w-[18rem] lg:shrink-0 lg:border-l lg:border-line xl:w-[var(--panel-w,30rem)]",
                    active === "map" && "max-lg:hidden"
                  )
                : cn("absolute inset-0", active === "map" && "hidden")
            )}
          >
            {split && (
              <div role="tablist" aria-label="Briefing" className="sticky top-0 z-10 hidden items-end gap-1 border-b border-line bg-base px-2 lg:flex">
                {layoutToggle}
                {panelTabs(onPanel)}
              </div>
            )}
            {panel}
          </aside>
        </div>
      </div>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col">
          <DialogHeader>
            <DialogTitle>Quests on {config.name}</DialogTitle>
            <DialogDescription>Pick what you&apos;re doing this raid. Each one gets a tab, and its objectives show on the map.</DialogDescription>
          </DialogHeader>
          <QuestPicker mapKey={config.key} selected={questIds} onToggle={(quest) => toggleQuest(quest.id)} scroll className="flex-1" />
          <DialogFooter>
            <Button onClick={() => setAdding(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={sketching} onOpenChange={setSketching}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a sketch</DialogTitle>
            <DialogDescription>Copies a sketch&apos;s route, drawings and notes onto this raid&apos;s map. The sketch itself doesn&apos;t change.</DialogDescription>
          </DialogHeader>
          <SketchPicker
            mapKey={config.key}
            onPick={(marks, name) => {
              const refused = editor.apply(withSketchMarks(plan, marks), {});
              setNotice(refused ?? `Added “${name}” to the map.`);
              setSketching(false);
              setActive("map");
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={renaming !== null} onOpenChange={(next) => !next && setRenaming(null)}>
        <DialogContent className="max-w-sm">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const name = renaming?.trim();
              if (!name) return;
              const refused = editor.apply({ ...plan, name: name.slice(0, MAX_PLAN_NAME_LENGTH) }, {});
              if (refused) setNotice(refused);
              setRenaming(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>Edit briefing</DialogTitle>
            </DialogHeader>
            <label className="grid gap-1.5">
              <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Name</span>
              <Input value={renaming ?? ""} maxLength={MAX_PLAN_NAME_LENGTH} onChange={(event) => setRenaming(event.target.value)} className="max-sm:text-base" />
            </label>
            {deleteError && (
              <p role="alert" className="text-sm text-red-300">
                {deleteError}
              </p>
            )}
            <DialogFooter className="gap-2">
              {onDelete && (
                <ConfirmDialog
                  trigger={
                    <Button type="button" variant="ghost" className="text-red-300 hover:text-red-200 sm:mr-auto">
                      <Trash2 /> Delete
                    </Button>
                  }
                  title={`Delete ${plan.name || "this briefing"}?`}
                  description={onDelete.description}
                  confirmLabel="Delete"
                  onConfirm={() => {
                    setDeleteError("");
                    Promise.resolve()
                      .then(onDelete.run)
                      .catch((reason: unknown) => setDeleteError(reason instanceof Error ? reason.message : "Couldn't delete it."));
                  }}
                />
              )}
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renaming?.trim()}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </QuestTrackingProvider>
  );
}
