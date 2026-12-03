"use client";

import { useGameMode } from "./context";
import { MODE_LABEL } from "./use-server-mode-sync";
import type { GameMode } from "./mode";

/** Switches the site to a game mode, for pages about one mode. Hidden once that mode is on. */
export function UseModeButton({ mode }: { mode: GameMode }) {
  const { gameMode, hydrated, setGameMode } = useGameMode();
  if (!hydrated || gameMode === mode) return null;
  return (
    <button
      type="button"
      onClick={() => setGameMode(mode)}
      className="w-fit border border-accent px-3 py-1.5 text-2xs font-bold uppercase tracking-widest text-ink-title hover:bg-accent-wash focus-visible:outline-2 focus-visible:outline-accent"
    >
      Use {MODE_LABEL[mode]} prices everywhere
    </button>
  );
}
