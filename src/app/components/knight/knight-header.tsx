"use client";

import { LoaderCircle, Radio, RotateCcw } from "lucide-react";
import type { GameMode } from "@/components/game-mode/mode";
import type { KnightQuota } from "@/app/lib/knight/api-types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { KnightPlayerSummary } from "./use-knight-chat";

export const KNIGHT_MODE_LABEL: Record<GameMode, string> = { regular: "PvP", pve: "PvE", "pvp-season": "Seasonal PvP" };

const pill = "inline-flex h-6 shrink-0 items-center gap-1.5 border px-2 text-3xs font-bold uppercase tracking-widest whitespace-nowrap";

/** Knight's call sign, used by the gate as well as the chat. */
export function KnightCallSign() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
        <Radio className="size-5" strokeWidth={1.75} aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h1 id="knight-title" className="text-lg font-black uppercase leading-none tracking-widest text-ink-title">
          Knight
        </h1>
        <p className="truncate text-3xs uppercase tracking-widest text-ink-low">Knight — Goons Intel &amp; EFT Toolset Agent</p>
      </div>
    </div>
  );
}

export function KnightHeader({
  gameMode,
  playerSummary,
  quota,
  canClear,
  clearing,
  onClear,
}: {
  gameMode: GameMode;
  playerSummary: KnightPlayerSummary;
  quota: KnightQuota | null;
  canClear: boolean;
  clearing: boolean;
  onClear: () => void;
}) {
  // The level and faction are for the mode they were read in.
  const player = playerSummary && playerSummary.gameMode === gameMode ? playerSummary : undefined;
  const playerBits = [player?.level ? `Lvl ${player.level}` : null, player?.faction ? player.faction : null].filter(Boolean);
  const remaining = quota?.remainingDaily ?? null;

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line bg-panel px-4 py-3">
      <KnightCallSign />
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(pill, "border-accent-line bg-accent-wash text-accent-hi")} title="Knight answers for the game mode picked in the site header">
          <span className="size-1.5 bg-accent-hi" aria-hidden />
          <span className="sr-only">Game mode: </span>
          {KNIGHT_MODE_LABEL[gameMode]}
        </span>
        {playerBits.length > 0 && (
          <span className={cn(pill, "border-line-2 bg-raised text-ink-mid")} title="From your quest progress">
            {playerBits.join(" · ")}
          </span>
        )}
        {quota && remaining !== null && (
          <span
            className={cn(
              pill,
              "tabular-nums",
              remaining === 0
                ? "border-red-900/70 bg-red-950/30 text-red-300"
                : remaining <= Math.max(3, Math.round(quota.dailyLimit * 0.1))
                  ? "border-amber-800/60 bg-amber-950/20 text-amber-300"
                  : "border-line-2 bg-raised text-ink-mid"
            )}
            title={`${quota.perMinuteLimit} per minute, ${quota.dailyLimit} per day`}
          >
            {remaining}/{quota.dailyLimit} left today
          </span>
        )}
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={!canClear || clearing}>
              {clearing ? <LoaderCircle className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}
              New chat
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Start a new chat?</AlertDialogTitle>
              <AlertDialogDescription>
                Knight forgets this conversation, and any action still waiting for your answer is cancelled. Your builds, briefings and
                quest progress stay as they are.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep chatting</AlertDialogCancel>
              <AlertDialogAction onClick={onClear}>New chat</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </header>
  );
}
