"use client";

import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import type { Map as LeafletMap } from "leaflet";
import { trackUsage } from "@/app/lib/usage/track";
import { DOCUMENT_EVENTS } from "@/app/lib/usage/catalog";
import { documentKind } from "@/app/lib/maps/plan-kind";
import Link from "@/app/lib/navigation/link";
import { ArrowLeft, Pencil } from "lucide-react";
import type { GamePoint, MapConfig, PlanTool, RaidPlan } from "@/app/lib/maps/types";
import { PLAN_COLORS } from "@/app/lib/maps/types";
import { getLayerGroups } from "@/app/lib/maps/layer-options";
import { getPlan, savePlan } from "@/app/lib/maps/store";
import { updateToolbarPrefs, useToolbarPrefs, type ToolbarPrefs } from "@/app/lib/maps/toolbar-store";
import { EMPTY_HISTORY, recordChange, redoStep, undoStep, type PlanHistory } from "@/app/lib/maps/history";
import { loadMapSvg } from "@/app/lib/maps/map-svg";
import { MAX_LAYERS, MAX_PLAN_NAME_LENGTH } from "@/app/lib/maps/limits";
import { formatDistance, routeLength } from "@/app/lib/maps/route-distance";
import { useMapDetails } from "@/app/lib/cache/raidPlanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { defaultFloor, FloorSwitcher } from "./floor-switcher";
import { LayerPanel } from "./layer-panel";
import { LazyPlanEditorCanvas } from "./lazy-canvas";
import { MAP_STAGE_CLASS, MapAttribution } from "./map-chrome";
import { NoteEditor } from "./note-editor";
import { SharePlan } from "./share-plan";
import { TOOLS, Toolbar } from "./toolbar";
import { useToolbarRow } from "./toolbar-fit";
import type { LiveCursors } from "./cursor-layer";
import { focusRing, iconButton, overlayPanel } from "./ui";

const LazyCursorLayer = lazy(() => import("./cursor-layer").then((module) => ({ default: module.CursorLayer })));

type PlanUpdater = (plan: RaidPlan) => RaidPlan;

/**
 * How the editor saves an account plan: each change becomes a batch of ops (src/app/lib/account-sync/
 * plan-session.ts) and undo sends this user's inverse ops, so nobody else's edits are overwritten.
 * Without a session the plan is a browser plan, saved whole with snapshot undo as before.
 */
export interface EditorSession {
  plan: RaidPlan;
  readOnly: boolean;
  /** Saves the editor's next plan; returns a message when it was refused (a cap, no permission). */
  apply: (next: RaidPlan, options: { undoable?: boolean }) => string | null;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Replaces the share button (members, links, invites). */
  share?: ReactNode;
  /** Shown under the header: sync state, the "Couldn't apply" list, presence. */
  banner?: ReactNode;
  /** Items others are editing ("note:<id>", "wp:<id>"), outlined on the map in their colour (§11.6). */
  highlights?: ReadonlyMap<string, string>;
  onSelect?: (target: string | null) => void;
  /** A drag in progress, previewed to others. */
  onDrag?: (target: string, position: GamePoint) => void;
  /** A live plan's pointers: the others' drawn on the map, this user's sent to them. */
  cursors?: LiveCursors;
}

interface PlanEditorProps {
  storedPlan: RaidPlan;
  config: MapConfig;
  session?: EditorSession;
  /** Where the back arrow goes. */
  home?: { href: string; label: string };
  /** What the document is called in labels: "sketch" or "briefing". */
  noun?: string;
  /** The heading over the map; the document's name when left out. */
  title?: ReactNode;
  /** The line under the heading; the map and route length when left out. */
  subtitle?: ReactNode;
  /** Extra buttons in the header, before share. */
  actions?: ReactNode;
  /** Classes for the stage, which fills the viewport under the site header by default. */
  className?: string;
  /** Inside another page's chrome: no header panel (the page has its own) and no page-wide shortcuts. */
  embedded?: boolean;
  /** More to draw on the map, such as a briefing's quest objectives. */
  overlay?: (map: LeafletMap) => ReactNode;
  /** Counts the open in usage stats (a saved sketch or briefing, not a map page's or a new briefing's draft). */
  trackOpen?: boolean;
}

