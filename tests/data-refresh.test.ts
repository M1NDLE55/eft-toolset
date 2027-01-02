// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedSockets, durableEnv } from "./helpers/durable-env";
import { PRICE_FEED_FORMAT, clearPriceFeedCache, projectPriceRows, type PricedItem } from "@/app/lib/api/price-feed";
import { priceFeedStoreKey, type DataRefresher } from "@/app/lib/api/refresher";
import { DEFAULT_SCHEDULE_CONFIG } from "@/app/lib/api/refresh-schedule";
import { setPlatform } from "@/app/lib/server/platform";
import {
  clearTarkovResourceCache,
  getGroupItems,
  getItemDetail,
  runTarkovRead,
  settleTarkovRefreshes,
  type PriceSourceInfo,
} from "@/app/lib/api/tarkov-server";
import { PRICE_SOCKET_EXPIRED, type PriceUpdate } from "@/app/lib/prices/live-protocol";
import { PRICE_SOCKET_TTL_MS } from "@/app/lib/durable/data-refresh-do";
import { CURRENT_SEASON } from "@/app/lib/prices/seasonal-market";
import { MARKET_HISTORY_FLOOR_MS, MARKET_HISTORY_WINDOW_MS } from "@/app/lib/prices/market-history";
import { createTarkovFixtures } from "./fixtures/tarkov";
import { writeTarkovSnapshot } from "./fixtures/tarkov-snapshot";
import { setTarkovSnapshotDirForTests } from "@/app/lib/api/tarkov-snapshot";
import { rm } from "node:fs/promises";
import { validateResourceData } from "@/app/lib/api/tarkov-validate";

// The shape checks, still run, but counted.
vi.mock("@/app/lib/api/tarkov-validate", async (original) => {
  const actual = await original<typeof import("@/app/lib/api/tarkov-validate")>();
  return { ...actual, validateResourceData: vi.fn(actual.validateResourceData) };
});

// The refresher (DataRefreshDO): the only caller of tarkov.dev for prices and the shared datasets.
// It checks only when a check is due, shares one check among every caller, writes KV only when
// something changed, and pushes the price version to open pages.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
type Fixtures = Record<string, any>;

let durable: ReturnType<typeof durableEnv>;
let fixtures: Fixtures;
/** tarkov.dev's current items file: its number and when it was published. */
let items: { version: number; publishedAt: number };
let upstreamDown: boolean;
let upstream: { path: string; conditional: boolean; status: number }[];
/** The other datasets' versions upstream (1 = the deployment snapshot's). */
let datasetVersions: Record<string, number>;
let snapshotDir: string;

const itemsChecks = (gameMode = "regular") => upstream.filter((request) => request.path === `/${gameMode}/items`);
const datasetChecks = (resource: string) => upstream.filter((request) => request.path.endsWith(`/${resource}`));
const pricePuts = (gameMode = "regular") => durable.kv.puts.filter((key) => key === priceFeedStoreKey(gameMode as "regular", PRICE_FEED_FORMAT));
const service = (gameMode = "regular") => durable.DATA_REFRESH.getByName(gameMode) as unknown as DataRefresher;
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** tarkov.dev publishes a new items file now, with every price changed. */
function publishItems() {
  items = { version: items.version + 1, publishedAt: Math.floor(Date.now() / 1000) * 1000 };
  for (const item of Object.values<any>(fixtures.items.data.items)) if (typeof item.lastLowPrice === "number") item.lastLowPrice += 1;
}

/** A new isolate: nothing in memory, so it starts from KV and the refresher. */
function newIsolate() {
  clearTarkovResourceCache();
  clearPriceFeedCache();
}

async function read<T>(work: () => Promise<T>) {
  let price: PriceSourceInfo | undefined;
  const data = await runTarkovRead(work, { maxStaleMs: Number.POSITIVE_INFINITY, onPriceSource: (info) => (price = info) });
  return { data, price };
}

const rifle = () => getGroupItems("regular", ["Test Rifle"]).then(([item]) => item);

