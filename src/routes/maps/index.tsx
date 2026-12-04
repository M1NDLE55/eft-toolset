import { createFileRoute } from "@tanstack/react-router";
import { MapsPage, MAPS_PAGE_METADATA } from "@/app/maps/maps-page";
import { MAPS_LAYOUT_METADATA } from "@/app/maps/maps-layout";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

export const Route = createFileRoute("/maps/")({
  staticData: { pageHead: true },
  head: () => pageHead({ own: MAPS_LAYOUT_METADATA, page: MAPS_PAGE_METADATA }),
  headers: () => edgeCacheHeaders(EDGE_TTL.static),
  component: MapsPage,
});