export function PlanEditor({
  storedPlan,
  config,
  session,
  home = { href: "/maps", label: "Back to maps" },
  noun = "sketch",
  title,
  subtitle,
  actions,
  className,
  embedded = false,
  overlay,
  trackOpen = true,
}: PlanEditorProps) {
  const [draft, setDraft] = useState<RaidPlan | null>(null);
  const [history, setHistory] = useState<PlanHistory>(EMPTY_HISTORY);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [tool, setTool] = useState<PlanTool>("select");
  const [color, setColor] = useState<string>(PLAN_COLORS[0]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [activeFloor, setActiveFloor] = useState(() => defaultFloor(config));
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const { details, loading, error: detailsError, retry } = useMapDetails(config.key);
  const toolbarPrefs = useToolbarPrefs();
  const stage = useRef<HTMLDivElement>(null);
  const titleBox = useRef<HTMLDivElement>(null);
  const layersBox = useRef<HTMLDivElement>(null);
  const toolbarBox = useRef<HTMLDivElement>(null);

  const plan = session?.plan ?? draft ?? storedPlan;
  const readOnly = session?.readOnly ?? false;
  // The tools go across the top centre when they fit there, or down the left side.
  const toolsRow = useToolbarRow({ stage, toolbar: toolbarBox, left: titleBox, right: layersBox, enabled: !readOnly });

  // A briefing's open counts under Raid Briefing, a sketch's under Maps.
  const openedKind = documentKind(storedPlan);
  useEffect(() => {
    if (trackOpen) trackUsage(DOCUMENT_EVENTS[openedKind].open, { subject: config.key });
  }, [storedPlan.id, config.key, openedKind, trackOpen]);

  const layerGroups = useMemo(() => (details ? getLayerGroups(details, config) : null), [details, config]);
  const enabledSet = useMemo(() => new Set(plan.enabledLayers), [plan.enabledLayers]);
  const selectedNote = plan.notes.find((note) => note.id === selectedNoteId) ?? null;

  function persist(next: RaidPlan) {
    try {
      savePlan(next);
      setDraft(null);
      setSaveError("");
    } catch (reason) {
      setDraft(next);
      setSaveError(reason instanceof Error ? reason.message : `Could not save this ${noun}.`);
    }
  }

  function latestPlan() {
    return draft ?? getPlan(storedPlan.id) ?? storedPlan;
  }

  function updatePlan(updater: PlanUpdater, options: { undoable?: boolean } = {}) {
    if (session) {
      const next = updater(session.plan);
      if (next === session.plan) return;
      const refused = session.apply(next, options);
      if (refused) setNotice(refused);
      return;
    }
    const base = latestPlan();
    const next = updater(base);
    if (next === base) return;
    if (options.undoable !== false) setHistory((current) => recordChange(current, base));
    persist(next);
  }

  function step(move: typeof undoStep) {
    const result = move(history, latestPlan());
    if (!result) return;
    setHistory(result.history);
    persist(result.plan);
  }

  // Called after the note editor has gone, so it updates through the latest render's plan.
  const latestUpdate = useRef(updatePlan);
  useEffect(() => {
    latestUpdate.current = updatePlan;
  });
  function discardEmptyText(id: string) {
    latestUpdate.current(
      (current) => {
        const note = current.notes.find((candidate) => candidate.id === id);
        if (!note || note.style !== "text" || note.title.trim()) return current;
        return { ...current, notes: current.notes.filter((candidate) => candidate !== note) };
      },
      { undoable: false }
    );
  }

  const undo = () => (session ? session.undo() : step(undoStep));
  const redo = () => (session ? session.redo() : step(redoStep));

  function changeLayers(ids: string[], checked: boolean) {
    const next = new Set(plan.enabledLayers);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    if (next.size > MAX_LAYERS) {
      setNotice(`A ${noun} can enable at most ${MAX_LAYERS} layers.`);
      return;
    }
    updatePlan((current) => ({ ...current, enabledLayers: Array.from(next) }), { undoable: false });
  }

  function changeToolbarPrefs(changes: Partial<ToolbarPrefs>) {
    try {
      updateToolbarPrefs(changes);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "Could not save toolbar settings.");
    }
  }

  function rename() {
    const name = renameValue.trim();
    if (!name) return;
    updatePlan((current) => ({ ...current, name: name.slice(0, MAX_PLAN_NAME_LENGTH) }));
    setRenameOpen(false);
  }

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "z" || (key === "y" && !event.shiftKey))) {
      event.preventDefault();
      if (key === "z" && !event.shiftKey) undo();
      else redo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      setTool("select");
      setSelectedNoteId(null);
      return;
    }
    const match = TOOLS.find((entry) => entry.shortcut.toLowerCase() === event.key.toLowerCase());
    if (match) setTool(match.tool);
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isEditableTarget(event.target)) return;
      // Embedded, the shortcuts work only while the map is showing (a hidden tab has no layout).
      if (embedded && !stage.current?.offsetParent) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      onShortcut(event);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [embedded]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (config.svgPath) void loadMapSvg(config.svgPath).catch(() => undefined);
  }, [config.svgPath]);

  const status = saveError || notice;
  const heading = title ?? (plan.name || "Untitled sketch");
  const canRename = !readOnly && !title;
  function openRename() {
    setRenameValue(plan.name);
    setRenameOpen(true);
  }

  return (
    // The zoom buttons are in the top left: below the title box when there is one (rp-zoom-low).
    <div ref={stage} className={cn(MAP_STAGE_CLASS, !embedded && "rp-zoom-low", className)}>
      <LazyPlanEditorCanvas
        config={config}
        activeFloor={activeFloor}
        details={details}
        enabledLayers={plan.enabledLayers}
        zoomPosition="topleft"
        plan={plan}
        tool={readOnly ? "select" : tool}
        color={color}
        interactive={!readOnly}
        onPlanChange={updatePlan}
        onSelectNote={(id) => {
          setSelectedNoteId(id);
          session?.onSelect?.(id ? `note:${id}` : null);
        }}
        onDrag={session?.onDrag}
        highlights={session?.highlights}
        onLimitError={setNotice}
        overlay={
          session?.cursors
            ? (map) => (
                <>
                  {overlay?.(map)}
                <Suspense fallback={null}>
                  <LazyCursorLayer map={map} cursors={session.cursors!} />
                </Suspense>
                </>
              )
            : overlay
        }
      />

      {/* On a phone it spans the whole map, so the Layers sheet can use the height below it. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-1001 flex items-start gap-2 p-2 max-sm:bottom-0 sm:p-3">
        {!embedded && (
        <div ref={titleBox} className={cn(overlayPanel, "pointer-events-auto flex min-w-0 items-center max-sm:flex-1")}>
          <Link href={home.href} className={iconButton} title={home.label}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            <span className="sr-only">{home.label}</span>
          </Link>
          <div className="min-w-0 flex-1 px-1 sm:max-w-xs">
            {/* A phone gives the name two lines rather than a few letters; tapping it renames (no pencil there). */}
            <h1 className="text-xs font-bold uppercase tracking-widest text-accent-hi max-sm:leading-tight max-sm:tracking-wider sm:text-sm">
              {canRename ? (
                <>
                  <button
                    type="button"
                    title={`Rename ${noun}`}
                    onClick={openRename}
                    className={cn("block w-full text-left uppercase sm:hidden", focusRing)}
                  >
                    <span className="line-clamp-2 break-words">{heading}</span>
                    <span className="sr-only">: rename {noun}</span>
                  </button>
                  <span className="block truncate max-sm:hidden">{heading}</span>
                </>
              ) : (
                <span className="block max-sm:line-clamp-2 max-sm:break-words sm:truncate">{heading}</span>
              )}
            </h1>
            <p className="truncate text-3xs uppercase tracking-widest text-ink-muted">
              {subtitle ?? <>{config.name}
              {plan.route.length > 1 ? ` · ${formatDistance(routeLength(plan.route))} route` : ""}
              {details?.raidDuration ? ` · ${details.raidDuration} min` : ""}
              {details?.players ? ` · ${details.players} players` : ""}</>}
            </p>
          </div>
          {canRename && (
            <button type="button" title={`Rename ${noun}`} onClick={openRename} className={cn(iconButton, "max-sm:hidden")}>
              <Pencil className="h-4 w-4" aria-hidden />
              <span className="sr-only">Rename {noun}</span>
            </button>
          )}
          {actions}
          {session ? session.share : <SharePlan plan={plan} noun={noun} />}
        </div>
        )}

        <div ref={layersBox} className="pointer-events-auto ml-auto">
          <LayerPanel
            groups={layerGroups}
            enabled={enabledSet}
            onChange={changeLayers}
            loading={loading}
            error={detailsError}
            onRetry={retry}
          />
        </div>
      </div>

      {session?.banner && (
        <div className={cn("pointer-events-none absolute inset-x-0 top-16 z-1001 flex justify-center px-2", toolsRow && "sm:top-40")}>
          <div className="pointer-events-auto flex max-w-lg flex-col items-center">{session.banner}</div>
        </div>
      )}

      {status && (
        <div
          role={saveError ? "alert" : "status"}
          className={cn(
            overlayPanel,
            "absolute left-1/2 z-1001 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-3 py-1 pl-3 pr-1 text-xs max-sm:top-15 sm:top-3",
            // Below the tools (and their colours) when they're across the top.
            toolsRow && "sm:top-28",
            saveError ? "border-red-900/60 text-red-200" : "text-ink-strong"
          )}
        >
          <span className="min-w-0 py-2">{saveError ? `Not saved: ${saveError}` : notice}</span>
          {saveError && draft && (
            <button
              type="button"
              onClick={() => persist(draft)}
              className="h-9 shrink-0 px-3 text-3xs font-bold uppercase tracking-widest text-ink-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              Retry
            </button>
          )}
        </div>
      )}

      <div
        className={cn(
          // A phone keeps the column between the top bar and the bottom edge; it scrolls when it's taller.
          "pointer-events-none absolute z-1000 max-sm:top-14 max-sm:bottom-[max(0.5rem,env(safe-area-inset-bottom))] max-sm:flex max-sm:flex-col max-sm:justify-end",
          // Across the top centre, or down the left below the zoom buttons (and the title box, if any).
          toolsRow ? "sm:left-1/2 sm:top-3 sm:w-max sm:-translate-x-1/2" : cn("sm:left-3", embedded ? "sm:top-24" : "sm:top-36"),
          toolbarPrefs.side === "right" ? "max-sm:right-2" : "max-sm:left-2"
        )}
      >
        <div
          ref={toolbarBox}
          data-row={toolsRow}
          className={cn("pointer-events-auto", readOnly ? "hidden" : "max-sm:flex max-sm:min-h-0 max-sm:flex-col")}
        >
          <Toolbar
            tool={tool}
            onToolChange={setTool}
            color={color}
            onColorChange={setColor}
            canUndo={session ? session.canUndo : history.past.length > 0}
            canRedo={session ? session.canRedo : history.future.length > 0}
            onUndo={undo}
            onRedo={redo}
            prefs={toolbarPrefs}
            onPrefsChange={changeToolbarPrefs}
            row={toolsRow}
          />
        </div>
      </div>

      {selectedNote && readOnly && selectedNote.style !== "text" && (
        <div className="pointer-events-none absolute z-1001 max-sm:inset-x-2 max-sm:top-16 sm:bottom-12 sm:left-16">
          <div className={cn(overlayPanel, "pointer-events-auto max-w-sm p-3 text-sm")}>
            <p className="font-bold text-ink-title">{selectedNote.title || "Note"}</p>
            <p className="mt-1 whitespace-pre-wrap text-ink">{selectedNote.body}</p>
            <button type="button" className="mt-2 text-3xs uppercase tracking-widest text-ink-muted hover:text-ink-strong" onClick={() => setSelectedNoteId(null)}>
              Close
            </button>
          </div>
        </div>
      )}

      {selectedNote && !readOnly && (
        <div className="pointer-events-none absolute z-1001 max-sm:inset-x-2 max-sm:top-16 sm:bottom-12 sm:left-16">
          <div className="pointer-events-auto">
            <NoteEditor
              key={selectedNote.id}
              note={selectedNote}
              onChange={(changes) =>
                updatePlan((current) => {
                  const target = current.notes.find((note) => note.id === selectedNote.id);
                  if (!target) return current;
                  return {
                    ...current,
                    notes: current.notes.map((note) => (note === target ? { ...note, ...changes } : note)),
                  };
                })
              }
              onDelete={() => {
                setSelectedNoteId(null);
                updatePlan((current) => ({
                  ...current,
                  notes: current.notes.filter((note) => note.id !== selectedNote.id),
                }));
              }}
              onDiscard={() => discardEmptyText(selectedNote.id)}
              onClose={() => setSelectedNoteId(null)}
            />
          </div>
        </div>
      )}

      <div
        className={cn(
          // Under the toolbar on a phone, so the toolbar's options open over it.
          "pointer-events-auto absolute z-1000 max-sm:bottom-[max(0.5rem,env(safe-area-inset-bottom))] max-sm:z-999 sm:right-3 sm:bottom-3",
          toolbarPrefs.side === "right" ? "max-sm:left-2" : "max-sm:right-2"
        )}
      >
        <FloorSwitcher config={config} activeFloor={activeFloor} onChange={setActiveFloor} collapsed />
      </div>

      <MapAttribution
        config={config}
        className={cn(
          "left-2 top-15 sm:bottom-3 sm:left-3 sm:top-auto",
          // On a phone, beside the toolbar's column rather than under it.
          !readOnly &&
            (toolbarPrefs.side === "right"
              ? "max-sm:max-w-[calc(100%-4.5rem)]"
              : "max-sm:left-auto max-sm:right-2 max-sm:max-w-[calc(100%-4.5rem)]")
        )}
      />

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="max-w-sm">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              rename();
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename {noun}</DialogTitle>
            </DialogHeader>
            <Input
              value={renameValue}
              maxLength={MAX_PLAN_NAME_LENGTH}
              aria-label={`${noun[0].toUpperCase()}${noun.slice(1)} name`}
              onChange={(event) => setRenameValue(event.target.value)}
              className="max-sm:text-base"
            />
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setRenameOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renameValue.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}
