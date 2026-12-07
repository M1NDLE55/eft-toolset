import { createFileRoute } from "@tanstack/react-router";
import { SharedSketchPage } from "@/app/maps/share/share-page";
import { MAPS_LAYOUT_METADATA } from "@/app/maps/maps-layout";
import { PRIVATE_PAGE_METADATA } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

export const Route = createFileRoute("/maps/share/$slug")({
  staticData: { pageHead: true },
  head: () => pageHead({ layouts: [MAPS_LAYOUT_METADATA], own: PRIVATE_PAGE_METADATA }),
  headers: () => edgeCacheHeaders(EDGE_TTL.static),
  component: SharedSketchPage,
});
