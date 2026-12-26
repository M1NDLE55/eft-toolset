import { mapConfigs } from "@/app/lib/maps/maps-config";
import { undrawnMaps } from "@/app/lib/maps/undrawn";
import { getItemCatalog } from "@/app/lib/api/tarkov-server";
import { featureLabel, UNSEEN_PAGE_ERROR_KINDS, USAGE_DATASET } from "./catalog";
import { accountTotals } from "./accounts";
import { num, runSql, type SqlConfig, type SqlRow } from "./sql";

/**
 * The admin dashboard's and the daily summary's numbers, from the usage dataset. Counts are
 * SUM(_sample_interval), which stays right when Analytics Engine samples. Unique counts are
 * count(DISTINCT) of the anonymous ids: exact while nothing is sampled, a slight undercount if it
 * ever is (see USAGE_STATS.md). Column names follow USAGE_COLUMNS in catalog.ts.
 */

export const DASHBOARD_RANGES = [7, 30, 90] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

const T = USAGE_DATASET;
const COUNT = "SUM(_sample_interval)";
const ERRORS = "sumIf(_sample_interval, blob8 != '' AND blob8 != 'ok')";
const DAY = "toStartOfInterval(timestamp, INTERVAL '1' DAY)";
/** page.error rows by kind; rows from before kinds were recorded count as "unknown". */
const ERROR_KINDS = (where: string) =>
  `SELECT blob16 AS kind, ${COUNT} AS n FROM ${T} WHERE ${where} AND blob1 = 'page.error' GROUP BY kind ORDER BY n DESC`;
/**
 * A page.error a visitor saw: every kind but the ones that record a page reloading by itself (an
 * old version's page onto the current one, or a page whose code chunk didn't download). Those are
 * listed by kind, and counted nowhere else as errors.
 */
const SEEN_PAGE_ERROR = `(blob1 = 'page.error'${UNSEEN_PAGE_ERROR_KINDS.map((kind) => ` AND blob16 != '${kind}'`).join("")})`;
const PAGE_ROWS = `(blob1 = 'page.view' OR ${SEEN_PAGE_ERROR})`;
const kindLabel = (kind: string) =>
  (UNSEEN_PAGE_ERROR_KINDS as readonly string[]).includes(kind) ? `${kind} (reloaded, not seen)` : kind || "unknown";

/**
 * Sign-in nudges by placement: how often each was shown, clicked and dismissed, and the sign-ins
 * that started from it. Rows from before layout version 3 have no placement and aren't counted.
 */
const NUDGES = (where: string) =>
  `SELECT blob17 AS placement, sumIf(_sample_interval, blob1 = 'nudge.shown') AS shown, sumIf(_sample_interval, blob1 = 'nudge.click') AS clicks, sumIf(_sample_interval, blob1 = 'nudge.dismiss') AS dismissals, sumIf(_sample_interval, blob1 = 'account.sign_in' AND blob8 = 'ok') AS sign_ins FROM ${T} WHERE ${where} AND blob17 != '' GROUP BY placement ORDER BY shown DESC`;

export interface NudgeCounts {
  placement: string;
  shown: number;
  clicks: number;
  dismissals: number;
  signIns: number;
}

function nudgeCounts(rows: SqlRow[]): NudgeCounts[] {
  return rows.map((row) => ({
    placement: String(row.placement ?? ""),
    shown: num(row.shown),
    clicks: num(row.clicks),
    dismissals: num(row.dismissals),
    signIns: num(row.sign_ins),
  }));
}

export interface Ranked {
  key: string;
  label: string;
  count: number;
  errors?: number;
}

export interface Distribution {
  signedIn: boolean;
  ids: number;
  p50: number;
  p90: number;
  max: number;
}

/** "2026-11-24 00:00:00" or an ISO string, as the SQL API returns DateTime, to YYYY-MM-DD. */
function dayOf(value: unknown) {
  return String(value ?? "").slice(0, 10);
}

