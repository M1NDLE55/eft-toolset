import type { RaidPlan } from "./types";
import { useMemo } from "react";
import { readStore, writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { useStore } from "@/app/lib/storage/use-store";
import { createId } from "@/app/lib/id";
import { STORE_KEYS } from "@/app/lib/storage/store-keys";
import { MAX_LAYERS, MAX_PLAN_NAME_LENGTH, MAX_PLANS, MAX_STORED_PLANS } from "./limits";
import { capMessage } from "@/app/lib/storage/caps";
import { isPlan, isPlanList } from "./plan-validation";
import { activeLibrary } from "@/app/lib/account-sync/account-session";
import { createAccountPlanLocally } from "@/app/lib/account-sync/plan-session";
import { documentKind, documentPath } from "@/app/lib/maps/plan-kind";

export const PLAN_STORE: StoreDefinition<RaidPlan[]> = {
  key: STORE_KEYS.raidPlans,
  legacyKeys: ["raid-plans"],
  version: 1,
  defaultValue: () => [],
  validate: isPlanList,
  recover: (value) =>
    Array.isArray(value) ? value.filter(isPlan).slice(0, MAX_STORED_PLANS) : undefined,
};

function readPlans(): RaidPlan[] {
  return readStore(PLAN_STORE);
}

function appendPlan(plan: RaidPlan) {
  const plans = readPlans();
  const atCap = capMessage("sketches and briefings", plans.length, MAX_PLANS);
  if (atCap) throw new Error(atCap);
  writeStore(PLAN_STORE, [...plans, plan]);
  return plan;
}

function normalizeName(name: string, fallback: string) {
  return (name.trim() || fallback).slice(0, MAX_PLAN_NAME_LENGTH);
}

export function usePlans(): RaidPlan[] {
  const plans = useStore(PLAN_STORE);
  return useMemo(() => [...plans].sort((a, b) => b.updatedAt - a.updatedAt), [plans]);
}

export function getPlan(id: string): RaidPlan | undefined {
  return readPlans().find((plan) => plan.id === id);
}

export function createPlan(name: string, mapKey: string, enabledLayers: readonly string[] = []): RaidPlan {
  const timestamp = Date.now();
  return appendPlan({
    id: createId(),
    name: normalizeName(name, "Untitled sketch"),
    mapKey,
    createdAt: timestamp,
    updatedAt: timestamp,
    enabledLayers: [...new Set(enabledLayers)].slice(0, MAX_LAYERS),
    route: [],
    drawings: [],
    notes: [],
  });
}

export function importPlan(
  plan: Omit<RaidPlan, "id" | "createdAt" | "updatedAt">
): RaidPlan {
  const timestamp = Date.now();
  return appendPlan({
    ...plan,
    name: normalizeName(plan.name, "Shared sketch"),
    id: createId(),
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export function importPlans(plans: RaidPlan[]): RaidPlan[] {
  const existing = readPlans();
  const room = MAX_PLANS - existing.length;
  if (plans.length > room) {
    throw new Error(
      room <= 0
        ? capMessage("sketches and briefings", existing.length, MAX_PLANS)!
        : `This file has ${plans.length} sketches or briefings, but there is only room for ${room} more. Delete some first.`
    );
  }
  const timestamp = Date.now();
  const imported = plans.map(
    (plan): RaidPlan => ({
      id: createId(),
      name: normalizeName(plan.name, "Imported sketch"),
      mapKey: plan.mapKey,
      createdAt: Math.min(Math.max(0, plan.createdAt), timestamp),
      updatedAt: timestamp,
      enabledLayers: [...new Set(plan.enabledLayers)],
      route: plan.route.map((waypoint) => ({ ...waypoint, id: createId() })),
      drawings: plan.drawings.map((drawing) => ({ ...drawing, id: createId() })),
      notes: plan.notes.map((note) => ({ ...note, id: createId() })),
    })
  );
  writeStore(PLAN_STORE, [...existing, ...imported]);
  return imported;
}

export function savePlan(plan: RaidPlan): RaidPlan {
  const updated: RaidPlan = { ...plan, updatedAt: Date.now() };
  const plans = readPlans();
  const index = plans.findIndex((candidate) => candidate.id === plan.id);
  if (index === -1) throw new Error("This sketch no longer exists in browser storage.");
  writeStore(PLAN_STORE, plans.map((candidate, at) => (at === index ? updated : candidate)));
  return updated;
}

export function duplicatePlan(id: string): RaidPlan | undefined {
  const plan = getPlan(id);
  if (!plan) return undefined;
  const timestamp = Date.now();
  return appendPlan({
    ...structuredClone(plan),
    id: createId(),
    name: `${plan.name.slice(0, MAX_PLAN_NAME_LENGTH - 5)} copy`,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export function deletePlan(id: string) {
  writeStore(PLAN_STORE, readPlans().filter((plan) => plan.id !== id));
}

/** A document's content: what a sketch or briefing holds, before it has an id. */
export type PlanDraft = Omit<RaidPlan, "id" | "createdAt" | "updatedAt">;

/**
 * Saves a new sketch or briefing where the user's library is: in the account (cached at once, saved
 * to the server when online) when signed in, otherwise in this browser. Returns its page, which
 * depends on its kind (src/app/lib/maps/plan-kind.ts).
 */
export async function saveDocument(draft: PlanDraft, fallbackName = "Untitled sketch"): Promise<string> {
  const library = activeLibrary();
  const kind = documentKind(draft);
  if (!library) return documentPath(kind, importPlan({ ...draft, name: normalizeName(draft.name, fallbackName) }).id, false);
  const content = {
    name: normalizeName(draft.name, fallbackName),
    mapKey: draft.mapKey,
    enabledLayers: [...new Set(draft.enabledLayers)].slice(0, MAX_LAYERS),
    route: draft.route,
    drawings: draft.drawings,
    notes: draft.notes,
  };
  return documentPath(kind, await createAccountPlanLocally(library, content), true);
}

/** Starts an empty sketch of a map. Returns its page. */
export function startPlan(name: string, mapKey: string, enabledLayers: readonly string[] = []): Promise<string> {
  return saveDocument({ name, mapKey, enabledLayers: [...enabledLayers], route: [], drawings: [], notes: [] });
}

/**
 * Saves a copy of a shared sketch (a legacy #p= link, or "Save to this browser"): to the account when
 * signed in (subject to its caps, checked when it saves), otherwise to this browser. Returns its page.
 */
export function savePlanCopy(plan: PlanDraft): Promise<string> {
  return saveDocument(plan, "Shared sketch");
}
