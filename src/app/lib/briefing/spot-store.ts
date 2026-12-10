import { useMemo } from "react";
import { readStore, writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { useStore } from "@/app/lib/storage/use-store";
import type { QuestObjectiveLocation } from "@/app/lib/quests/types";

/**
 * The spots ticked off on a briefing's map, by briefing id: one of the several places an
 * objective points at (where its quest item can be, or one of its zones), checked this raid.
 * They're this browser's and this raid's: a quest item can be somewhere else next raid, so
 * ending the raid or starting a new one clears them. Whole objectives are the player's quest
 * progress instead.
 */
export type RaidSpots = Record<string, string[]>;

export const MAX_SPOT_BRIEFINGS = 20;
export const MAX_SPOTS_PER_BRIEFING = 500;
const KEY = /^[A-Za-z0-9_:-]{1,64}@-?\d{1,7},-?\d{1,7}(,-?\d{1,7})?$/;
const PLAN_ID = /^[A-Za-z0-9_-]{1,64}$/;

function isSpots(value: unknown): value is RaidSpots {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= MAX_SPOT_BRIEFINGS &&
    entries.every(
      ([plan, keys]) =>
        PLAN_ID.test(plan) &&
        Array.isArray(keys) &&
        keys.length <= MAX_SPOTS_PER_BRIEFING &&
        keys.every((key) => typeof key === "string" && KEY.test(key))
    )
  );
}

export const RAID_SPOTS_STORE: StoreDefinition<RaidSpots> = {
  key: "eft-toolset:raid-spots",
  version: 1,
  defaultValue: () => ({}),
  validate: isSpots,
};

/**
 * Names one place an objective points at: the objective, and where it is to the metre. The height
 * too when known: an item can be on two floors of one building, at the same spot on the map.
 */
export function spotKey(objectiveId: string, location: Pick<QuestObjectiveLocation, "x" | "z" | "y">) {
  const height = location.y === null ? "" : `,${Math.round(location.y)}`;
  return `${objectiveId}@${Math.round(location.x)},${Math.round(location.z)}${height}`;
}

const NONE: readonly string[] = [];

/** The spots ticked off on this briefing's map; empty on the server and the first client render. */
export function useRaidSpots(planId: string): ReadonlySet<string> {
  const keys = useStore(RAID_SPOTS_STORE)[planId] ?? NONE;
  return useMemo(() => new Set(keys), [keys]);
}

export function setSpotDone(planId: string, key: string, done: boolean) {
  if (!PLAN_ID.test(planId) || !KEY.test(key)) return;
  const spots = readStore(RAID_SPOTS_STORE);
  const kept = (spots[planId] ?? []).filter((entry) => entry !== key);
  const next = done ? [...kept, key].slice(-MAX_SPOTS_PER_BRIEFING) : kept;
  // The briefing ticked last goes last, so the oldest is dropped once there are too many.
  const others = Object.entries(spots).filter(([plan]) => plan !== planId);
  const entries = next.length > 0 ? [...others, [planId, next] as const] : others;
  writeStore(RAID_SPOTS_STORE, Object.fromEntries(entries.slice(-MAX_SPOT_BRIEFINGS)));
}

/** Forgets the briefing's ticked spots: its raid ended, or a new raid replaces it. */
export function clearRaidSpots(planId: string) {
  const spots = readStore(RAID_SPOTS_STORE);
  if (!(planId in spots)) return;
  writeStore(RAID_SPOTS_STORE, Object.fromEntries(Object.entries(spots).filter(([plan]) => plan !== planId)));
}
