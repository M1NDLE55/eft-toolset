import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { projectPriceRows } from "@/app/lib/api/price-feed";
import { marketBucket, marketRows, marketSeries, type MarketPoint } from "@/app/lib/prices/market-history";
import { GET } from "@/app/lib/prices/history-route";
import { setPlatform } from "@/app/lib/server/platform";
import { Rubles } from "@/app/lib/currency";
import type { DataRefresher } from "@/app/lib/api/refresher";
import { EDGE_TTL, EDGE_TTL_HEADER } from "@/app/lib/server/edge-cache";
import { MarketHistoryChart, marketChartSeries } from "@/app/components/item/price-trend";
import { CARD_DEFINITIONS, type CardContext } from "@/app/components/item/cards";

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 11, 4, 12, 30);

describe("what a recording keeps", () => {
  it("each priced item's flea low, average, listings and best trader sell; nothing for unpriced items", () => {
    const rows = projectPriceRows([
      {
        id: "a",
        lastLowPrice: 1_000,
        avg24hPrice: 1_200,
        lastOfferCount: 14,
        sellToTrader: [
          { trader: "Prapor", priceRUB: 300 },
          { trader: "Therapist", priceRUB: 450 },
        ],
      },
      { id: "banned", lastLowPrice: null, avg24hPrice: 0, sellToTrader: [{ trader: "Prapor", priceRUB: 90 }] },
      { id: "unpriced", lastLowPrice: null, sellToTrader: [] },
    ]);
    expect(marketRows(rows)).toEqual([
      ["a", 1_000, 1_200, 14, 450],
      ["banned", null, null, null, 90],
    ]);
  });

  it("buckets publish times by hour", () => {
    expect(marketBucket(Date.UTC(2026, 11, 4, 9, 59, 59))).toBe(marketBucket(Date.UTC(2026, 11, 4, 9)));
    expect(marketBucket(Date.UTC(2026, 11, 4, 10))).toBe(marketBucket(Date.UTC(2026, 11, 4, 9)) + 1);
  });
});

const point = (hoursAgo: number, low: number | null, trader: number | null = 100): MarketPoint => ({
  t: NOW - hoursAgo * HOUR,
  low,
  avg24h: null,
  offers: null,
  trader,
});

describe("the chart's line", () => {
  it("is the flea low when the item was ever listed, else the best trader sell", () => {
    expect(marketSeries([point(2, null), point(1, 500)])).toEqual({ basis: "flea", points: [{ t: NOW - HOUR, p: 500 }] });
    expect(marketSeries([point(2, null, 80), point(1, null, 90)]).basis).toBe("trader");
  });

  it("keeps the range's points and ends at the page's live price", () => {
    const points = [point(40, 400), point(10, 450), point(1, 500)];
    expect(marketChartSeries(points, 24 * HOUR, NOW, { flea: 520, trader: 100 }).series).toEqual([
      { t: NOW - 10 * HOUR, p: 450 },
      { t: NOW - HOUR, p: 500 },
      { t: NOW, p: 520 },
    ]);
    expect(marketChartSeries(points, 24 * HOUR, NOW, null).series).toHaveLength(2);
  });
});

describe("GET /api/prices/history", () => {
  const asked: [string, string][] = [];
  beforeEach(() => {
    asked.length = 0;
    setPlatform({
      refresher: () =>
        ({
          prices: async () => {
            throw new Error("not used");
          },
          dataset: async () => {
            throw new Error("not used");
          },
          marketHistory: async (gameMode, item) => {
            asked.push([gameMode, item]);
            return [point(1, 500)];
          },
        }) satisfies DataRefresher,
    });
  });
  afterEach(() => setPlatform());

  it("answers from the mode's refresher, kept at the edge", async () => {
    const response = await GET(new Request("https://example.com/api/prices/history?mode=pve&item=5448ba0b4bdc2d02308b456c"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ item: "5448ba0b4bdc2d02308b456c", points: [point(1, 500)] });
    expect(asked).toEqual([["pve", "5448ba0b4bdc2d02308b456c"]]);
    expect(response.headers.get(EDGE_TTL_HEADER)).toBe(String(EDGE_TTL.marketHistory));
    expect(response.headers.get("Cache-Control")).toContain("public");
  });

  it.each(["mode=pvp&item=a", "mode=pve", "mode=pve&item=a%2Fb", "mode=pve&item=a&x=1"])("refuses ?%s", async (query) => {
    const response = await GET(new Request(`https://example.com/api/prices/history?${query}`));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(asked).toEqual([]);
  });

  it("says so, uncached, where there is no refresher", async () => {
    setPlatform();
    const response = await GET(new Request("https://example.com/api/prices/history?mode=regular&item=a"));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("the item page's price history card", () => {
  const empty = (market: CardContext["market"]) =>
    CARD_DEFINITIONS["price-history"].empty!({ item: {} as CardContext["item"], wiki: null, needs: null, market, live: { flea: 500, trader: null }, now: NOW });

  it("is shown while loading and from the second recording on", () => {
    expect(empty({ points: null, loading: true, failed: false })).toBe(false);
    expect(empty({ points: [point(1, 500)], loading: false, failed: false })).toBe(true);
    expect(empty({ points: [point(2, 450), point(1, 500)], loading: false, failed: false })).toBe(false);
    expect(empty({ points: null, loading: false, failed: true })).toBe(true);
  });
});

describe("the price history chart", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows the week by default and switches range", () => {
    const points = [point(20 * 24, 300), point(3 * 24, 400), point(2, 500)];
    act(() => root.render(<MarketHistoryChart points={points} live={{ flea: 600, trader: null }} now={NOW} />));
    const label = () => container.querySelector("svg")!.getAttribute("aria-label");
    expect(container.querySelector("[aria-pressed=true]")!.textContent).toBe("7d");
    expect(label()).toContain(`from ${Rubles.format(400)}`);
    expect(container.textContent).toContain("▲ +50.0%");

    const monthButton = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "30d")!;
    act(() => monthButton.click());
    expect(label()).toContain(`from ${Rubles.format(300)}`);
    expect(container.textContent).toContain("▲ +100.0%");
  });

  it("says when a range has too few recorded prices", () => {
    act(() => root.render(<MarketHistoryChart points={[point(30, 300)]} live={null} now={NOW} />));
    expect(container.textContent).toContain("Not enough recorded prices in this range yet.");
  });
});