function openSocket(gameMode = "regular") {
  const before = acceptedSockets.length;
  return durable.DATA_REFRESH.raw(gameMode)
    .fetch(new Request(`https://refresher.internal/live?mode=${gameMode}`, { headers: { Upgrade: "websocket" } }))
    .then((response) => {
      expect(response.status).toBe(101);
      return acceptedSockets[before];
    });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 26, 8, 0, 30));
  clearTarkovResourceCache();
  clearPriceFeedCache();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  durable = durableEnv();
  fixtures = createTarkovFixtures();
  items = { version: 1, publishedAt: Date.UTC(2026, 10, 26, 8, 0, 23) };
  upstreamDown = false;
  upstream = [];
  datasetVersions = {};
  // Instances start from a day-old deployment snapshot, as in production.
  snapshotDir = await writeTarkovSnapshot(fixtures, 26 * HOUR);
  setPlatform({
    sharedStore: {
      get: async (key: string) => durable.kv.values.get(key) ?? null,
      put: async (key: string, value: string) => void durable.kv.values.set(key, value),
    },
    refresher: (gameMode) => service(gameMode),
    durable: durable.env,
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const resource = url.pathname.split("/").pop()!;
    const conditional = "If-None-Match" in headers || "If-Modified-Since" in headers;
    const record = (status: number) => upstream.push({ path: url.pathname, conditional, status });
    if (upstreamDown) {
      record(502);
      return new Response("bad gateway", { status: 502 });
    }
    const etag = `"${resource}-${resource === "items" ? items.version : (datasetVersions[resource] ?? 1)}"`;
    const lastModified = new Date(resource === "items" ? items.publishedAt : Date.UTC(2026, 10, 25)).toUTCString();
    const common = { ETag: etag, "Last-Modified": lastModified, Date: new Date().toUTCString() };
    if (headers["If-None-Match"] === etag) {
      record(304);
      return new Response(null, { status: 304, headers: common });
    }
    record(200);
    return new Response(JSON.stringify(fixtures[resource]), { status: 200, headers: common });
  });
});

