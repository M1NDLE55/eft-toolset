import { createFileRoute } from "@tanstack/react-router";
import { DraftBriefingPage } from "@/app/briefing/draft-briefing-page";
import { BRIEFING_LAYOUT_METADATA } from "@/app/briefing/briefing-layout";
import { MapLoading, PRIVATE_PAGE_METADATA } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

/** The raid in progress: not saved anywhere but this browser until the user saves or shares it. */
export const Route = createFileRoute("/briefing/go")({
  staticData: { pageHead: true },
  head: () => pageHead({ layouts: [BRIEFING_LAYOUT_METADATA], own: PRIVATE_PAGE_METADATA }),
  headers: () => edgeCacheHeaders(EDGE_TTL.static),
  pendingComponent: MapLoading,
  component: DraftBriefingPage,
});
