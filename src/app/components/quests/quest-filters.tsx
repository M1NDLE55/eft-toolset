"use client";

import type { ReactNode } from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import { MAX_PLAYER_LEVEL } from "@/app/lib/quests/progress-store";
import { QUEST_STATES, activeFilterCount, type QuestPageState } from "@/app/lib/quests/page-state";
import type { QuestList } from "@/app/lib/quests/types";
import { cn } from "@/lib/utils";
import { STATE_LABEL } from "./quest-bits";

// 16px text on phones, so iOS Safari doesn't zoom into a field on focus.
const field =
  "h-10 w-full min-w-0 border border-line-2 bg-panel px-2 text-base text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent sm:text-sm";

export function Toggle({
  pressed,
  onClick,
  children,
  disabled,
  title,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        "h-9 shrink-0 border px-2.5 text-3xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40",
        pressed ? "border-accent bg-accent-wash text-ink-title" : "border-line-2 text-ink-muted hover:text-ink"
      )}
    >
      {children}
    </button>
  );
}

function LevelField({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-3xs font-bold uppercase tracking-widest text-ink-low">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_PLAYER_LEVEL}
        value={value ?? ""}
        placeholder="Any"
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") return onChange(null);
          const number = Number(raw);
          if (Number.isInteger(number) && number >= 1 && number <= MAX_PLAYER_LEVEL) onChange(number);
        }}
        className={field}
      />
    </label>
  );
}

/** Map choices by page: variants (night Factory) fold onto the map they share a page with. */
export function mapChoices(list: QuestList) {
  const choices = new Map<string, string>();
  for (const map of Object.values(list.maps)) {
    const key = map.page ?? map.key;
    if (!choices.has(key) || map.key === key) choices.set(key, map.name);
  }
  return Array.from(choices, ([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The quest or item search box. */
export function QuestSearch({
  text,
  onChange,
  label,
}: {
  text: string;
  onChange: (patch: Partial<QuestPageState>) => void;
  label?: string;
}) {
  return (
    <label className="relative block min-w-0 flex-1">
      <span className="sr-only">{label ?? "Search quests, traders or items"}</span>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-dim" />
      <input
        type="search"
        value={text}
        maxLength={100}
        enterKeyHint="search"
        onChange={(event) => onChange({ text: event.target.value })}
        placeholder={label ?? "Search quests"}
        className={cn(field, "pl-9")}
      />
    </label>
  );
}

/** The phone's button that shows and hides the filters, with how many are on. */
export function FiltersButton({ open, count, onClick, controls }: { open: boolean; count: number; onClick: () => void; controls: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onClick}
      className={cn(
        "flex h-10 shrink-0 items-center gap-1.5 border px-3 text-2xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:hidden",
        open || count > 0 ? "border-accent bg-accent-wash text-ink-title" : "border-line-2 text-ink-muted"
      )}
    >
      <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" />
      Filters
      {count > 0 && (
        <span className="flex h-4.5 min-w-4.5 items-center justify-center bg-accent-hi px-1 text-3xs tabular-nums text-on-accent">
          {count}
          <span className="sr-only"> on</span>
        </span>
      )}
    </button>
  );
}

/** Trader, map, level, Kappa and the like, and the quests' states: everything but the search. */
export function QuestFilters({
  id,
  state,
  list,
  hydrated,
  factionSet,
  onChange,
  onClear,
  showStatus = true,
  className,
}: {
  id?: string;
  state: QuestPageState;
  list: QuestList | null;
  hydrated: boolean;
  factionSet: boolean;
  onChange: (patch: Partial<QuestPageState>) => void;
  onClear: () => void;
  showStatus?: boolean;
  className?: string;
}) {
  const traders = list?.traders ?? [];
  const maps = list ? mapChoices(list) : [];
  const anyLightkeeper = list?.quests.some((quest) => quest.lightkeeperRequired) ?? false;
  const active = activeFilterCount(state);
  return (
    <div id={id} className={cn("flex flex-col gap-2", className)}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-low">Trader</span>
          <select value={state.trader ?? ""} onChange={(event) => onChange({ trader: event.target.value || null })} className={field}>
            <option value="">Any trader</option>
            {traders.map((trader) => (
              <option key={trader} value={trader}>
                {trader}
              </option>
            ))}
            {state.trader && !traders.includes(state.trader) && <option value={state.trader}>{state.trader}</option>}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-low">Map</span>
          <select value={state.map ?? ""} onChange={(event) => onChange({ map: event.target.value || null })} className={field}>
            <option value="">Any map</option>
            {maps.map((map) => (
              <option key={map.key} value={map.key}>
                {map.name}
              </option>
            ))}
            {state.map && !maps.some((map) => map.key === state.map) && <option value={state.map}>{state.map}</option>}
          </select>
        </label>
        <LevelField label="From level" value={state.minLevel} onChange={(minLevel) => onChange({ minLevel })} />
        <LevelField label="To level" value={state.maxLevel} onChange={(maxLevel) => onChange({ maxLevel })} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Toggle pressed={state.kappa} onClick={() => onChange({ kappa: !state.kappa })} title="Quests needed for the Kappa container">
          Kappa
        </Toggle>
        {(anyLightkeeper || state.lightkeeper) && (
          <Toggle pressed={state.lightkeeper} onClick={() => onChange({ lightkeeper: !state.lightkeeper })} title="Quests needed for Lightkeeper">
            Lightkeeper
          </Toggle>
        )}
        <Toggle pressed={state.fir} onClick={() => onChange({ fir: !state.fir })} title="Quests that need items found in raid">
          FIR items
        </Toggle>
        <Toggle
          pressed={state.ownFaction}
          // Left on from a link without a faction set, it can still be turned off.
          disabled={hydrated && !factionSet && !state.ownFaction}
          onClick={() => onChange({ ownFaction: !state.ownFaction })}
          title={factionSet ? "Hide the other faction's quests" : "Set your faction in Progress first"}
        >
          My faction
        </Toggle>
        {showStatus && (
          <>
            <span aria-hidden className="mx-1 h-5 w-px bg-line-2" />
            {QUEST_STATES.map((entry) => (
              <Toggle
                key={entry}
                pressed={state.states.includes(entry)}
                onClick={() =>
                  onChange({ states: state.states.includes(entry) ? state.states.filter((other) => other !== entry) : [...state.states, entry] })
                }
              >
                {STATE_LABEL[entry]}
              </Toggle>
            ))}
          </>
        )}
        {active > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="ml-auto h-9 px-2 text-3xs font-bold uppercase tracking-widest text-accent-hi underline-offset-2 hover:underline"
          >
            Clear filters ({active})
          </button>
        )}
      </div>
    </div>
  );
}