afterEach(async () => {
  await settleTarkovRefreshes();
  setPlatform();
  setTarkovSnapshotDirForTests(null);
  await rm(snapshotDir, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the refresher's price checks", () => {
  it("make one upstream request for many callers at once, and none until the next change is due", async () => {
    const answers = await Promise.all(Array.from({ length: 25 }, () => service().prices("regular", null)));
    expect(itemsChecks()).toHaveLength(1);
    expect(new Set(answers.map((answer) => answer.version)).size).toBe(1);
    expect(answers.every((answer) => typeof answer.body === "string")).toBe(true);
    // Predicted: the change after 08:00:23 is due at 08:10:23, checked a margin later.
    // (Within a second: tarkov.dev's Date header has whole seconds.)
    expect(Math.abs(answers[0].nextCheckAt - (Date.UTC(2026, 10, 26, 8, 10, 23) + DEFAULT_SCHEDULE_CONFIG.marginMs))).toBeLessThanOrEqual(1_000);

    later(5 * MINUTE);
    const early = await Promise.all(Array.from({ length: 25 }, () => service().prices("regular", answers[0].version)));
    expect(itemsChecks()).toHaveLength(1);
    // Callers holding the current version get no body.
    expect(early.every((answer) => answer.body === undefined)).toBe(true);
  });

  it("write the feed to KV only when tarkov.dev publishes new prices; a 304 writes nothing", async () => {
    const first = await service().prices("regular", null);
    expect(pricePuts()).toHaveLength(1);

    vi.setSystemTime(first.nextCheckAt);
    const unchanged = await service().prices("regular", first.version);
    expect(itemsChecks().map((check) => check.status)).toEqual([200, 304]);
    expect(unchanged.version).toBe(first.version);
    expect(unchanged.confirmedAt).toBe(first.nextCheckAt);
    expect(pricePuts()).toHaveLength(1);

    vi.setSystemTime(unchanged.nextCheckAt);
    publishItems();
    const changed = await service().prices("regular", first.version);
    expect(changed.version).toBeGreaterThan(first.version!);
    expect(JSON.parse(changed.body!).data.version).toBe(changed.version);
    expect(pricePuts()).toHaveLength(2);
  });

  it("back off after a 304 at the predicted time, rather than check on every request", async () => {
    const first = await service().prices("regular", null);
    for (let second = 0; second < 5 * 60; second += 5) {
      vi.setSystemTime(first.nextCheckAt + second * 1000);
      await service().prices("regular", first.version);
    }
    // 304s at +0, +1, +3 minutes: not one per request.
    expect(itemsChecks().filter((check) => check.status === 304).length).toBeLessThanOrEqual(3);
  });

  it("ignore an items file older than the one held (a lagging cache upstream)", async () => {
    const first = await service().prices("regular", null);
    vi.setSystemTime(first.nextCheckAt);
    items = { version: 7, publishedAt: items.publishedAt - 10 * MINUTE };
    const answer = await service().prices("regular", first.version);
    expect(answer.version).toBe(first.version);
    expect(pricePuts()).toHaveLength(1);
  });

  it("keep the old prices, marked stale, when tarkov.dev fails, and try again after a backoff", async () => {
    const first = await service().prices("regular", null);
    vi.setSystemTime(first.nextCheckAt);
    upstreamDown = true;
    const failed = await service().prices("regular", first.version);
    expect(failed).toMatchObject({ version: first.version, stale: true });
    expect(failed.nextCheckAt).toBeGreaterThan(Date.now());
    const requests = upstream.length;
    await service().prices("regular", first.version);
    expect(upstream.length).toBe(requests);
  });

  it("keep their schedule and serve the feed from KV after the object is evicted", async () => {
    const first = await service().prices("regular", null);
    durable.DATA_REFRESH.restart("regular");
    const answer = await service().prices("regular", null);
    expect(itemsChecks()).toHaveLength(1);
    expect(answer).toMatchObject({ version: first.version, nextCheckAt: first.nextCheckAt });
    expect(answer.body).toBe(first.body);
  });

  it("fetch the file afresh if the feed body was lost", async () => {
    const first = await service().prices("regular", null);
    durable.DATA_REFRESH.restart("regular");
    durable.kv.values.clear();
    const answer = await service().prices("regular", null);
    expect(itemsChecks().map((check) => check.conditional)).toEqual([false, false]);
    expect(answer.version).toBeGreaterThan(first.version!);
    expect(answer.body).toBeDefined();
  });

  it("rebuild a feed an earlier deploy wrote in an older format rather than keep serving it on a 304", async () => {
    // Format 2 kept seasonal flea prices from the season before; this deploy's rows leave them out.
    fixtures.items.data.items.weapon.lastScan = "2026-12-07T11:58:05.000Z";
    await rm(snapshotDir, { recursive: true, force: true });
    snapshotDir = await writeTarkovSnapshot(fixtures, 26 * HOUR, { mode: "pvp-season" });
    const first = await service("pvp-season").prices("pvp-season", null);
    const written = JSON.parse(first.body!).data;
    const olderFormat = { ...written, format: 2, ...projectPriceRows(Object.values((createTarkovFixtures() as Fixtures).items.data.items) as PricedItem[]) };
    durable.kv.values.clear();
    durable.kv.values.set(priceFeedStoreKey("pvp-season", 2), JSON.stringify({ data: olderFormat }));
    durable.DATA_REFRESH.restart("pvp-season");
    newIsolate();

    const [rifle] = (await read(() => getGroupItems("pvp-season", ["Test Rifle"]))).data;
    expect(rifle.sellFor.filter((offer) => offer.vendor.name === "Flea Market")).toEqual([]);
    expect(rifle.sellFor).toContainEqual(expect.objectContaining({ priceRUB: 20_000 }));
    expect(itemsChecks("pvp-season").map((check) => check.conditional)).toEqual([false, false]);
  });

  it("take turns between the modes, so one isolate never holds two items files at once", async () => {
    let downloading = 0;
    let most = 0;
    const answer = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      if (!String(input).endsWith("/items")) return answer(input, init);
      downloading += 1;
      most = Math.max(most, downloading);
      await new Promise((resolve) => setTimeout(resolve, 5));
      try {
        return await answer(input, init);
      } finally {
        downloading -= 1;
      }
    });
    await Promise.all([service("regular").prices("regular", null), service("pve").prices("pve", null)]);
    expect(itemsChecks("regular")).toHaveLength(1);
    expect(itemsChecks("pve")).toHaveLength(1);
    expect(most).toBe(1);
  });

  it("keep PVP and PVE apart", async () => {
    await service("regular").prices("regular", null);
    await service("pve").prices("pve", null);
    expect(itemsChecks("regular")).toHaveLength(1);
    expect(itemsChecks("pve")).toHaveLength(1);
    await expect(service("regular").prices("pve", null)).rejects.toThrow(/serves regular/);
  });

  it("make no requests at all without callers", async () => {
    await service().prices("regular", null);
    later(6 * HOUR);
    await durable.runAlarms();
    expect(upstream).toHaveLength(1);
  });
});