interface Names {
  item(id: string): string;
  map(key: string): string;
}

async function names(): Promise<Names> {
  const maps = new Map([...mapConfigs, ...undrawnMaps].map((map) => [map.key, map.name]));
  let items = new Map<string, string>();
  try {
    items = new Map((await getItemCatalog("regular")).map(([id, name]) => [id, name]));
  } catch {
    // Ids stand in for names when the item index can't be read.
  }
  return { item: (id) => items.get(id) ?? id, map: (key) => maps.get(key) ?? key };
}

function ranked(rows: SqlRow[], key: string, label: (key: string) => string = (value) => value): Ranked[] {
  return rows.map((row) => {
    const value = String(row[key] ?? "");
    const entry: Ranked = { key: value, label: label(value), count: num(row.n) };
    if (row.errors !== undefined) entry.errors = num(row.errors);
    return entry;
  });
}

function subjects(rows: SqlRow[], lookup: Names, limit: number) {
  const byKind: Record<"weapon" | "item" | "map", Ranked[]> = { weapon: [], item: [], map: [] };
  for (const row of rows) {
    const kind = String(row.kind) as keyof typeof byKind;
    const id = String(row.id);
    if (!byKind[kind] || byKind[kind].length >= limit) continue;
    byKind[kind].push({ key: id, label: kind === "map" ? lookup.map(id) : lookup.item(id), count: num(row.n) });
  }
  return { weapons: byKind.weapon, items: byKind.item, maps: byKind.map };
}

function distributions(rows: SqlRow[]): Distribution[] {
  return rows.map((row) => ({
    signedIn: String(row.signed_in) === "1",
    ids: num(row.ids),
    p50: num(row.p50),
    p90: num(row.p90),
    max: num(row.max),
  }));
}

/** Actions per anonymous id per day (every event but page views), as quantiles across ids. */
function distributionQuery(where: string) {
  return `SELECT signed_in, count() AS ids, quantileExactWeighted(0.5)(n, w) AS p50, quantileExactWeighted(0.9)(n, w) AS p90, max(n) AS max FROM (SELECT blob12 AS id, blob14 AS signed_in, ${DAY} AS day, sumIf(_sample_interval, blob1 != 'page.view') AS n, 1 AS w FROM ${T} WHERE ${where} AND blob12 != '' GROUP BY id, signed_in, day) GROUP BY signed_in`;
}

export interface DashboardStats {
  range: DashboardRange;
  generatedAt: string;
  totals: { events: number; web: number; mcp: number; server: number };
  daily: { day: string; web: number; mcp: number; server: number }[];
  dailyActive: { day: string; visitors: number; accounts: number }[];
  weeklyActive: { week: string; visitors: number; accounts: number }[];
  actionsPerId: Distribution[];
  events: (Ranked & { feature: string })[];
  features: Ranked[];
  tools: Ranked[];
  weapons: Ranked[];
  items: Ranked[];
  maps: Ranked[];
  pages: Ranked[];
  pageErrors: Ranked[];
  pageErrorKinds: Ranked[];
  countries: Ranked[];
  nudges: NudgeCounts[];
  accounts: { total: number; capped: boolean; newByDay: { day: string; count: number }[] } | null;
}

