"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, Columns2, Layers, LoaderCircle, Map as MapIcon, Package, Pencil, Plus, Rows2 } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { MapConfig, RaidPlan } from "@/app/lib/maps/types";
import { MAX_PLAN_NAME_LENGTH } from "@/app/lib/maps/limits";
import { raidQuestIds, withRaidQuests } from "@/app/lib/maps/plan-kind";
import { withSketchMarks } from "@/app/lib/briefing/sketch-source";
import { useBriefingQuests } from "@/app/lib/briefing/use-briefing-quests";
import { useRaidLayout, writeRaidLayout } from "@/app/lib/briefing/layout-store";
import { useGameMode } from "@/components/game-mode/context";
import { QuestTrackingProvider } from "@/app/components/quests/quest-tracker";
import { PlanEditor, type EditorSession } from "@/app/components/maps/plan-editor";
import { focusRing, iconButton } from "@/app/components/maps/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ItemsPanel } from "./items-panel";
import { QuestMarkers, questColor } from "./quest-markers";
import { QuestPanel } from "./quest-panel";
import { QuestPicker } from "./quest-picker";
import { SketchPicker } from "./sketch-picker";

type Tab = "map" | "items" | `quest:${string}`;

export interface BriefingWorkspaceProps {
  plan: RaidPlan;
  config: MapConfig;
  editor: EditorSession;
  /** Shown beside the name: whether it's saved, and where. */
  status: ReactNode;
  /** The header's buttons: save, share live, discard and the like. */
  actions: ReactNode;
  home?: { href: string; label: string };
}

/**
 * The raid in one place: the map (draw on it; the quests' objectives are marked) and a tab for
 * each quest and for the keys and items to bring. On a wide screen the map can stay beside the
 * open tab; otherwise one tab shows at a time. Which tab is open is each viewer's own; the quests
 * and the drawings are the plan's, so a live plan shares them.
 */