describe("instances reading prices through the refresher", () => {
  it("serve a due copy at once and pick up the new prices in the background", async () => {
    const cold = await read(rifle);
    expect(cold.price).toMatchObject({ source: "feed" });
    const before = cold.data.sellFor.at(-1)?.priceRUB;

    vi.setSystemTime(Date.UTC(2026, 10, 26, 8, 12));
    publishItems();
    const due = await read(rifle);
    // The old prices, at once.
    expect(due.data.sellFor.at(-1)?.priceRUB).toBe(before);
    await settleTarkovRefreshes();
    const fresh = await read(rifle);
    expect(fresh.data.sellFor.at(-1)?.priceRUB).toBe(before! + 1);
    expect(fresh.price!.version).toBeGreaterThan(cold.price!.version!);
  });

  it("let many isolates share the one check, and start a new isolate from KV without asking", async () => {
    await read(rifle);
    expect(itemsChecks()).toHaveLength(1);
    for (let isolate = 0; isolate < 10; isolate += 1) {
      newIsolate();
      expect((await read(rifle)).price).toMatchObject({ source: "feed" });
    }
    // Ten new isolates, no new checks: they read the feed from KV and its prediction isn't due.
    expect(itemsChecks()).toHaveLength(1);

    vi.setSystemTime(Date.UTC(2026, 10, 26, 8, 11, 30));
    publishItems();
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        newIsolate();
        await read(rifle);
      })
    );
    await settleTarkovRefreshes();
    expect(itemsChecks()).toHaveLength(2);
  });

  it("never download the items file for prices", async () => {
    await read(rifle);
    newIsolate();
    await read(rifle);
    // The refresher's one request: the isolates take static data from the deployment snapshot.
    expect(itemsChecks()).toHaveLength(1);
  });

  it("refetch for the version a pushed page asks for", async () => {
    const cold = await read(rifle);
    vi.setSystemTime(Date.UTC(2026, 10, 26, 8, 11, 30));
    publishItems();
    // Another isolate's request made the refresher check and push the new version…
    const pushed = await service().prices("regular", null);
    // …and this one, asked for it by a page, gets it before answering.
    let price: PriceSourceInfo | undefined;
    await runTarkovRead(rifle, { minPricesVersion: { gameMode: "regular", version: pushed.version! }, onPriceSource: (info) => (price = info) });
    expect(price!.version).toBe(pushed.version);
    expect(price!.version).toBeGreaterThan(cold.price!.version!);
  });
});

describe("the live price push", () => {
  it("tells a page the current version when it connects, then when a check starts and ends", async () => {
    const first = await service().prices("regular", null);
    const socket = await openSocket();
    expect(socket.last<PriceUpdate>()).toMatchObject({ type: "prices", version: first.version, checking: false });

    vi.setSystemTime(first.nextCheckAt);
    publishItems();
    await service().prices("regular", first.version);
    const messages = socket.messages<PriceUpdate>();
    expect(messages.at(-2)).toMatchObject({ checking: true, version: first.version });
    expect(messages.at(-1)!.checking).toBe(false);
    expect(messages.at(-1)!.version).toBeGreaterThan(first.version!);
  });

  it("checks on connect when a check is due, for edge-cached pages that never asked", async () => {
    const first = await service().prices("regular", null);
    vi.setSystemTime(first.nextCheckAt);
    publishItems();
    const socket = await openSocket();
    await vi.waitFor(() => expect(socket.last<PriceUpdate>()!.version).toBeGreaterThan(first.version!));
    expect(itemsChecks()).toHaveLength(2);
  });

  it("keeps an alarm for the next change only while pages are open, and otherwise only the daily one", async () => {
    const first = await service().prices("regular", null);
    const socket = await openSocket();
    const state = durable.DATA_REFRESH.state("regular")!;
    expect(state.alarm).toBe(first.nextCheckAt);

    vi.setSystemTime(first.nextCheckAt);
    publishItems();
    await durable.runAlarms(first.nextCheckAt);
    expect(itemsChecks()).toHaveLength(2);
    expect(socket.last<PriceUpdate>()!.version).toBeGreaterThan(first.version!);

    // The page goes: the next alarm finds nobody and checks nothing, and sets only the daily check's.
    socket.close();
    vi.setSystemTime(state.alarm!);
    await durable.runAlarms(state.alarm!);
    expect(itemsChecks()).toHaveLength(2);
    expect(state.alarm).toBe(first.nextCheckAt + MARKET_HISTORY_FLOOR_MS);
  });
});