export async function dashboardStats(config: SqlConfig, range: DashboardRange): Promise<DashboardStats> {
  const where = `timestamp > NOW() - INTERVAL '${range}' DAY`;
  const sql = (query: string) => runSql(config, query);
  const [bySourceDay, uniquesDay, uniquesWeek, perId, events, tools, subjectRows, pages, errorKinds, countries, nudges, lookup, accounts] =
    await Promise.all([
      sql(`SELECT ${DAY} AS day, blob2 AS source, ${COUNT} AS n FROM ${T} WHERE ${where} GROUP BY day, source ORDER BY day`),
      sql(`SELECT ${DAY} AS day, blob14 AS signed_in, count(DISTINCT blob12) AS ids FROM ${T} WHERE ${where} AND blob12 != '' GROUP BY day, signed_in ORDER BY day`),
      sql(`SELECT toStartOfWeek(timestamp) AS week, blob14 AS signed_in, count(DISTINCT blob13) AS ids FROM ${T} WHERE ${where} AND blob13 != '' GROUP BY week, signed_in ORDER BY week`),
      sql(distributionQuery(where)),
      sql(`SELECT blob1 AS event, blob3 AS feature, ${COUNT} AS n, ${ERRORS} AS errors FROM ${T} WHERE ${where} GROUP BY event, feature ORDER BY n DESC LIMIT 100`),
      sql(`SELECT blob4 AS tool, ${COUNT} AS n, ${ERRORS} AS errors FROM ${T} WHERE ${where} AND blob1 = 'mcp.tool_call' GROUP BY tool ORDER BY n DESC LIMIT 50`),
      sql(`SELECT blob5 AS kind, blob6 AS id, ${COUNT} AS n FROM ${T} WHERE ${where} AND blob6 != '' GROUP BY kind, id ORDER BY n DESC LIMIT 600`),
      sql(`SELECT blob1 AS event, blob15 AS route, ${COUNT} AS n FROM ${T} WHERE ${where} AND ${PAGE_ROWS} GROUP BY event, route ORDER BY n DESC LIMIT 200`),
      sql(ERROR_KINDS(where)),
      sql(`SELECT blob10 AS country, ${COUNT} AS n FROM ${T} WHERE ${where} AND blob10 != '' GROUP BY country ORDER BY n DESC LIMIT 25`),
      sql(NUDGES(where)),
      names(),
      accountTotals(),
    ]);

  const daily = new Map<string, { day: string; web: number; mcp: number; server: number }>();
  const totals = { events: 0, web: 0, mcp: 0, server: 0 };
  for (const row of bySourceDay) {
    const day = dayOf(row.day);
    const entry = daily.get(day) ?? { day, web: 0, mcp: 0, server: 0 };
    const source = String(row.source) as "web" | "mcp" | "server";
    if (source in totals) {
      entry[source] += num(row.n);
      totals[source] += num(row.n);
      totals.events += num(row.n);
    }
    daily.set(day, entry);
  }

  // Features count actions; page views have their own list.
  const featureTotals = new Map<string, number>();
  for (const row of events) {
    if (row.event !== "page.view") featureTotals.set(String(row.feature), (featureTotals.get(String(row.feature)) ?? 0) + num(row.n));
  }

  return {
    range,
    generatedAt: new Date().toISOString(),
    totals,
    daily: [...daily.values()],
    dailyActive: activeSeries(uniquesDay, "day").map(({ period, visitors, accounts }) => ({ day: period, visitors, accounts })),
    weeklyActive: activeSeries(uniquesWeek, "week").map(({ period, visitors, accounts }) => ({ week: period, visitors, accounts })),
    actionsPerId: distributions(perId),
    events: events.map((row) => ({ ...ranked([row], "event")[0], feature: String(row.feature) })),
    features: [...featureTotals].map(([key, count]) => ({ key, label: featureLabel(key), count })).sort((a, b) => b.count - a.count),
    tools: ranked(tools, "tool"),
    ...subjects(subjectRows, lookup, 20),
    pages: ranked(pages.filter((row) => row.event === "page.view"), "route"),
    pageErrors: ranked(pages.filter((row) => row.event === "page.error"), "route"),
    pageErrorKinds: ranked(errorKinds, "kind", kindLabel),
    countries: ranked(countries, "country"),
    nudges: nudgeCounts(nudges),
    accounts: accounts
      ? {
          total: accounts.total,
          capped: accounts.capped,
          newByDay: Object.entries(accounts.newByDay)
            .filter(([day]) => Date.parse(day) > Date.now() - range * 86_400_000)
            .map(([day, count]) => ({ day, count }))
            .sort((a, b) => a.day.localeCompare(b.day)),
        }
      : null,
  };
}

