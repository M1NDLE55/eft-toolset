"use client";

import { useDeferredValue, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GameMode } from "@/components/game-mode/mode";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { questStates } from "@/app/lib/quests/availability";
import { questName } from "@/app/lib/quests/display";
import { filterQuests, filterWikiQuests, questMatches } from "@/app/lib/quests/filters";
import { questGraph } from "@/app/lib/quests/graph";
import { itemsNeeded, stillToDo } from "@/app/lib/quests/items-needed";
import {
  activeFilterCount,
  clearedFilters,
  parseQuestPageState,
  questFilter,
  questPageSearch,
  type QuestPageState,
  type QuestView,
} from "@/app/lib/quests/page-state";
import { useQuestProgress } from "@/app/lib/quests/progress-store";
import { QuestProgressNudge } from "@/app/components/account/nudges";
import { primeQuestList, useQuestList } from "@/app/lib/quests/query";
import { shoppingList } from "@/app/lib/quests/shopping-list";
import type { QuestList } from "@/app/lib/quests/types";
import { plural } from "@/app/lib/seo/format";
import { cn } from "@/lib/utils";
import { ChainsView } from "./chains-view";
import { ItemsNeededView } from "./items-needed-view";
import { FactionToggles, LevelAndFaction, ProgressSettings } from "./progress-settings";
import { empty, panel } from "./quest-bits";
import { FiltersButton, QuestFilters, QuestSearch, Toggle } from "./quest-filters";
import { QuestRows } from "./quest-rows";
import { Notice, useQuestActions } from "./use-quest-actions";
import { WikiQuestRows } from "./wiki-quest-rows";

const VIEWS: { id: QuestView; label: string; short: string }[] = [
  { id: "list", label: "All quests", short: "All" },
  { id: "available", label: "Available now", short: "Available" },
  { id: "items", label: "Items needed", short: "Items" },
  { id: "chains", label: "Chains", short: "Chains" },
  { id: "progress", label: "Progress", short: "Progress" },
];

const PHONE_QUERY = "(max-width: 639.98px)";

function subscribePhone(listener: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/** Whether the screen is phone-width (under Tailwind's sm); false on the server. */
function usePhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia?.(PHONE_QUERY).matches ?? false,
    () => false
  );
}

function ViewTabs({ active, onSelect }: { active: QuestView; onSelect: (view: QuestView) => void }) {
  return (
    // Short names on a phone, so every view fits on one row; wraps rather than scrolls if not.
    <div role="group" aria-label="Quest view" className="flex max-w-full flex-wrap border border-line max-sm:w-full">
      {VIEWS.map((view) => (
        <button
          key={view.id}
          type="button"
          aria-pressed={view.id === active}
          aria-label={view.label}
          onClick={() => onSelect(view.id)}
          className={cn(
            "h-10 grow whitespace-nowrap px-2 text-2xs font-bold uppercase tracking-wider transition-colors sm:h-8 sm:grow-0 sm:px-3 sm:tracking-widest",
            view.id === active ? "bg-accent-hi text-on-accent" : "text-ink-muted hover:bg-raised hover:text-ink"
          )}
        >
          <span aria-hidden className="sm:hidden">
            {view.short}
          </span>
          <span aria-hidden className="max-sm:hidden">
            {view.label}
          </span>
        </button>
      ))}
    </div>
  );
}

export interface QuestsInitial {
  gameMode: GameMode;
  list: QuestList;
  renderedAt: number;
}