describe("live price sockets expire", () => {
  it("after 30 minutes the refresher closes a socket itself and stops counting it as demand", async () => {
    const first = await service().prices("regular", null);
    const socket = await openSocket();
    expect(socket.last<PriceUpdate>()!.liveForMs).toBe(PRICE_SOCKET_TTL_MS);
    const state = durable.DATA_REFRESH.state("regular")!;

    // A client that ignores its own timer: the alarms keep checking for it only until its time is up.
    let now = first.nextCheckAt;
    while (state.alarm !== null && state.alarm - Date.now() < 3 * HOUR) {
      now = state.alarm;
      vi.setSystemTime(now);
      publishItems();
      await durable.runAlarms(now);
    }
    const opened = Date.UTC(2026, 10, 26, 8, 0, 30);
    expect(socket.closed).toEqual({ code: PRICE_SOCKET_EXPIRED, reason: expect.stringContaining("idle") });
    // Only the daily check's alarm is left: a day after the last check.
    expect(state.alarm! - Date.now()).toBeGreaterThan(MARKET_HISTORY_FLOOR_MS - PRICE_SOCKET_TTL_MS - MINUTE);
    // Every check the alarm made fell within the socket's 30 minutes; then none.
    const checksAfter = upstream.filter((request) => request.path === "/regular/items").length;
    vi.setSystemTime(Date.now() + 3 * HOUR);
    await durable.runAlarms();
    expect(upstream.filter((request) => request.path === "/regular/items")).toHaveLength(checksAfter);
    expect(checksAfter).toBeLessThanOrEqual(1 + Math.ceil(PRICE_SOCKET_TTL_MS / (10 * MINUTE)));
    expect(now - opened).toBeLessThanOrEqual(PRICE_SOCKET_TTL_MS + 1_000);
  });

  it("don't count once expired, even before the alarm closes them: no pushes, no alarm but the daily one", async () => {
    const first = await service().prices("regular", null);
    const socket = await openSocket();
    vi.setSystemTime(Date.now() + PRICE_SOCKET_TTL_MS + 1);
    publishItems();
    const sent = socket.sent.length;
    // A request still checks on demand, but the expired page isn't told, and no alarm is kept for it.
    await service().prices("regular", first.version);
    expect(socket.sent).toHaveLength(sent);
    expect(socket.closed?.code).toBe(PRICE_SOCKET_EXPIRED);
    expect(durable.DATA_REFRESH.state("regular")!.alarm).toBe(Date.now() + MARKET_HISTORY_FLOOR_MS);
  });

  it("start a new 30 minutes when the page opens another socket", async () => {
    await service().prices("regular", null);
    const first = await openSocket();
    vi.setSystemTime(Date.now() + 20 * MINUTE);
    const second = await openSocket();
    vi.setSystemTime(Date.now() + 15 * MINUTE);
    await durable.runAlarms();
    expect(first.closed?.code).toBe(PRICE_SOCKET_EXPIRED);
    expect(second.closed).toBeNull();
    expect(durable.DATA_REFRESH.state("regular")!.alarm).toBeLessThan(Date.now() + HOUR);
  });
});

