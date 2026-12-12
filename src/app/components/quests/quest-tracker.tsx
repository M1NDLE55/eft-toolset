"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { Check, MapPin } from "lucide-react";
import type { GameMode } from "@/components/game-mode/mode";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { questStates, type QuestStatus } from "@/app/lib/quests/availability";
import { aroundItemName, mapLabels } from "@/app/lib/quests/display";
import { questGraph } from "@/app/lib/quests/graph";
import { setObjectiveDone, useQuestProgress } from "@/app/lib/quests/progress-store";
import { useQuestList } from "@/app/lib/quests/query";
import type { QuestMap, QuestObjective, QuestObjectiveCondition, QuestProgress, QuestRef, QuestItem } from "@/app/lib/quests/types";
import { useHydrated } from "@/app/lib/storage/use-store";
import type { QuestWikiImage } from "@/app/lib/wiki/wiki-images";
import { cn } from "@/lib/utils";
import { ItemLink } from "./items-needed-view";
import { Badge, CompleteToggle, StatePill, lockedReason, panel } from "./quest-bits";
import { Notice, useQuestActions } from "./use-quest-actions";
import { WikiImages } from "./wiki-images";

interface Tracking {
  gameMode: GameMode;
  hydrated: boolean;
  progress: QuestProgress;
  /** Every quest's status, once the list for this mode and the progress have loaded. */
  statuses: ReadonlyMap<string, QuestStatus> | null;
  actions: ReturnType<typeof useQuestActions>;
}

const TrackingContext = createContext<Tracking | null>(null);

function useTracking() {
  const tracking = useContext(TrackingContext);
  if (!tracking) throw new Error("Quest tracking needs a QuestTrackingProvider");
  return tracking;
}

/**
 * The player's progress in the quest's game mode, for the page's islands. The quest list loads
 * in the background (from the browser's cache when it has it) to work out what's available and
 * which earlier quests completing this one implies.
 */
export function QuestTrackingProvider({ gameMode, children }: { gameMode: GameMode; children: ReactNode }) {
  const hydrated = useHydrated();
  const query = useQuestList();
  const progress = useQuestProgress(gameMode);
  const list = query.list && query.gameMode === gameMode ? query.list : null;
  const graph = list ? questGraph(list.quests) : null;
  const statuses = useMemo(() => (graph && hydrated ? questStates(graph, progress) : null), [graph, hydrated, progress]);
  const actions = useQuestActions(gameMode, graph, progress);
  return (
    <TrackingContext.Provider value={{ gameMode, hydrated, progress, statuses, actions }}>
      {children}
      {actions.dialog}
    </TrackingContext.Provider>
  );
}

/** The player's status for a linked quest, once known. */
export function QuestStateTag({ id }: { id: string }) {
  const { statuses } = useTracking();
  const status = statuses?.get(id);
  return status ? <StatePill state={status.state} /> : null;
}

/** Marks the quest complete, and says where it stands for the player. */
export function QuestCompletePanel({ quest, names, className }: { quest: QuestRef; names: Record<string, QuestRef>; className?: string }) {
  const { gameMode, hydrated, progress, statuses, actions } = useTracking();
  const completed = progress.completed.includes(quest.id);
  const status = statuses?.get(quest.id);
  const nameOf = (id: string) => names[id]?.name ?? "another quest";
  // "Available" needs no words: the pill beside it says so.
  const summary = !hydrated
    ? "Loading your progress…"
    : completed
      ? "You marked this quest complete."
      : status?.state === "available"
        ? ""
        : status?.state === "failed"
          ? "Failed: you completed the other branch."
          : status?.state === "locked"
            ? `Locked: ${lockedReason(status, nameOf)}.`
            : "Not complete yet.";
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className={cn(panel, "flex items-center gap-3 p-3")}>
        <CompleteToggle name={quest.name} completed={completed} disabled={!hydrated} onToggle={() => actions.toggle(quest.id, quest.name)} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold text-ink-strong">{completed ? "Completed" : "Mark complete"}</span>
          <span className="text-xs text-ink-muted">
            {summary} {hydrated && <span className="text-ink-dim">{MODE_LABEL[gameMode]} progress.</span>}
          </span>
        </div>
        {status && <StatePill state={status.state} />}
      </div>
      <Notice notice={actions.notice} onDismiss={actions.dismiss} />
    </div>
  );
}

