"use client";

import { useParams } from "@/app/lib/navigation/hooks";
import { getMapConfig } from "@/app/lib/raid-planner/maps-config";
import { usePlans } from "@/app/lib/raid-planner/store";
import { useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { LocalMissing } from "@/components/local-missing";
import { MovedOrMissing } from "@/app/components/account/moved-or-missing";
import { MapStageSkeleton } from "@/app/components/raid-planner/map-chrome";
import { PlanEditor } from "@/app/components/raid-planner/plan-editor";

export function PlanPage() {
  const { plan: id } = useParams<{ plan: string }>();
  const hydrated = useHydrated();
  const plan = usePlans().find((candidate) => candidate.id === id);

  if (!hydrated) return <MapStageSkeleton>Loading plan</MapStageSkeleton>;
  if (!plan) {
    return <MovedOrMissing kind="plan" id={id} />;
  }
  const config = getMapConfig(plan.mapKey);
  if (!config) {
    return (
      <LocalMissing title="Plan map is no longer available" backHref="/raid-planner" backLabel="Back to plans" />
    );
  }
  return <PlanEditor key={plan.id} storedPlan={plan} config={config} />;
}