describe("the market history", () => {
  /** An item the fixtures give a flea price. */
  const pricedItem = () => Object.entries<any>(fixtures.items.data.items).find(([, item]) => typeof item.lastLowPrice === "number")!;
  const history = (gameMode = "regular") => service(gameMode).marketHistory(gameMode as "regular", pricedItem()[0]);
  /** tarkov.dev publishes new prices at `at`, and a visitor's request then checks them. */
  async function publishAndAsk(at: number) {
    vi.setSystemTime(at);
    publishItems();
    return service().prices("regular", null);
  }

  it("records the first new prices in each hour, from the checks visitors' requests cause", async () => {
    const first = await service().prices("regular", null);
    const [, item] = pricedItem();
    let points = await history();
    expect(points).toEqual([{ t: Date.UTC(2026, 10, 26, 8), low: item.lastLowPrice, avg24h: item.avg24hPrice, offers: item.lastOfferCount ?? null, trader: expect.any(Number), currency: "RUB" }]);

    // New prices later in the same hour change nothing recorded.
    await publishAndAsk(first.nextCheckAt);
    expect(itemsChecks()).toHaveLength(2);
    expect(await history()).toEqual(points);

    // The next hour's first new prices are a second recording.
    await publishAndAsk(Date.UTC(2026, 10, 26, 9, 1, 30));
    points = await history();
    expect(points.map((point) => point.t)).toEqual([Date.UTC(2026, 10, 26, 8), Date.UTC(2026, 10, 26, 9)]);
    expect(points[1].low).toBe(item.lastLowPrice);
    expect(points[1].low).toBeGreaterThan(points[0].low!);
  });

  it("records what the flea prices are in, from the data rather than the mode", async () => {
    fixtures.items.data.fleaMarket.allowedCurrencies = ["EUR"];
    const [, item] = pricedItem();
    expect(await service().prices("regular", null)).toBeTruthy();
    expect(await history()).toEqual([expect.objectContaining({ low: item.lastLowPrice, currency: "EUR" })]);
    // A list of currencies that can't be read records no flea prices, only the trader's.
    fixtures.items.data.fleaMarket.allowedCurrencies = ["EUR", "USD"];
    await publishAndAsk(Date.UTC(2026, 10, 26, 9, 1, 30));
    const points = await history();
    expect(points[1]).toMatchObject({ low: null, avg24h: null, offers: null, trader: expect.any(Number) });
    expect(points[1].currency).toBeUndefined();
  });

  it("is kept for 30 days", async () => {
    await service().prices("regular", null);
    await publishAndAsk(Date.UTC(2026, 10, 27, 8, 1, 30));
    expect(await history()).toHaveLength(2);

    await publishAndAsk(Date.UTC(2026, 10, 26, 9) + MARKET_HISTORY_WINDOW_MS + 30 * MINUTE);
    const points = await history();
    expect(points.map((point) => new Date(point.t).toISOString())).toEqual(["2026-11-27T08:00:00.000Z", "2026-12-26T09:00:00.000Z"]);
    // Deleted, not only left out of reads.
    const rows = durable.DATA_REFRESH.state("regular")!.db.sql.exec<{ n: number }>("SELECT COUNT(DISTINCT bucket) AS n FROM market_history").one();
    expect(rows.n).toBe(2);
  });

  it("gains a recording every day with nobody asking: the alarm checks a day after the last check", async () => {
    await service().prices("regular", null);
    const state = durable.DATA_REFRESH.state("regular")!;
    const floor = Date.now() + MARKET_HISTORY_FLOOR_MS;
    expect(state.alarm).toBe(floor);

    // Quiet for a day: tarkov.dev keeps publishing, nobody asks.
    vi.setSystemTime(floor);
    publishItems();
    await durable.runAlarms(floor);
    expect(itemsChecks()).toHaveLength(2);
    expect((await history()).map((point) => point.t)).toEqual([Date.UTC(2026, 10, 26, 8), Date.UTC(2026, 10, 27, 8)]);
    expect(state.alarm).toBe(floor + MARKET_HISTORY_FLOOR_MS);
  });

  it("retries the daily check after the usual backoff when tarkov.dev is down", async () => {
    await service().prices("regular", null);
    const state = durable.DATA_REFRESH.state("regular")!;
    const floor = state.alarm!;
    upstreamDown = true;
    vi.setSystemTime(floor);
    await durable.runAlarms(floor);
    expect(itemsChecks().at(-1)!.status).toBe(502);
    expect(state.alarm).toBeGreaterThan(floor);
    expect(state.alarm).toBeLessThanOrEqual(floor + 10 * MINUTE);

    upstreamDown = false;
    publishItems();
    vi.setSystemTime(state.alarm!);
    await durable.runAlarms(state.alarm!);
    expect(await history()).toHaveLength(2);
  });

  it("reads only the current season's recordings in Seasonal, without deleting the older ones", async () => {
    const opened = CURRENT_SEASON.marketOpenedAt;
    const times = [opened - 24 * 60 * MINUTE, opened - 30 * MINUTE, opened + MINUTE, opened + 24 * 60 * MINUTE];
    for (const gameMode of ["pvp-season", "regular", "pve"] as const) {
      for (const at of times) {
        vi.setSystemTime(at);
        publishItems();
        await service(gameMode).prices(gameMode, null);
      }
      const all = times.map((at) => Math.floor(at / (60 * MINUTE)) * 60 * MINUTE);
      const read = (await history(gameMode)).map((point) => point.t);
      expect(read, gameMode).toEqual(gameMode === "pvp-season" ? all.slice(2) : all);
      const stored = durable.DATA_REFRESH.state(gameMode)!.db.sql.exec<{ n: number }>("SELECT COUNT(DISTINCT bucket) AS n FROM market_history").one();
      expect(stored.n, gameMode).toBe(times.length);
      vi.setSystemTime(Date.UTC(2026, 10, 26, 8, 0, 30));
    }
  });

  it("is kept per game mode", async () => {
    await service().prices("regular", null);
    expect(await history()).toHaveLength(1);
    expect(await history("pve")).toEqual([]);
  });
});

