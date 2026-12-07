import { createFileRoute } from "@tanstack/react-router";
import { BriefingPage, BRIEFING_PAGE_METADATA } from "@/app/briefing/briefing-page";
import { BRIEFING_LAYOUT_METADATA } from "@/app/briefing/briefing-layout";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

export const Route = createFileRoute("/briefing/")({
  staticData: { pageHead: true },
  head: () => pageHead({ own: BRIEFING_LAYOUT_METADATA, page: BRIEFING_PAGE_METADATA }),
  headers: () => edgeCacheHeaders(EDGE_TTL.static),
  component: BriefingPage,
});
