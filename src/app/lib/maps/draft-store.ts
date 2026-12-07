import type { RaidPlan } from "./types";
import { readStore, writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { useStore } from "@/app/lib/storage/use-store";
import { isPlan } from "./plan-validation";

/**
 * Unsaved work, kept in this browser so a reload doesn't lose it: what's drawn on a map page before
 * it's saved as a sketch (slot `map:<mapKey>`), and the briefing in progress (slot `raid`). Saving
 * one makes a real sketch or briefing and clears its slot.
 */
type Drafts = Record<string, RaidPlan>;

const MAX_DRAFTS = 40;

const isDrafts = (value: unknown): value is Drafts =>
  Boolean(value) &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value as object).length <= MAX_DRAFTS &&
  Object.values(value as object).every(isPlan);

export const DRAFT_STORE: StoreDefinition<Drafts> = {
  key: "eft-toolset:drafts",
  version: 1,
  defaultValue: () => ({}),
  validate: isDrafts,
  recover: (value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, RaidPlan] => isPlan(entry[1])).slice(0, MAX_DRAFTS))
      : undefined,
};

export const mapDraftSlot = (mapKey: string) => `map:${mapKey}`;
export const RAID_DRAFT_SLOT = "raid";

export function useDraft(slot: string): RaidPlan | undefined {
  return useStore(DRAFT_STORE)[slot];
}

export function readDraft(slot: string): RaidPlan | undefined {
  return readStore(DRAFT_STORE)[slot];
}

/** Keeps a draft; the oldest others go first when there are too many. */
export function writeDraft(slot: string, plan: RaidPlan) {
  const others = Object.entries(readStore(DRAFT_STORE))
    .filter(([key]) => key !== slot)
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_DRAFTS - 1);
  writeStore(DRAFT_STORE, { ...Object.fromEntries(others), [slot]: { ...plan, updatedAt: Date.now() } });
}

export function clearDraft(slot: string) {
  const drafts = readStore(DRAFT_STORE);
  if (!Object.hasOwn(drafts, slot)) return;
  const { [slot]: _removed, ...rest } = drafts;
  void _removed;
  writeStore(DRAFT_STORE, rest);
}

/** Whether a document has anything drawn on it. */
export function hasMarks(plan: Pick<RaidPlan, "route" | "drawings" | "notes">) {
  return plan.route.length > 0 || plan.drawings.length > 0 || plan.notes.length > 0;
}