describe("the refresher's shared datasets", () => {
  it("are checked with tarkov.dev at most hourly, written to KV only when they change, and shared by every isolate", async () => {
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    expect(datasetChecks("crafts")).toHaveLength(1);
    const bodies = () => durable.kv.puts.filter((key) => key.includes("/crafts:body:")).length;
    expect(bodies()).toBe(1);

    for (let isolate = 0; isolate < 5; isolate += 1) {
      newIsolate();
      await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    }
    expect(datasetChecks("crafts")).toHaveLength(1);

    later(59 * MINUTE);
    newIsolate();
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    expect(datasetChecks("crafts")).toHaveLength(1);

    later(2 * MINUTE);
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    await settleTarkovRefreshes();
    expect(datasetChecks("crafts").map((check) => check.status)).toEqual([200, 304]);
    expect(bodies()).toBe(1);
    // No metadata records: only bodies, and the price feed.
    expect(durable.kv.puts.some((key) => key.endsWith(":meta"))).toBe(false);
  });

  it("write a body again when an isolate finds it missing", async () => {
    datasetVersions.crafts = 2;
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    for (const key of [...durable.kv.values.keys()]) if (key.includes("/crafts:body:")) durable.kv.values.delete(key);
    newIsolate();
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    expect(datasetChecks("crafts").map((check) => check.conditional)).toEqual([false, false]);
    expect([...durable.kv.values.keys()].some((key) => key.includes("/crafts:body:"))).toBe(true);
  });

  it("are ignored when the body fails validation: the isolate asks tarkov.dev itself", async () => {
    datasetVersions.crafts = 2;
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    for (const key of [...durable.kv.values.keys()]) if (key.includes("/crafts:body:")) durable.kv.values.set(key, JSON.stringify({ data: "not crafts" }));
    newIsolate();
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    // The refresher's check, its rewrite (which the corrupt copy prompted), and the isolate's own request.
    expect(datasetChecks("crafts").length).toBeGreaterThanOrEqual(2);
    expect(datasetChecks("crafts").at(-1)!.status).toBe(200);
  });

  it("are stamped with the checks they passed, which isolates built with the same checks don't run again", async () => {
    // A deployment snapshot checked at build time, by this build's checks.
    await rm(snapshotDir, { recursive: true, force: true });
    snapshotDir = await writeTarkovSnapshot(fixtures, 26 * HOUR, { validated: "this-build" });
    vi.stubEnv("EFT_VALIDATION_STAMP", "this-build");
    datasetVersions.crafts = 2;
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    const body = [...durable.kv.values].find(([key]) => key.includes("/crafts:body:"))![1];
    expect(JSON.parse(body).eftValidated).toBe("this-build");

    const checks = () => vi.mocked(validateResourceData).mock.calls.filter(([resource]) => resource === "crafts").length;
    newIsolate();
    let before = checks();
    const { data } = await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    // Neither the snapshot copy nor the refresher's copy is checked again.
    expect(checks()).toBe(before);
    expect(data?.craftsUsing).toBeDefined();

    // A build with other checks runs them on both.
    vi.stubEnv("EFT_VALIDATION_STAMP", "next-build");
    newIsolate();
    before = checks();
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    expect(checks()).toBe(before + 2);
    vi.unstubAllEnvs();
  });

  it("make the isolates back off while tarkov.dev fails, serving their copies", async () => {
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    later(61 * MINUTE);
    upstreamDown = true;
    await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    await settleTarkovRefreshes();
    const failed = datasetChecks("crafts").length;
    for (let index = 0; index < 5; index += 1) await read(() => getItemDetail("regular", { name: "Test Rifle" }));
    await settleTarkovRefreshes();
    expect(datasetChecks("crafts").length).toBe(failed);
  });
});
