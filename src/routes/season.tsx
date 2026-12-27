import { createFileRoute } from "@tanstack/react-router";
import { SEASON_METADATA, SeasonPage } from "@/app/season/season-page";
import { fetchSeason } from "@/app/season/season.functions";
import { seasonTtl } from "@/app/season/season-ttl";
import { ReferenceFrame } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { edgeCacheHeaders } from "@/app/lib/server/edge-cache";

export const Route = createFileRoute("/season")({
  loader: () => fetchSeason(),
  staticData: { pageHead: true },
  head: () => pageHead({ page: SEASON_METADATA }),
  headers: ({ loaderData }) => edgeCacheHeaders(seasonTtl(loaderData)),
  component: function SeasonRoute() {
    return (
      <ReferenceFrame>
        <SeasonPage season={Route.useLoaderData()} />
      </ReferenceFrame>
    );
  },
});
