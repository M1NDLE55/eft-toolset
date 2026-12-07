import { createFileRoute } from "@tanstack/react-router";
import { MapQuestsPage } from "@/app/briefing/map-quests-page";
import { fetchMapQuestsPage } from "@/app/briefing/map-quests.functions";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";

/** A map's quests, a way into Raid Briefing from searches for them. */
export const Route = createFileRoute("/briefing/map/$map")({
  loader: ({ params }) => fetchMapQuestsPage({ data: { map: params.map } }),
  staticData: { pageHead: true },
  head: ({ loaderData }) => pageHead({ page: loaderData?.metadata }),
  headers: () => edgeCacheHeaders(EDGE_TTL.daily),
  component: function MapQuestsRoute() {
    return <MapQuestsPage data={Route.useLoaderData()} />;
  },
});