/** Rows of (period, signed_in, ids) as visitors (signed out) and accounts (signed in) per period. */
function activeSeries(rows: SqlRow[], key: string) {
  const series = new Map<string, { period: string; visitors: number; accounts: number }>();
  for (const row of rows) {
    const period = dayOf(row[key]);
    const entry = series.get(period) ?? { period, visitors: 0, accounts: 0 };
    if (String(row.signed_in) === "1") entry.accounts += num(row.ids);
    else entry.visitors += num(row.ids);
    series.set(period, entry);
  }
  return [...series.values()];
}

// ---- The daily summary ----

export interface SpikeCheck {
  value: number;
  /** The mean of the seven days before. */
  average7d: number;
  ratio: number | null;
  spike: boolean;
}

/** At least twice the week's average and at least SPIKE_MIN_INCREASE more, or SPIKE_MIN_INCREASE from nothing. */
const SPIKE_MIN_INCREASE = 20;

export function spikeCheck(value: number, previous: number[]): SpikeCheck {
  const average7d = previous.reduce((total, count) => total + count, 0) / 7;
  const ratio = average7d > 0 ? Math.round((value / average7d) * 100) / 100 : null;
  const spike = average7d > 0 ? value >= 2 * average7d && value - average7d >= SPIKE_MIN_INCREASE : value >= SPIKE_MIN_INCREASE;
  return { value, average7d: Math.round(average7d * 10) / 10, ratio, spike };
}

const DAY_MS = 86_400_000;

/** A YYYY-MM-DD date that exists, isn't in the future and is within the dataset's three months; else null. */
export function summaryDate(value: string | null, now = Date.now()): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const start = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== value) return null;
  if (start > now || start < now - 90 * DAY_MS) return null;
  return value;
}

function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export interface DailySummary {
  date: string;
  generatedAt: string;
  visitors: { total: number; signedOut: number; signedIn: number };
  pageViews: number;
  activeAccounts: number;
  accounts: { new: number | null; total: number | null; capped: boolean };
  events: number;
  split: { web: number; mcp: number; server: number };
  topFeatures: Ranked[];
  topPages: Ranked[];
  topTools: Ranked[];
  topWeapons: Ranked[];
  topMaps: Ranked[];
  topItems: Ranked[];
  errors: { byTool: Ranked[]; byRoute: Ranked[]; byKind: Ranked[]; total: number };
  nudges: NudgeCounts[];
  spikes: Record<"visitors" | "pageViews" | "events" | "mcpCalls" | "errors", SpikeCheck>;
}

