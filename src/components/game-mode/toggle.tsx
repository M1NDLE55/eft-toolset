"use client";

import { SideDrawerContent } from "@/components/ui/side-drawer";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setFaction, useQuestProgress } from "@/app/lib/quests/progress-store";
import type { Faction } from "@/app/lib/quests/types";
import { wikiThumbUrl } from "@/app/lib/wiki/wiki-images";
import { useGameMode, type GameMode } from "./context";

const MODES: { value: GameMode; label: string; title: string }[] = [
  { value: "regular", label: "PVP", title: "Regular (PVP) prices and data" },
  { value: "pve", label: "PVE", title: "PVE prices and data" },
  { value: "pvp-season", label: "Season", title: "Seasonal PVP prices and data" },
];

export function GameModeToggle() {
  const { gameMode, hydrated, setGameMode, storageError } = useGameMode();

  return (
    <div className="game-mode flex items-center gap-2">
      <div
        role="radiogroup"
        aria-label="Game mode"
        className="game-mode-switch flex h-10 border border-line-2 bg-panel p-0.5"
      >
        {MODES.map((mode) => {
          const active = hydrated && gameMode === mode.value;
          return (
            <button
              key={mode.value}
              type="button"
              role="radio"
              aria-checked={active}
              title={mode.title}
              onClick={() => setGameMode(mode.value)}
              className={cn(
                "game-mode-option min-w-11 px-2.5 text-2xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                active ? "bg-accent text-on-accent" : "text-ink-muted hover:text-ink"
              )}
            >
              {mode.label}
            </button>
          );
        })}
      </div>
      {storageError && (
        <span role="alert" title={storageError} className="text-3xs text-red-300">
          Not saved
        </span>
      )}
    </div>
  );
}

const MODE_DETAILS: Record<GameMode, string> = {
  regular: "Regular raids: flea prices, traders and quests",
  pve: "Co-op and offline raids, with their own economy",
  "pvp-season": "Seasonal PVP: a fresh character each season, with its own flea market and quests",
};

/** Official faction emblems loaded by the visitor's browser from the EFT Wiki CDN, like quest guide images. */
const FACTION_TILES: { value: Faction; src: string }[] = [
  { value: "BEAR", src: wikiThumbUrl({ file: "BEAR_Icon.png", hashPath: "a/a1" }, 160) },
  { value: "USEC", src: wikiThumbUrl({ file: "USEC_Emblem.png", hashPath: "b/bf" }, 160) },
];

function useModePicker() {
  const { gameMode, hydrated, setGameMode, storageError } = useGameMode();
  const progress = useQuestProgress(gameMode);
  const current = MODES.find((mode) => mode.value === gameMode)!;
  const activeFaction = hydrated ? progress.faction : null;

  const triggerLabel = hydrated
    ? `Game mode: ${current.label}${activeFaction ? `, ${activeFaction}` : ""}. Change game mode or faction`
    : "Change game mode or faction";

  return { gameMode, hydrated, setGameMode, storageError, current, triggerLabel, activeFaction };
}

