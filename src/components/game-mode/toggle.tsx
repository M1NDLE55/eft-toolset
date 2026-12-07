"use client";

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

/**
 * The game mode as one button showing the mode in use, which opens a menu to change it. Stash's
 * left rail shows this in place of the switch (src/app/appearance/stash.css).
 */
export function GameModeMenu({ className }: { className?: string }) {
  const { gameMode, hydrated, setGameMode, storageError } = useGameMode();
  const current = MODES.find((mode) => mode.value === gameMode)!;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={hydrated ? `Game mode: ${current.label}. Change game mode` : "Change game mode"}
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
      <DropdownMenuContent side="right" align="end" sideOffset={10} className="unscaled w-72 p-1">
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
