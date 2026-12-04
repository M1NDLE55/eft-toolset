import { createFileRoute } from "@tanstack/react-router";
import { SketchPage } from "@/app/maps/plan/sketch-page";
import { MAPS_LAYOUT_METADATA } from "@/app/maps/maps-layout";
import { MapLoading, PRIVATE_PAGE_METADATA } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

export const Route = createFileRoute("/maps/sketch/$sketch")({
  staticData: { pageHead: true },
  head: () => pageHead({ layouts: [MAPS_LAYOUT_METADATA], own: PRIVATE_PAGE_METADATA }),
  headers: () => edgeCacheHeaders(EDGE_TTL.static),
  pendingComponent: MapLoading,
  component: SketchPage,
});