export function BriefingWorkspace({ plan, config, editor, status, actions, home = { href: "/briefing", label: "Raid Briefing" } }: BriefingWorkspaceProps) {
  const { gameMode } = useGameMode();
  const layout = useRaidLayout();
  const questIds = raidQuestIds(plan);
  const { quests, details, loading, error, retry } = useBriefingQuests(questIds);
  const [active, setActive] = useState<Tab>("map");
  const [panelTab, setPanelTab] = useState<Exclude<Tab, "map"> | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [sketching, setSketching] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const readOnly = editor.readOnly;
  const split = layout === "split";

  const firstPanel: Exclude<Tab, "map"> = questIds.length > 0 ? `quest:${questIds[0]}` : "items";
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

  function showOnMap(id: string) {
    setFocus(id);
    setFocusKey((value) => value + 1);
    setActive("map");
  }

  const detailFor = (id: string) => details.find((detail) => detail.quest.id === id);
  const tabClass = (selected: boolean) =>
    cn(
      "flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-semibold transition-colors",
      selected ? "border-accent text-ink-title" : "border-transparent text-ink-mid hover:text-ink-strong",
      focusRing
    );
  // On the panel (split view on a wide screen) its open tab looks selected while the map is "active".
  const onPanel = (tab: Tab) => active === tab || (split && active === "map" && tab === openPanel);
  const onTop = (tab: Tab) => active === tab;

  const panel = (() => {
    if (openPanel === "items") return <ItemsPanel details={details} mapKey={config.key} />;
    const id = openPanel.slice(6);
    const index = questIds.indexOf(id);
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
              <p>This quest isn&apos;t in the {gameMode === "pve" ? "PVE" : "PVP"} quest list.</p>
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
    return <QuestPanel quest={entry} index={index} mapKey={config.key} onShowOnMap={() => showOnMap(id)} onRemove={readOnly ? undefined : () => removeQuest(id)} />;
  })();

  // The tabs for the panel: in split view on a wide screen they sit on top of the panel they switch.
  const panelTabs = (isSelected: (tab: Tab) => boolean) => (
    <>
      {questIds.map((id, index) => {
        const detail = detailFor(id);
        const tab: Tab = `quest:${id}`;
        return (
          <button key={id} type="button" role="tab" aria-selected={isSelected(tab)} onClick={() => open(tab)} className={tabClass(isSelected(tab))}>
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: questColor(index) }} aria-hidden />
            <span className="max-w-40 truncate">{detail?.quest.name ?? "Loading…"}</span>
          </button>
        );
      })}
      <button type="button" role="tab" aria-selected={isSelected("items")} onClick={() => open("items")} className={tabClass(isSelected("items"))}>
        <Package className="h-4 w-4" aria-hidden /> Items
      </button>
      {!readOnly && (
        <button type="button" onClick={() => setAdding(true)} className={cn(tabClass(false), "text-accent")}>
          <Plus className="h-4 w-4" aria-hidden /> Quest
        </button>
      )}
    </>
  );
  const viewButtons = (
    <>
      {!readOnly && (
        <button type="button" onClick={() => setSketching(true)} className={cn(iconButton, "size-8 sm:size-8")} title="Add a sketch to the map">
          <Layers className="h-4 w-4" aria-hidden />
          <span className="sr-only">Add a sketch to the map</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => writeRaidLayout(split ? "tabs" : "split")}
        className={cn(iconButton, "size-8 sm:size-8")}
        title={split ? "Show one tab at a time" : "Keep the map beside the tabs"}
      >
        {split ? <Rows2 className="h-4 w-4" aria-hidden /> : <Columns2 className="h-4 w-4" aria-hidden />}
        <span className="sr-only">{split ? "Show one tab at a time" : "Keep the map beside the tabs"}</span>
      </button>
    </>
  );

  return (
    <QuestTrackingProvider gameMode={gameMode}>
      <div className="flex h-[calc(100dvh-var(--shell-top))] min-h-[28rem] flex-col bg-well">
        <header className="flex shrink-0 flex-col border-b border-line bg-base">
          <div className="flex min-h-12 items-center gap-1 px-1 sm:gap-2 sm:px-2">
            <Link href={home.href} className={iconButton} title={home.label}>
              <ArrowLeft className="h-4 w-4" aria-hidden />
              <span className="sr-only">{home.label}</span>
            </Link>
            <div className="min-w-0 flex-1">
              <h1 className="flex min-w-0 items-center gap-1 text-xs font-bold uppercase tracking-widest text-accent-hi sm:text-sm">
                <span className="truncate">{plan.name || `${config.name} raid`}</span>
                {!readOnly && (
                  <button type="button" onClick={() => setRenaming(plan.name)} className={cn(iconButton, "size-7 sm:size-7")} title="Rename">
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">Rename this briefing</span>
                  </button>
                )}
              </h1>
              <p className="flex min-w-0 items-center gap-2 truncate text-3xs uppercase tracking-widest text-ink-muted">
                <span className="max-sm:hidden">{config.name}</span>
                <span aria-hidden className="max-sm:hidden">
                  ·
                </span>
                <span className="whitespace-nowrap">
                  {questIds.length} quest{questIds.length === 1 ? "" : "s"}
                </span>
                <span aria-hidden>·</span>
                {status}
              </p>
            </div>
            {split && <div className="hidden shrink-0 items-center gap-1 lg:flex">{viewButtons}</div>}
            <div className="flex shrink-0 items-center gap-1">{actions}</div>
          </div>
          <div className={cn("flex items-end gap-1 overflow-x-auto px-1 sm:px-2", split && "lg:hidden")} role="tablist" aria-label="Briefing">
            <button type="button" role="tab" aria-selected={active === "map"} onClick={() => open("map")} className={cn(tabClass(active === "map"), split && "lg:hidden")}>
              <MapIcon className="h-4 w-4" aria-hidden /> Map
            </button>
            {panelTabs(onTop)}
            <div className="ml-auto hidden shrink-0 items-center gap-1 pb-1 lg:flex">{viewButtons}</div>
          </div>
        </header>

        {notice && (
          <p role="status" className="border-b border-line bg-base px-3 py-2 text-xs text-ink-strong">
            {notice}
          </p>
        )}

        {/* Its own stacking context, so the map and this panel stay under dialogs and menus. */}
        <div className="relative isolate flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1">
            <PlanEditor
              storedPlan={plan}
              config={config}
              session={editor}
              noun="briefing"
              embedded
              className="h-full min-h-0"
              overlay={(map) => <QuestMarkers map={map} details={details} mapKey={config.key} focus={focus} focusKey={focusKey} />}
            />
          </div>
          <aside
            aria-label="Quest details"
            className={cn(
              "z-10 overflow-y-auto bg-base",
              split
                ? cn("max-lg:absolute max-lg:inset-0 lg:w-[27rem] lg:shrink-0 lg:border-l lg:border-line xl:w-[30rem]", active === "map" && "max-lg:hidden")
                : cn("absolute inset-0", active === "map" && "hidden")
            )}
          >
            {split && (
              <div role="tablist" aria-label="Briefing" className="sticky top-0 z-10 hidden items-end gap-1 overflow-x-auto border-b border-line bg-base px-2 lg:flex">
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
          <div className="-mx-1 min-h-0 overflow-y-auto px-1 pb-1">
            <QuestPicker mapKey={config.key} selected={questIds} onToggle={(quest) => toggleQuest(quest.id)} />
          </div>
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
              <DialogTitle>Rename briefing</DialogTitle>
            </DialogHeader>
            <Input value={renaming ?? ""} maxLength={MAX_PLAN_NAME_LENGTH} aria-label="Briefing name" onChange={(event) => setRenaming(event.target.value)} className="max-sm:text-base" />
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renaming?.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </QuestTrackingProvider>
  );
}
