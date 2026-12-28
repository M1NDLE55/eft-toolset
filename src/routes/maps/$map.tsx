import { createFileRoute } from "@tanstack/react-router";
import { MapPage } from "@/app/maps/map/map-page";
import { fetchMapPage } from "@/app/maps/maps.functions";
import { MAPS_LAYOUT_METADATA } from "@/app/maps/maps-layout";
import { MapLoading } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

/**
 * The guide depends on the game mode, which is in the cookie and not the URL, so the browser's copy
 * may be the mode the visitor just left. The edge cache, kept by mode, answers instead.
 */
const pastBrowserCache: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-cache" });

export const Route = createFileRoute("/maps/$map")({
  loader: ({ params }) => fetchMapPage({ data: { map: params.map }, fetch: pastBrowserCache }),
  staticData: { pageHead: true },
  head: ({ loaderData }) => pageHead({ layouts: [MAPS_LAYOUT_METADATA], page: loaderData?.metadata }),
  headers: () => edgeCacheHeaders(EDGE_TTL.daily),
  pendingComponent: MapLoading,
  component: function MapRoute() {
    return <MapPage data={Route.useLoaderData()} />;
  },
});
