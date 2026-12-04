"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "@/app/lib/navigation/hooks";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { usePlans } from "@/app/lib/maps/store";
import { documentPath, isRaidPlan } from "@/app/lib/maps/plan-kind";
import { useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { LocalMissing } from "@/components/local-missing";
import { MovedOrMissing } from "@/app/components/account/moved-or-missing";
import { MapStageSkeleton } from "@/app/components/maps/map-chrome";
import { PlanEditor } from "@/app/components/maps/plan-editor";

/** /maps/sketch/<id>: a sketch saved in this browser. A briefing's id goes on to Raid Briefing. */
export function SketchPage() {
  const { sketch: id } = useParams<{ sketch: string }>();
  const router = useRouter();
  const hydrated = useHydrated();
  const plan = usePlans().find((candidate) => candidate.id === id);
  const raid = plan ? isRaidPlan(plan) : false;

  useEffect(() => {
    if (raid) router.replace(documentPath("raid", id, false));
  }, [raid, id, router]);

  if (!hydrated || raid) return <MapStageSkeleton>Loading sketch</MapStageSkeleton>;
  if (!plan) return <MovedOrMissing kind="plan" id={id} />;
  const config = getMapConfig(plan.mapKey);
  if (!config) {
    return <LocalMissing title="This sketch's map is no longer available" backHref="/maps" backLabel="Back to maps" />;
  }
  return <PlanEditor key={plan.id} storedPlan={plan} config={config} />;
}
