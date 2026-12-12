"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronsUpDown, X } from "lucide-react";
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
const FACTION_TILES: { value: Faction; label: string; src: string }[] = [
  { value: "BEAR", label: "BEAR", src: wikiThumbUrl({ file: "BEAR_Icon.png", hashPath: "a/a1" }, 160) },
  { value: "USEC", label: "USEC", src: wikiThumbUrl({ file: "USEC_Emblem.png", hashPath: "b/bf" }, 160) },
];

/**
 * The game mode as one button showing the mode in use, which opens a menu to change it (and pick
 * BEAR or USEC for that mode). Stash's left rail shows this in place of the switch (stash.css).
 */
export function GameModeMenu({ className }: { className?: string }) {
  const { gameMode, hydrated, setGameMode, storageError } = useGameMode();
  const progress = useQuestProgress(gameMode);
  const current = MODES.find((mode) => mode.value === gameMode)!;
  const activeFaction = hydrated ? progress.faction : null;

  const toggleFaction = (faction: Faction) => {
    try {
      setFaction(gameMode, activeFaction === faction ? null : faction);
    } catch {
      // Storage blocked (e.g. private browsing); the UI stays unchanged.
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={
            hydrated
              ? `Game mode: ${current.label}${activeFaction ? `, ${activeFaction}` : ""}. Change game mode or faction`
              : "Change game mode or faction"
          }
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
        <div
          role="group"
          aria-label={`Faction for ${current.label}`}
          className="flex w-28 shrink-0 flex-col border-l border-line"
        >
          {FACTION_TILES.map(({ value, label, src }, index) => {
            const active = activeFaction === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                title={active ? `${label} selected for ${current.label} — click to clear` : `Set ${current.label} faction to ${label}`}
                onClick={() => toggleFaction(value)}
                className={cn(
                  "group/faction flex flex-1 flex-col items-center justify-center gap-1.5 px-2 py-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
                  index === 0 && "border-b border-line",
                  active
                    ? "bg-accent/15 text-accent-hi shadow-[inset_2px_0_0_var(--color-accent-hi)]"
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
                <span className="text-2xs font-bold uppercase tracking-widest">{label}</span>
              </button>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Compact mobile/tablet mode button that slides open a side drawer with the game modes and
 * BEAR/USEC faction picker for the active mode.
 */
export function GameModeDrawer({ className }: { className?: string }) {
  const { gameMode, hydrated, setGameMode, storageError } = useGameMode();
  const progress = useQuestProgress(gameMode);
  const current = MODES.find((mode) => mode.value === gameMode)!;
  const activeFaction = hydrated ? progress.faction : null;

  const toggleFaction = (faction: Faction) => {
    try {
      setFaction(gameMode, activeFaction === faction ? null : faction);
    } catch {
      // Storage blocked (e.g. private browsing); the UI stays unchanged.
    }
  };

  return (
    <DialogPrimitive.Root>
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={
            hydrated
              ? `Game mode: ${current.label}${activeFaction ? `, ${activeFaction}` : ""}. Change game mode or faction`
              : "Change game mode or faction"
          }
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
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/65 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "unscaled fixed inset-y-0 right-0 z-50 flex w-[min(86vw,21rem)] flex-col border-l border-line-2 bg-panel shadow-2xl duration-200 ease-out",
            "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
          )}
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <DialogPrimitive.Title className="text-xs font-bold uppercase tracking-widest text-ink-low">
              Game mode
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="Close"
              className="inline-flex h-10 w-10 items-center justify-center text-ink-muted transition-colors hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X className="h-4 w-4" aria-hidden />
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description className="sr-only">
            Choose your Escape from Tarkov game mode and PMC faction.
          </DialogPrimitive.Description>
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
              <div role="group" aria-label={`Faction for ${current.label}`} className="grid grid-cols-2 border border-line">
                {FACTION_TILES.map(({ value, label, src }, index) => {
                  const active = activeFaction === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleFaction(value)}
                      className={cn(
                        "group/faction flex min-h-28 flex-col items-center justify-center gap-2 px-3 py-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
                        index === 0 && "border-r border-line",
                        active
                          ? "bg-accent/15 text-accent-hi shadow-[inset_0_-2px_0_var(--color-accent-hi)]"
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
                      <span className="text-2xs font-bold uppercase tracking-widest">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {storageError && (
              <p role="alert" className="text-xs text-red-300">
                {storageError}
              </p>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
