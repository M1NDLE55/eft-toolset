import { createFileRoute } from "@tanstack/react-router";
import { ModeFleaMarketPage, fleaMarketMetadata } from "@/app/flea-market/mode-flea-market-page";
import { fetchSeasonalPriceHighlights } from "@/app/flea-market/flea-market.functions";
import { FleaMarketFrame } from "@/app/components/global/page-frames";
import { pageHead } from "@/app/lib/seo/metadata";
import { EDGE_TTL, edgeCacheHeaders } from "@/app/lib/server/edge-cache";
import { keepShownPrices, useLiveRoutePrices, wantedPricesVersion } from "@/app/lib/prices/live-prices";

export const Route = createFileRoute("/flea-market/seasonal")({
  // `p`: the seasonal price version pushed to the page, once it has one (see live-prices.ts).
  loader: ({ route }) => keepShownPrices(route, () => fetchSeasonalPriceHighlights({ data: { p: wantedPricesVersion("pvp-season") } })),
  staticData: { pageHead: true },
  head: () => pageHead({ page: fleaMarketMetadata("pvp-season") }),
  headers: () => edgeCacheHeaders(EDGE_TTL.prices),
  component: function SeasonalFleaMarketRoute() {
    const highlights = Route.useLoaderData();
    useLiveRoutePrices(Route.id, highlights.pricesVersion, "pvp-season");
    return (
      <FleaMarketFrame>
        <ModeFleaMarketPage mode="pvp-season" highlights={highlights} />
      </FleaMarketFrame>
    );
  },
});