export function QuestsPage({
  initial,
  search,
  gunsmithSlugs,
}: {
  initial: QuestsInitial | null;
  search: Record<string, string | string[] | undefined>;
  gunsmithSlugs?: readonly string[];
}) {
  const gunsmithSet = useMemo(() => (gunsmithSlugs?.length ? new Set(gunsmithSlugs) : undefined), [gunsmithSlugs]);
  useState(() => {
    if (initial && typeof window !== "undefined") primeQuestList(initial.gameMode, initial.list, initial.renderedAt);
    return null;
  });
  const query = useQuestList();
  const { gameMode, hydrated } = query;
  const list = query.list ?? (initial && (!hydrated || initial.gameMode === gameMode) ? initial.list : null);
  const progress = useQuestProgress(gameMode);
  const [state, setState] = useState<QuestPageState>(() => parseQuestPageState(search));
  // A link to /quests (a quest page's chain link, say) changes the search params without
  // remounting this: read them then. The page's own changes replace the URL and come back here
  // too, so they leave the state alone.
  const [readSearch, setReadSearch] = useState(search);
  if (search !== readSearch) {
    setReadSearch(search);
    const next = parseQuestPageState(search);
    if (questPageSearch(next) !== questPageSearch(state)) setState(next);
  }
  const text = useDeferredValue(state.text);
  // Phones show the filters on demand, under the search; wider screens always show them.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  // A phone starts the chains as steps (the tree is wider than the screen), unless the link or the
  // visitor chose a layout.
  const phone = usePhone();
  const [layoutChosen, setLayoutChosen] = useState(() => search.layout !== undefined);
  const chainLayout = phone && !layoutChosen ? "steps" : state.layout;

  const graph = list ? questGraph(list.quests) : null;
  const statuses = useMemo(() => (graph && hydrated ? questStates(graph, progress) : null), [graph, hydrated, progress]);
  const availableCount = useMemo(() => statuses && Array.from(statuses.values()).filter((entry) => entry.state === "available").length, [statuses]);
  const actions = useQuestActions(gameMode, graph, progress);

  const change = (patch: Partial<QuestPageState>) => {
    const next = { ...state, ...patch };
    setState(next);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${questPageSearch(next)}${window.location.hash}`);
  };
  const reportError = (message: string) => actions.setError(message);
  const nameOf = (id: string) => {
    const quest = graph?.byId.get(id);
    return quest ? questName(quest) : "another quest";
  };

  const filter = questFilter({ ...state, text }, statuses !== null);
  const factionSet = progress.faction !== null;

  let body: ReactNode;
  if (!list || !graph) {
    body = query.error ? (
      <div role="alert" className="flex items-center justify-between gap-3 border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">
        <span className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" /> Quest data is temporarily unavailable.
        </span>
        <Button size="sm" variant="outline" onClick={query.retry}>
          Retry
        </Button>
      </div>
    ) : (
      <p className={empty}>Loading quests…</p>
    );
  } else if (state.view === "progress") {
    body = (
      <ProgressSettings
        gameMode={gameMode}
        progress={progress}
        total={list.quests.length}
        hydrated={hydrated}
        onError={reportError}
        onReset={actions.dismiss}
      />
    );
  } else if (state.view === "chains") {
    const trader = state.trader && list.traders.includes(state.trader) ? state.trader : list.traders[0];
    body = trader ? (
      <ChainsView
        graph={graph}
        maps={list.maps}
        traders={list.traders}
        trader={trader}
        layout={chainLayout}
        statuses={statuses}
        onTrader={(next) => change({ trader: next })}
        onLayout={(layout) => {
          setLayoutChosen(true);
          change({ layout });
        }}
      />
    ) : (
      <p className={empty}>No trader gives quests in this mode.</p>
    );
  } else if (state.view === "items") {
    // The search here narrows items, not quests; and every status but done and failed counts.
    const questOnly = { ...filter, text: undefined, states: undefined };
    const include = (quest: Parameters<typeof stillToDo>[0], status: Parameters<typeof stillToDo>[1]) =>
      stillToDo(quest, status) && (state.scope === "remaining" || status?.state === "available") && questMatches(quest, questOnly, list, status);
    const shopping = shoppingList(itemsNeeded(graph, progress, include, statuses ?? new Map()));
    body = (
      <div className="flex flex-col gap-4">
        <div role="group" aria-label="Which quests" className="flex flex-wrap gap-1.5">
          <Toggle pressed={state.scope === "remaining"} onClick={() => change({ scope: "remaining" })}>
            Every quest left
          </Toggle>
          <Toggle pressed={state.scope === "available"} disabled={!hydrated} onClick={() => change({ scope: "available" })}>
            Available now
          </Toggle>
        </div>
        {hydrated && shopping.factionVersions && (
          <section className={`${panel} flex flex-wrap items-center justify-between gap-3 p-3`}>
            <p className="text-xs text-ink-body">
              Your faction isn&apos;t set, so quests with a USEC and a BEAR version count once, at the larger need. Set it to count only yours.
            </p>
            <FactionToggles gameMode={gameMode} progress={progress} disabled={!hydrated} onError={reportError} />
          </section>
        )}
        <ItemsNeededView
          shopping={shopping}
          list={list}
          graph={graph}
          text={text}
          questCount={shopping.quests}
        />
      </div>
    );
  } else {
    const available = state.view === "available";
    const quests = filterQuests(list, available ? { ...filter, states: ["available"] } : filter, statuses ?? undefined);
    const wikiQuests = available ? [] : filterWikiQuests(list, filter);
    body = (
      <div className="flex flex-col gap-4">
        {wikiQuests.length > 0 && <WikiQuestRows quests={wikiQuests} />}
        {available && !statuses ? (
          <p className={empty}>Loading your progress…</p>
        ) : quests.length === 0 ? (
          wikiQuests.length === 0 && <p className={empty}>
            {available ? "Nothing matches: no quest you can take now fits these filters." : "No quest matches these filters."}
          </p>
        ) : (
          <>
            <p className="text-xs text-ink-muted">
              {plural(quests.length, "quest")}
              {available && " you can take now. Trader loyalty levels and talking to traders aren't tracked: check those in game."}
            </p>
            <QuestRows
              quests={quests}
              list={list}
              statuses={statuses}
              onToggle={(quest) => actions.toggle(quest.id, questName(quest))}
              disabled={!hydrated}
              nameOf={nameOf}
              gunsmithSlugs={gunsmithSet}
            />
          </>
        )}
      </div>
    );
  }

  // The list, available and items views filter; the search stays at the top of a phone's screen with the views.
  const filtered = list && graph && (state.view === "list" || state.view === "available" || state.view === "items");
  const filterCount = activeFilterCount(state);
  const unset = progress.level === null || progress.faction === null;

  // On a phone the views and search stick to the top of the screen. From sm up the bar is `contents`,
  // and the orders keep the wide layout: views, notices, the search with the filters, then the body.
  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <div className="flex flex-col gap-1.5 max-sm:sticky max-sm:top-0 max-sm:z-20 max-sm:-mx-4 max-sm:border-b max-sm:border-line max-sm:bg-base/95 max-sm:px-4 max-sm:py-1.5 max-sm:backdrop-blur sm:contents">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:order-1">
          <ViewTabs active={state.view} onSelect={(view) => change({ view })} />
          {/* A phone leaves this to the Progress view, to keep the bar short. */}
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-low max-sm:hidden">
            {hydrated ? `${MODE_LABEL[gameMode]} progress` : " "}
            {availableCount !== null && ` · ${availableCount} available · ${progress.completed.length} done`}
          </span>
        </div>
        {filtered && (
          <div className="flex gap-2 sm:order-3">
            <QuestSearch text={state.text} onChange={change} label={state.view === "items" ? "Search items" : undefined} />
            <FiltersButton open={filtersOpen} count={filterCount} onClick={() => setFiltersOpen((open) => !open)} controls={filtersId} />
          </div>
        )}
      </div>
      {filtered && (
        <QuestFilters
          id={filtersId}
          state={state}
          list={list}
          hydrated={hydrated}
          factionSet={factionSet}
          onChange={change}
          onClear={() => change(clearedFilters(state))}
          showStatus={state.view === "list"}
          className={cn("sm:order-3 sm:-mt-2", !filtersOpen && "max-sm:hidden")}
        />
      )}
      <div className="flex flex-col gap-4 empty:hidden sm:order-2">
        {query.stale && list && query.list !== initial?.list && (
          <p role="status" className="border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
            Showing saved quest data while fresh data loads.
          </p>
        )}
        {hydrated && <QuestProgressNudge completed={progress.completed.length} />}
        <Notice notice={actions.notice} onDismiss={actions.dismiss} />
      </div>
      {state.view === "available" && list && graph && hydrated && unset && (
        <section className={`${panel} flex flex-col gap-3 p-4 sm:order-2`}>
          <p className="text-sm text-ink-body">
            Set your level and faction so this only shows quests you can take. Mark the quests you&apos;ve done in the list or the
            chains: completing one marks the quests before it too.
          </p>
          <LevelAndFaction gameMode={gameMode} progress={progress} disabled={!hydrated} onError={reportError} />
        </section>
      )}
      <div className="flex flex-col gap-4 sm:order-4">{body}</div>
      {actions.dialog}
    </div>
  );
}