/**
 * A row per quest to mark complete or not, with where each stands for the player: the end of a
 * raid in a raid briefing.
 */
export function QuestCompleteList({ quests }: { quests: { id: string; name: string; color?: string }[] }) {
  const { gameMode, hydrated, progress, statuses, actions } = useTracking();
  return (
    <div className="flex flex-col gap-2">
      <ul className={cn(panel, "divide-y divide-raised-2")}>
        {quests.map((quest) => {
          const completed = progress.completed.includes(quest.id);
          const status = statuses?.get(quest.id);
          return (
            <li key={quest.id} className="flex items-center gap-3 p-2.5">
              <CompleteToggle name={quest.name} completed={completed} disabled={!hydrated} onToggle={() => actions.toggle(quest.id, quest.name)} />
              {quest.color && <span className="size-2.5 shrink-0 rounded-full" style={{ background: quest.color }} aria-hidden />}
              <span className={cn("min-w-0 flex-1 text-sm font-semibold", completed ? "text-ink-low line-through" : "text-ink-strong")}>{quest.name}</span>
              {status && <StatePill state={status.state} />}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-ink-dim">{hydrated ? `Saved to your ${MODE_LABEL[gameMode]} progress.` : "Loading your progress…"}</p>
      <Notice notice={actions.notice} onDismiss={actions.dismiss} />
    </div>
  );
}

/**
 * Shows an objective's places on a map beside the checklist: a raid briefing's. Without it (the
 * quest page) objectives have no map button.
 */
export interface ObjectiveLocator {
  /** How many places the objective points at on this map; 0 for none. */
  places: (objective: QuestObjective) => number;
  locate: (objective: QuestObjective) => void;
}

const LocatorContext = createContext<ObjectiveLocator | null>(null);

export const ObjectiveLocatorProvider = LocatorContext.Provider;

/** The button that shows an objective's places on the map, when there's a map and places on it. */
function LocateButton({ objective }: { objective: QuestObjective }) {
  const locator = useContext(LocatorContext);
  const count = locator?.places(objective) ?? 0;
  if (!locator || count === 0) return null;
  const label = count > 1 ? `Show the ${count} places on the map` : "Show on the map";
  return (
    <button
      type="button"
      onClick={() => locator.locate(objective)}
      title={label}
      className="relative z-10 -my-1.5 -mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center text-accent transition-colors hover:text-accent-hi focus-visible:outline-2 focus-visible:outline-accent"
    >
      <MapPin className="h-4 w-4" aria-hidden />
      <span className="sr-only">
        {label}: {objective.description || "Objective"}
      </span>
    </button>
  );
}

/** The square tick box objectives and briefing quests share. */
function tickBox(checked: boolean) {
  return cn(
    "flex h-6 w-6 shrink-0 items-center justify-center border transition-colors",
    checked ? "border-emerald-800 bg-emerald-950/40 text-emerald-300" : "border-line-2 text-transparent"
  );
}

/**
 * A quest's own tick, the size of an objective's, inside a 40px touch target: a briefing's quest
 * header. Ticking it marks the quest complete in the player's progress (with the earlier quests it
 * needed), so it stays complete after the raid ends; the End raid list shows the same state.
 */
export function QuestCompleteCheck({
  quest,
  onCompleted,
  className,
}: {
  quest: { id: string; name: string };
  /** After it marked the quest complete (not when un-marking it). */
  onCompleted?: () => void;
  className?: string;
}) {
  const { hydrated, progress, actions } = useTracking();
  const completed = progress.completed.includes(quest.id);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={completed}
      aria-label={`${quest.name} complete`}
      title={completed ? "Completed: click to un-mark" : "Mark the quest complete"}
      disabled={!hydrated}
      onClick={() => {
        if (actions.toggle(quest.id, quest.name)) onCompleted?.();
      }}
      className={cn(
        "group flex h-10 w-10 shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40",
        className
      )}
    >
      <span className={cn(tickBox(completed), !completed && "group-hover:border-accent")}>
        <Check className="h-3.5 w-3.5" aria-hidden />
      </span>
    </button>
  );
}

/** The tracking notice (earlier quests also marked, or a save error), for a page that shows its own ticks. */
export function QuestTrackingNotice({ className }: { className?: string }) {
  const { actions } = useTracking();
  return (
    <div className={className}>
      <Notice notice={actions.notice} onDismiss={actions.dismiss} />
    </div>
  );
}

const CONDITION_LABEL: Record<QuestObjectiveCondition["kind"], string> = {
  usingWeapon: "With any of",
  usingWeaponMods: "With mods",
  wearing: "Wearing",
  notWearing: "Not wearing",
};

/**
 * An objective's item and key links. On a phone they sit above the row's stretched tick, with a
 * taller hit area that doesn't move the text (the negative margin undoes the padding in flex rows).
 */
const OBJECTIVE_LINK =
  "text-ink-soft underline-offset-2 hover:text-ink-title hover:underline max-sm:relative max-sm:z-10 max-sm:-my-2 max-sm:py-2";

function Conditions({ conditions, items }: { conditions: QuestObjectiveCondition[]; items: Record<string, QuestItem> }) {
  const link = OBJECTIVE_LINK;
  return conditions.map((condition) => (
    <p key={condition.kind} className="text-xs text-ink-muted">
      <span className="text-accent">{CONDITION_LABEL[condition.kind]}:</span>{" "}
      {condition.groups.map((group, index) => (
        <span key={index}>
          {index > 0 && (condition.kind === "usingWeaponMods" || condition.kind === "wearing" ? ", or " : ", ")}
          {group.map((id, position) => (
            <span key={id}>
              {position > 0 && " + "}
              <ItemLink item={items[id]} className={link} />
            </span>
          ))}
        </span>
      ))}
    </p>
  ));
}

function ObjectiveCheck({
  objective,
  checked,
  touch,
  questDone,
}: {
  objective: QuestObjective;
  checked: boolean;
  /** Draw the box inside a larger hit area, for compact rows. */
  touch?: boolean;
  /** The quest is marked complete: every objective shows done, and un-marking the quest undoes that. */
  questDone?: boolean;
}) {
  const { gameMode, hydrated, actions } = useTracking();
  const box = tickBox(checked);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={objective.description || "Objective"}
      title={questDone ? "Done: the quest is marked complete" : undefined}
      disabled={!hydrated || questDone}
      onClick={() => {
        try {
          setObjectiveDone(gameMode, objective.id, !checked);
        } catch (reason) {
          actions.setError(reason instanceof Error ? reason.message : "Could not save your progress.");
        }
      }}
      className={cn(
        // On a phone its hit area stretches over the whole row (the row is `relative`), so tapping
        // an objective's text ticks it; links and buttons in the row sit above it.
        "group shrink-0 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 max-sm:after:absolute max-sm:after:inset-0",
        questDone && "disabled:opacity-70",
        touch ? "flex h-10 w-10 items-center justify-center" : cn("mt-0.5", box, !checked && "hover:border-accent")
      )}
    >
      {touch ? (
        <span className={cn(box, !checked && "group-hover:border-accent")}>
          <Check className="h-3.5 w-3.5" aria-hidden />
        </span>
      ) : (
        <Check className="h-3.5 w-3.5" aria-hidden />
      )}
    </button>
  );
}

/**
 * The quest's objectives as a checklist: ticks are saved with the player's progress. Once the
 * quest is marked complete they all show done, without changing which ones were ticked.
 */
export function ObjectiveChecklist({
  questId,
  objectives,
  items,
  maps,
  images,
}: {
  questId: string;
  objectives: QuestObjective[];
  items: Record<string, QuestItem>;
  maps: Record<string, QuestMap>;
  /** Wiki images that show an objective, by objective id. */
  images?: Record<string, QuestWikiImage[]>;
}) {
  const { progress } = useTracking();
  const done = new Set(progress.objectives);
  const questDone = progress.completed.includes(questId);
  const link = OBJECTIVE_LINK;
  const row = "relative max-sm:min-h-11 max-sm:has-[button[role=checkbox]:active]:bg-raised";
  return (
    <ul className={`${panel} divide-y divide-raised-2`}>
      {objectives.map((objective) => {
        const checked = questDone || done.has(objective.id);
        const objectiveMaps = mapLabels(objective.maps, maps);
        const count = objective.count !== null && objective.count > 1 && <span className="ml-2 text-xs text-accent">×{objective.count}</span>;
        // Item rows repeat the found-in-raid mark down a long list, so they say it short.
        const badges = (short: boolean) => (
          <>
            {objective.optional && <Badge tone="plain">Optional</Badge>}
            {objective.foundInRaid && (short ? <Badge title="Found in raid: bought copies won't count">FIR</Badge> : <Badge>Found in raid</Badge>)}
            {objectiveMaps.length > 0 && <span className="text-2xs text-ink-low">{objectiveMaps.join(", ")}</span>}
          </>
        );
        // "Hand over the item: Salewa" names its one item: a compact row, the name linking to the item.
        const item = objective.items.length === 1 ? items[objective.items[0]] : undefined;
        const around = item ? aroundItemName(objective.description, item.name) : null;
        const objectiveImages = images?.[objective.id] ?? [];
        if (item && around && objectiveImages.length === 0) {
          return (
            <li key={objective.id} className={cn(row, "flex items-center gap-1 py-0.5 pl-1 pr-3")}>
              <ObjectiveCheck objective={objective} checked={checked} touch questDone={questDone} />
              <p className={cn("flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm", checked ? "text-ink-low line-through" : "text-ink-strong")}>
                {around.before.trim() && <span className="text-xs text-ink-mid">{around.before.trim()}</span>}
                <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
                  {item.image && <Image src={item.image} alt="" width={24} height={24} className="h-6 w-6 shrink-0 bg-raised object-contain" />}
                  <ItemLink item={item} className={cn(link, checked ? "text-ink-low" : "text-ink-strong")} />
                  {around.after.trim() && <span>{around.after.trim()}</span>}
                  {count}
                  {badges(true)}
                </span>
              </p>
              <LocateButton objective={objective} />
            </li>
          );
        }
        return (
          <li key={objective.id} className={cn(row, "flex items-start gap-3 px-3 py-2.5")}>
            <ObjectiveCheck objective={objective} checked={checked} questDone={questDone} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className={cn("text-sm", checked ? "text-ink-low line-through" : "text-ink-strong")}>
                {objective.description || "Objective"}
                {count}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">{badges(false)}</div>
              {objective.questItem && (
                <p className="flex items-center gap-2 text-xs text-ink-mid">
                  {objective.questItem.image && (
                    <Image src={objective.questItem.image} alt="" width={24} height={24} className="h-6 w-6 object-contain" />
                  )}
                  Quest item: {objective.questItem.name}
                </p>
              )}
              {objective.items.length > 0 && (
                <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                  {objective.items.length > 1 && "Any of:"}
                  {objective.items.slice(0, 12).map((id) => (
                    <ItemLink key={id} item={items[id]} className={link} />
                  ))}
                  {objective.alternatives > 12 && <span>and {objective.alternatives - 12} more</span>}
                </p>
              )}
              {objective.items.length === 0 && objective.alternatives > 0 && (
                <p className="text-xs text-ink-muted">Any of {objective.alternatives} qualifying items.</p>
              )}
              <Conditions conditions={objective.conditions} items={items} />
              {objective.requiredKeys.length > 0 && (
                <p className="text-xs text-ink-muted">
                  <span className="text-accent">Keys:</span>{" "}
                  {objective.requiredKeys.map((group, index) => (
                    <span key={index}>
                      {index > 0 && " and "}
                      {group.map((id, position) => (
                        <span key={id}>
                          {position > 0 && " or "}
                          <ItemLink item={items[id]} className={link} />
                        </span>
                      ))}
                    </span>
                  ))}
                </p>
              )}
              {objectiveImages.length > 0 && <WikiImages images={objectiveImages} className="relative z-10 mt-1" />}
            </div>
            <LocateButton objective={objective} />
          </li>
        );
      })}
    </ul>
  );
}

/** Links to a quest with the player's status beside it. */
export function QuestRefLink({ quest, note }: { quest: QuestRef; note?: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {quest.slug ? (
        <Link href={`/quests/${quest.slug}`} className="text-sm text-ink underline-offset-2 hover:text-ink-title hover:underline">
          {quest.name}
        </Link>
      ) : (
        <span className="text-sm text-ink">{quest.name}</span>
      )}
      {quest.faction && <Badge tone="plain">{quest.faction}</Badge>}
      {note && <span className="text-2xs text-ink-low">{note}</span>}
      <QuestStateTag id={quest.id} />
    </span>
  );
}
