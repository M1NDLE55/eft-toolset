"use client";

import type { GameMode } from "@/components/game-mode/mode";
import type { KnightQuota } from "@/app/lib/knight/api-types";
import { cn } from "@/lib/utils";
import type { KnightPlayerSummary } from "./use-knight-chat";

export const KNIGHT_MODE_LABEL: Record<GameMode, string> = { regular: "PvP", pve: "PvE", "pvp-season": "Seasonal PvP" };

export function KnightAvatar({ size = "md", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  const dims = size === "sm" ? "size-5" : size === "lg" ? "size-11" : "size-9";
  return (
    <img
      src="/knight-avatar.webp"
      alt=""
      aria-hidden
      width={256}
      height={256}
      decoding="async"
      className={cn(dims, "shrink-0 border border-accent-line/70 bg-well object-cover object-top select-none", className)}
    />
  );
}

/** Knight's call sign, used by the gate as well as the chat. */
export function KnightCallSign() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <KnightAvatar size="md" />
      <h1 id="knight-title" className="text-base font-black uppercase leading-none tracking-widest text-ink-title">
        Knight
      </h1>
    </div>
  );
}

export function KnightStatusBar({
  gameMode,
  playerSummary,
  quota,
}: {
  gameMode: GameMode;
  playerSummary: KnightPlayerSummary;
  quota: KnightQuota | null;
}) {
  // The level and faction are for the mode they were read in.
  const player = playerSummary && playerSummary.gameMode === gameMode ? playerSummary : undefined;
  const playerBits = [player?.level ? `Lvl ${player.level}` : null, player?.faction ? player.faction : null].filter(Boolean);
  const remaining = quota?.remainingDaily ?? null;
  // Stay out of the way while the player has plenty left; surface once at or under 25% of the daily cap.
  const showQuota = quota !== null && remaining !== null && remaining <= Math.max(10, Math.round(quota.dailyLimit * 0.25));
  const lowQuota = showQuota && remaining > 0 && remaining <= Math.max(3, Math.round(quota.dailyLimit * 0.1));

  if (playerBits.length === 0 && !showQuota) return null;

  return (
    <span aria-label="Knight status" className="inline-flex shrink-0 items-center gap-2 text-3xs uppercase tracking-widest text-ink-faint">
      {playerBits.length > 0 && <span title="From your quest progress">{playerBits.join(" · ")}</span>}
      {playerBits.length > 0 && showQuota && <span aria-hidden>·</span>}
      {showQuota && quota && remaining !== null && (
        <span
          className={cn(
            "tabular-nums",
            remaining === 0 ? "text-red-300" : lowQuota ? "text-amber-300" : "text-ink-faint"
          )}
          title={`${quota.perMinuteLimit} per minute, ${quota.dailyLimit} per day`}
        >
          {remaining}/{quota.dailyLimit}
          <span className="sr-only"> messages left today</span>
        </span>
      )}
    </span>
  );
}
