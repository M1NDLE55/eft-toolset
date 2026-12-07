import { createServerFn } from "@tanstack/react-start";
import { getPriceHighlights } from "@/app/lib/api/tarkov-server";
import { readForRender, renderLivePrices } from "@/app/lib/api/server-render";
import { livePricesInput, type LivePricesInput } from "@/app/lib/prices/live-input";
import { cacheAtEdge } from "@/app/lib/server/edge-response";
import { EDGE_TTL } from "@/app/lib/server/edge-cache";
import { MODE_LABEL } from "@/components/game-mode/mode";
import type { FleaMarketMode } from "./mode-flea-market-page";

class PricesUnavailableError extends Error {
  constructor(mode: FleaMarketMode) {
    super(`${MODE_LABEL[mode]} prices are temporarily unavailable.`);
    this.name = "PricesUnavailableError";
  }
}

/** A mode's price highlights. Fails the render rather than cache the page without its prices. */
function modePriceHighlights(mode: FleaMarketMode, data: ReturnType<typeof livePricesInput>) {
  cacheAtEdge(EDGE_TTL.prices);
  return renderLivePrices(mode, data, async () => {
    const highlights = await readForRender(`${MODE_LABEL[mode]} prices page`, () => getPriceHighlights(mode));
    if (!highlights) throw new PricesUnavailableError(mode);
    return highlights;
  });
}

/** PVE's price highlights, for /flea-market/pve. */
export const fetchPvePriceHighlights = createServerFn({ method: "GET" })
  .validator((input: LivePricesInput | undefined) => livePricesInput(input))
  .handler(({ data }) => modePriceHighlights("pve", data));

/** Seasonal PVP's price highlights, for /flea-market/seasonal. */
export const fetchSeasonalPriceHighlights = createServerFn({ method: "GET" })
  .validator((input: LivePricesInput | undefined) => livePricesInput(input))
  .handler(({ data }) => modePriceHighlights("pvp-season", data));