function FactionPicker({ picker, rail = false }: { picker: ReturnType<typeof useModePicker>; rail?: boolean }) {
  const { current, gameMode, activeFaction } = picker;
  const toggleFaction = (faction: Faction) => {
    try {
      setFaction(gameMode, activeFaction === faction ? null : faction);
    } catch {
      // Storage blocked (e.g. private browsing); the UI stays unchanged.
    }
  };

  return (
    <div
      role="group"
      aria-label={`Faction for ${current.label}`}
      className={rail ? "flex w-28 shrink-0 flex-col border-l border-line" : "grid grid-cols-2 border border-line"}
    >
      {FACTION_TILES.map(({ value, src }, index) => {
        const active = activeFaction === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            title={active ? `${value} selected for ${current.label}. Click to clear` : `Set ${current.label} faction to ${value}`}
            onClick={() => toggleFaction(value)}
            className={cn(
              "group/faction flex flex-col items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
              rail ? "flex-1 gap-1.5 px-2 py-3" : "min-h-28 gap-2 px-3 py-4",
              index === 0 && (rail ? "border-b border-line" : "border-r border-line"),
              active && (rail ? "shadow-[inset_2px_0_0_var(--color-accent-hi)]" : "shadow-[inset_0_-2px_0_var(--color-accent-hi)]"),
              active
                ? "bg-accent/15 text-accent-hi"
                : "text-ink-muted hover:bg-raised hover:text-ink"
            )}
          >
            <img
              src={src}
              alt=""
              aria-hidden
              width={56}
              height={64}
              decoding="async"
              referrerPolicy="strict-origin-when-cross-origin"
              className={cn(
                "h-12 w-auto object-contain invert transition duration-150 select-none",
                active ? "scale-105 opacity-95" : "opacity-45 group-hover/faction:scale-105 group-hover/faction:opacity-80"
              )}
            />
            <span className="text-2xs font-bold uppercase tracking-widest">{value}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The game mode as one button showing the mode in use, which opens a menu to change it (and pick
 * BEAR or USEC for that mode). Stash's left rail shows this in place of the switch (stash.css).
 */
export function GameModeMenu({ className }: { className?: string }) {
  const picker = useModePicker();
  const { gameMode, hydrated, setGameMode, storageError, current, triggerLabel } = picker;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          title={storageError || current.title}
          className={cn(
            "game-mode-menu group w-full flex-col items-center gap-0.5 border border-accent/50 bg-accent/10 px-1 py-2.5 transition-colors hover:border-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent data-[state=open]:border-accent",
            className
          )}
        >
          <span
            className={cn(
              "flex items-center gap-0.5 leading-none font-black uppercase tracking-wider text-accent-hi",
              // The rail is narrow: a longer label in smaller type.
              current.label.length > 3 ? "text-sm" : "text-lg",
              !hydrated && "invisible"
            )}
          >
            {current.label}
            <ChevronsUpDown className="h-3.5 w-3.5 text-accent" aria-hidden />
          </span>
          {storageError && <span className="text-3xs text-red-300">Not saved</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" sideOffset={10} className="unscaled flex w-96 flex-row items-stretch p-0">
        <div className="min-w-0 flex-1 p-1">
          <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-3xs font-bold uppercase tracking-widest text-ink-low">Game mode</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={hydrated ? gameMode : ""} onValueChange={(value) => setGameMode(value as GameMode)}>
            {MODES.map((mode) => (
              <DropdownMenuRadioItem
                key={mode.value}
                value={mode.value}
                className="items-start gap-0 py-2 pl-8 focus:bg-raised-2 focus:text-ink data-[state=checked]:bg-raised"
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-xs font-bold uppercase tracking-widest text-ink-strong">{mode.label}</span>
                  <span className="text-xs text-ink-muted">{MODE_DETAILS[mode.value]}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </div>
        <FactionPicker picker={picker} rail />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Compact mobile/tablet mode button that slides open a side drawer with the game modes and
 * BEAR/USEC faction picker for the active mode.
 */
export function GameModeDrawer({ className }: { className?: string }) {
  const picker = useModePicker();
  const { gameMode, hydrated, setGameMode, storageError, current, triggerLabel } = picker;

  return (
    <DialogPrimitive.Root>
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={triggerLabel}
          title={storageError || current.title}
          className={cn(
            "inline-flex h-10 shrink-0 items-center gap-1 border border-accent/50 bg-accent/10 px-2.5 text-xs font-black uppercase tracking-wider text-accent-hi transition-colors hover:border-accent hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
            className
          )}
        >
          <span className={cn("leading-none", !hydrated && "invisible")}>{current.label}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 text-accent" aria-hidden />
        </button>
      </DialogPrimitive.Trigger>
      <SideDrawerContent title="Game mode" description="Choose your Escape from Tarkov game mode and PMC faction." className="w-[min(86vw,21rem)]">
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-3">
          <div role="radiogroup" aria-label="Game mode" className="flex flex-col gap-1.5">
            {MODES.map((mode) => {
              const active = hydrated && gameMode === mode.value;
              return (
                <button
                  key={mode.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setGameMode(mode.value)}
                  className={cn(
                    "flex min-h-14 items-start gap-3 border px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                    active
                      ? "border-accent bg-raised shadow-[inset_2px_0_0_var(--color-accent-hi)]"
                      : "border-line bg-well/40 hover:border-line-2 hover:bg-raised"
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1 size-2.5 shrink-0 rounded-full border",
                      active ? "border-accent-hi bg-accent-hi" : "border-ink-dim"
                    )}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className={cn("text-xs font-bold uppercase tracking-widest", active ? "text-accent-hi" : "text-ink-strong")}>
                      {mode.label}
                    </span>
                    <span className="text-xs leading-snug text-ink-muted">{MODE_DETAILS[mode.value]}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-2">
            <p className="px-0.5 text-3xs font-bold uppercase tracking-widest text-ink-low">
              Faction · {current.label}
            </p>
            <FactionPicker picker={picker} />
          </div>
          {storageError && (
            <p role="alert" className="text-xs text-red-300">
              {storageError}
            </p>
          )}
        </div>
      </SideDrawerContent>
    </DialogPrimitive.Root>
  );
}
