"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGameMode } from "./context";
import { MODE_LABEL } from "./use-server-mode-sync";
import type { GameMode } from "./mode";

/** Switches the site to a game mode, for pages about one mode. Reserves height before hydration to avoid layout shift. */
export function UseModeButton({ mode }: { mode: GameMode }) {
  const { gameMode, hydrated, setGameMode } = useGameMode();
  if (!hydrated) {
    return (
      <Button type="button" disabled className="opacity-0" aria-hidden>
        Use {MODE_LABEL[mode]} prices everywhere
      </Button>
    );
  }
  if (gameMode === mode) {
    return (
      <span className="inline-flex h-9 items-center gap-1.5 border border-emerald-900/60 bg-emerald-950/30 px-3 text-3xs font-bold uppercase tracking-widest text-emerald-300">
        <Check className="h-3.5 w-3.5" aria-hidden />
        Using {MODE_LABEL[mode]} everywhere
      </span>
    );
  }
  return (
    <Button type="button" onClick={() => setGameMode(mode)}>
      Use {MODE_LABEL[mode]} prices everywhere
    </Button>
  );
}