export async function dailySummary(config: SqlConfig, date: string): Promise<DailySummary> {
  const start = Date.parse(`${date}T00:00:00Z`);
  const literal = (ms: number) => `toDateTime('${isoDay(ms)} 00:00:00')`;
  // The day itself and the seven before it, for the spike checks.
  const week = `timestamp >= ${literal(start - 7 * DAY_MS)} AND timestamp < ${literal(start + DAY_MS)}`;
  const day = `timestamp >= ${literal(start)} AND timestamp < ${literal(start + DAY_MS)}`;
  const sql = (query: string) => runSql(config, query);
  const [perDay, uniques, tools, subjectRows, pages, errorKinds, nudges, lookup, accounts] = await Promise.all([
    sql(`SELECT ${DAY} AS day, blob1 AS event, blob2 AS source, blob3 AS feature, ${COUNT} AS n, ${ERRORS} AS errors, sumIf(_sample_interval, ${SEEN_PAGE_ERROR}) AS page_errors FROM ${T} WHERE ${week} GROUP BY day, event, source, feature`),
    sql(`SELECT ${DAY} AS day, blob14 AS signed_in, count(DISTINCT blob12) AS ids FROM ${T} WHERE ${week} AND blob12 != '' GROUP BY day, signed_in`),
    sql(`SELECT blob4 AS tool, ${COUNT} AS n, ${ERRORS} AS errors FROM ${T} WHERE ${day} AND blob1 = 'mcp.tool_call' GROUP BY tool ORDER BY n DESC LIMIT 50`),
    sql(`SELECT blob5 AS kind, blob6 AS id, ${COUNT} AS n FROM ${T} WHERE ${day} AND blob6 != '' GROUP BY kind, id ORDER BY n DESC LIMIT 300`),
    sql(`SELECT blob1 AS event, blob15 AS route, ${COUNT} AS n FROM ${T} WHERE ${day} AND ${PAGE_ROWS} GROUP BY event, route ORDER BY n DESC LIMIT 100`),
    sql(ERROR_KINDS(day)),
    sql(NUDGES(day)),
    names(),
    accountTotals(),
  ]);

  const days = Array.from({ length: 8 }, (_, index) => isoDay(start - (7 - index) * DAY_MS));
  const series = (pick: (row: SqlRow) => number) => {
    const byDay = new Map(days.map((entry) => [entry, 0]));
    for (const row of perDay) {
      const key = dayOf(row.day);
      if (byDay.has(key)) byDay.set(key, byDay.get(key)! + pick(row));
    }
    return days.map((entry) => byDay.get(entry)!);
  };
  const events = series((row) => num(row.n));
  const pageViews = series((row) => (row.event === "page.view" ? num(row.n) : 0));
  const mcpCalls = series((row) => (row.event === "mcp.tool_call" ? num(row.n) : 0));
  const errors = series((row) => num(row.errors) + num(row.page_errors));
  const visitorsSeries = days.map((entry) =>
    uniques.filter((row) => dayOf(row.day) === entry).reduce((total, row) => total + num(row.ids), 0)
  );
  const todayUniques = uniques.filter((row) => dayOf(row.day) === date);
  const signedIn = todayUniques.filter((row) => String(row.signed_in) === "1").reduce((total, row) => total + num(row.ids), 0);
  const signedOut = todayUniques.filter((row) => String(row.signed_in) !== "1").reduce((total, row) => total + num(row.ids), 0);

  const split = { web: 0, mcp: 0, server: 0 };
  const features = new Map<string, number>();
  for (const row of perDay) {
    if (dayOf(row.day) !== date) continue;
    const source = String(row.source) as keyof typeof split;
    if (source in split) split[source] += num(row.n);
    if (row.event !== "page.view") features.set(String(row.feature), (features.get(String(row.feature)) ?? 0) + num(row.n));
  }
  const top = subjects(subjectRows, lookup, 10);
  const check = (values: number[]) => spikeCheck(values[7], values.slice(0, 7));
  const toolRows = ranked(tools, "tool");

  return {
    date,
    generatedAt: new Date().toISOString(),
    visitors: { total: signedIn + signedOut, signedOut, signedIn },
    pageViews: pageViews[7],
    activeAccounts: signedIn,
    accounts: {
      new: accounts ? (accounts.newByDay[date] ?? 0) : null,
      total: accounts ? accounts.total : null,
      capped: accounts?.capped ?? false,
    },
    events: events[7],
    split,
    topFeatures: [...features].map(([key, count]) => ({ key, label: featureLabel(key), count })).sort((a, b) => b.count - a.count).slice(0, 10),
    topPages: ranked(pages.filter((row) => row.event === "page.view"), "route").slice(0, 10),
    topTools: toolRows.slice(0, 10),
    topWeapons: top.weapons,
    topMaps: top.maps,
    topItems: top.items,
    errors: {
      byTool: toolRows.filter((row) => (row.errors ?? 0) > 0).map(({ key, label, errors }) => ({ key, label, count: errors ?? 0 })),
      byRoute: ranked(pages.filter((row) => row.event === "page.error"), "route"),
      byKind: ranked(errorKinds, "kind", kindLabel),
      total: errors[7],
    },
    nudges: nudgeCounts(nudges),
    spikes: {
      visitors: check(visitorsSeries),
      pageViews: check(pageViews),
      events: check(events),
      mcpCalls: check(mcpCalls),
      errors: check(errors),
    },
  };
}
