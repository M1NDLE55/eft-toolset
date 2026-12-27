/**
 * The usage-stats event catalogue: every event the site records, what it may carry, and how it is
 * laid out in Workers Analytics Engine. USAGE_STATS.md describes each event for people.
 *
 * Anonymous by construction: an event is a name plus a few fields from closed lists (game mode,
 * outcome, duration bucket, MCP tool name, route pattern, page error kind, sign-in nudge placement) and at most one game id (a weapon, item or
 * map). There is no field for a user id, IP address, cookie, free text or a raw URL, so none can be
 * recorded. The server adds a daily and a weekly anonymous id (identity.ts): a keyed hash whose key
 * is deleted when the day or week ends, so it can't be traced back to anyone afterwards.
 *
 * Imported by the browser (track.ts) as well as the server, so it imports nothing heavy.
 */

/** Where an event comes from: the website (a beacon), an AI agent over MCP, or the server itself. */
export type UsageSource = "web" | "mcp" | "server";

/** The game objects an event may name, by id: tarkov.dev item ids for weapons and items, map keys for maps. */
export type SubjectKind = "weapon" | "item" | "map";

export interface UsageEventSpec {
  feature: string;
  source: UsageSource;
  /** The kind of game id the event may carry, if any ("any" for MCP tools, which name all three). */
  subject?: SubjectKind | "any";
  /** Whether it may carry the game mode, an outcome and a duration bucket. */
  gameMode?: boolean;
  outcome?: boolean;
  duration?: boolean;
  /** Only mcp.tool_call: the tool's name. */
  tool?: boolean;
  /** Whether it carries the page's route pattern (USAGE_ROUTES), never the URL. */
  route?: boolean;
  /** Only page.error: what kind of failure it was (PAGE_ERROR_KINDS), never the error's text. */
  errorKind?: boolean;
  /** Only the nudge events and account.sign_in: which sign-in nudge it was (NUDGE_PLACEMENTS). */
  placement?: boolean;
}

export const USAGE_EVENTS = {
  // AI agents (MCP), recorded by the server for every tool call.
  "mcp.tool_call": { feature: "mcp", source: "mcp", tool: true, subject: "any", gameMode: true, outcome: true, duration: true },

  // Server-side actions.
  // The placement is the sign-in nudge the visitor came from, sealed in the sign-in state; none for a plain sign-in.
  "account.sign_in": { feature: "account", source: "server", outcome: true, placement: true },
  "account.delete": { feature: "account", source: "server", outcome: true },

  // Sharing, recorded by the server when a website request succeeds. The same actions over MCP are
  // counted as mcp.tool_call under the tool's name instead, so they aren't counted twice.
  "link.create": { feature: "sharing", source: "server" },
  "link.copy": { feature: "sharing", source: "server" },
  "link.join": { feature: "sharing", source: "server" },
  // A sketch or briefing saved to an account (signed-in saves and copies, going live). Counted here,
  // not under maps or raid-briefing, since the same save is also counted there from the browser.
  "sketch.host": { feature: "sharing", source: "server", subject: "map" },
  "briefing.host": { feature: "sharing", source: "server", subject: "map" },
  "report.file": { feature: "sharing", source: "server" },
  // Knight: a reply rated helpful or unhelpful for the first time (a flip, a note or an undo isn't counted).
  "knight.feedback_up": { feature: "knight", source: "server" },
  "knight.feedback_down": { feature: "knight", source: "server" },

  // Website actions, sent by the browser as a beacon.
  "page.view": { feature: "site", source: "web", route: true },
  "page.error": { feature: "site", source: "web", route: true, errorKind: true },
  "build.create": { feature: "gun-builder", source: "web", subject: "weapon", gameMode: true },
  "build.optimize": { feature: "gun-builder", source: "web", subject: "weapon", gameMode: true, outcome: true, duration: true },
  "build.share": { feature: "gun-builder", source: "web", subject: "weapon" },
  "build.import": { feature: "gun-builder", source: "web", subject: "weapon" },
  // Maps: the interactive maps and the sketches drawn on them.
  "map.view": { feature: "maps", source: "web", subject: "map" },
  "sketch.save": { feature: "maps", source: "web", subject: "map" },
  "sketch.copy": { feature: "maps", source: "web", subject: "map" },
  "sketch.open": { feature: "maps", source: "web", subject: "map" },
  "sketch.share": { feature: "maps", source: "web", subject: "map" },
  // Raid Briefing: start (a map picked, a draft begun) and save (the draft kept) are apart, so one
  // briefing is one save, not two creates.
  "briefing.start": { feature: "raid-briefing", source: "web", subject: "map" },
  "briefing.save": { feature: "raid-briefing", source: "web", subject: "map" },
  "briefing.open": { feature: "raid-briefing", source: "web", subject: "map" },
  "briefing.share": { feature: "raid-briefing", source: "web", subject: "map" },
  "group.create": { feature: "item-groups", source: "web" },
  "group.copy_list": { feature: "item-groups", source: "web", gameMode: true },
  "item.view": { feature: "item-scanner", source: "web", subject: "item", gameMode: true },
  "quest.complete": { feature: "quests", source: "web" },
  "data.export": { feature: "data", source: "web" },
  "data.import": { feature: "data", source: "web", outcome: true },
  "mode.switch": { feature: "game-mode", source: "web", gameMode: true },
  "mcp.setup_copy": { feature: "mcp", source: "web" },
  // Sign-in nudges: shown once per placement per page view, clicked (to sign in), or dismissed.
  "nudge.shown": { feature: "account", source: "web", route: true, placement: true },
  "nudge.click": { feature: "account", source: "web", route: true, placement: true },
  "nudge.dismiss": { feature: "account", source: "web", route: true, placement: true },
} as const satisfies Record<string, UsageEventSpec>;

export type UsageEventName = keyof typeof USAGE_EVENTS;

/**
 * The events a sketch and a briefing share, by document kind (src/app/lib/maps/plan-kind.ts), for
 * the code both use: the editor, the Share dialog and the account save.
 */
export const DOCUMENT_EVENTS = {
  sketch: { open: "sketch.open", share: "sketch.share", host: "sketch.host" },
  raid: { open: "briefing.open", share: "briefing.share", host: "briefing.host" },
} as const satisfies Record<DocumentKind, Record<"open" | "share" | "host", UsageEventName>>;

/**
 * Feature keys no longer recorded, as the stats label them. Rows keep the feature they were written
 * with: before Maps and Raid Briefing were counted apart, both were "raid-planner".
 */
export const LEGACY_FEATURE_LABELS: Record<string, string> = {
  "raid-planner": "maps-and-briefing (legacy)",
};

export function featureLabel(feature: string): string {
  return LEGACY_FEATURE_LABELS[feature] ?? feature;
}
export type WebEventName = {
  [Name in UsageEventName]: (typeof USAGE_EVENTS)[Name]["source"] extends "web" ? Name : never;
}[UsageEventName];

export const USAGE_OUTCOMES = ["ok", "error", "cancelled", "input_error", "upstream_error", "timeout", "crash", "refused"] as const;
export type UsageOutcome = (typeof USAGE_OUTCOMES)[number];

import { GAME_MODES } from "@/components/game-mode/mode";
import type { DocumentKind } from "@/app/lib/maps/plan-kind";

export { GAME_MODES };

/**
 * Why a page failed (page-error.ts): its data wasn't ready on the server (a render that ran out of
 * time or found the server busy), a piece of the site's code didn't download, a request to the
 * server failed, or anything else (a bug). Two are page reloads instead of errors shown, and the
 * stats count them apart from the errors visitors saw (UNSEEN_PAGE_ERROR_KINDS): `stale_build`, a
 * page running an earlier deploy's code whose file is gone, reloaded onto the current version
 * (stale-build.ts); and `chunk_reload`, a page whose code chunk didn't download, reloaded once to
 * fetch it again (route-status.tsx). If that reload fails too, the error shows as `chunk_load`.
 */
export const PAGE_ERROR_KINDS = ["unavailable", "chunk_load", "network", "crash", "stale_build", "chunk_reload"] as const;
export type PageErrorKind = (typeof PAGE_ERROR_KINDS)[number];
/** The kinds that record a page reloading by itself, not an error the visitor saw. */
export const UNSEEN_PAGE_ERROR_KINDS = ["stale_build", "chunk_reload"] as const satisfies readonly PageErrorKind[];

/**
 * Where a sign-in nudge sits, so its shows, clicks and the sign-ins it led to can be told apart even
 * when two share a route: the raid plan Share dialog's live-planning box, the "Saved in this browser"
 * line on the builds, plans and item groups lists, the quest tracker's line, the item group Share
 * dialog's sign-in gate, the Settings account section, the /data page, and Knight's sign-in gate on /knight.
 */
export const NUDGE_PLACEMENTS = ["plan-share", "builds-list", "plans-list", "groups-list", "quests", "group-share", "settings", "data", "knight"] as const;
export type NudgePlacement = (typeof NUDGE_PLACEMENTS)[number];

export function isNudgePlacement(value: unknown): value is NudgePlacement {
  return typeof value === "string" && (NUDGE_PLACEMENTS as readonly string[]).includes(value);
}

/** Durations are kept only as one of these buckets. */
export const DURATION_BUCKETS = ["<100ms", "100ms-1s", "1-5s", "5-20s", "20s+"] as const;
export type DurationBucket = (typeof DURATION_BUCKETS)[number];

export function durationBucket(ms: number): DurationBucket {
  if (!(ms >= 100)) return "<100ms";
  if (ms < 1_000) return "100ms-1s";
  if (ms < 5_000) return "1-5s";
  if (ms < 20_000) return "5-20s";
  return "20s+";
}

export interface UsageSubject {
  kind: SubjectKind;
  id: string;
}

/**
 * The site's route patterns, as TanStack Router names them without the index routes' trailing
 * slash. A page view names its pattern ("/item/$itemName"), never the URL, so no item name, plan id
 * or share link reaches the stats. tests/usage-stats.test.ts checks this against routeTree.gen.ts.
 */
export const USAGE_ROUTES = [
  "/", "/admin/knight-feedback", "/admin/stats", "/ammo", "/ammo/$caliber", "/credits", "/data", "/flea-market/pve", "/flea-market/seasonal",
  "/gun-builder", "/gun-builder/$build", "/gun-builder/$build/list", "/gun-builder/best",
  "/gun-builder/best/$weapon", "/gun-builder/compare", "/gun-builder/gunsmith", "/gun-builder/gunsmith/$task",
  "/gun-builder/share/$slug", "/item", "/item/$itemName", "/item-groups", "/item-groups/$group", "/join", "/keys",
  "/keys/$map", "/knight", "/maps", "/maps/$map", "/maps/p/$planId", "/maps/share/$slug", "/maps/sketch/$sketch", "/mcp",
  "/policies/disclaimer-and-use-policy", "/quests", "/quests/$slug", "/season", "/briefing", "/briefing/$plan", "/briefing/map/$map",
  "/briefing/go", "/briefing/p/$planId",
  "/s/$code",
] as const;
export type UsageRoute = (typeof USAGE_ROUTES)[number] | "other";

/** A router route id as a USAGE_ROUTES pattern, or "other" for one the list doesn't have yet. */
export function usageRoute(routeId: string): UsageRoute {
  const pattern = routeId.length > 1 ? routeId.replace(/\/$/, "") : routeId;
  return (USAGE_ROUTES as readonly string[]).includes(pattern) ? (pattern as UsageRoute) : "other";
}

/** A recorded event: only these fields exist, and each takes a value from a closed list or a checked id. */
export interface UsageEvent {
  name: UsageEventName;
  tool?: string;
  subject?: UsageSubject;
  gameMode?: (typeof GAME_MODES)[number];
  outcome?: UsageOutcome;
  duration?: DurationBucket;
  route?: UsageRoute;
  errorKind?: PageErrorKind;
  placement?: NudgePlacement;
  /** Two-letter country from Cloudflare's request.cf, never from the client. */
  country?: string;
}

export function isUsageEventName(value: unknown): value is UsageEventName {
  return typeof value === "string" && Object.hasOwn(USAGE_EVENTS, value);
}

/** The Analytics Engine dataset the binding writes to (wrangler.jsonc), and the table the SQL API reads. */
export const USAGE_DATASET = "eft_toolset_usage";

/** Bumped if the column layout below ever changes, so old and new rows can be told apart. */
export const USAGE_SCHEMA_VERSION = "3";

/**
 * Analytics Engine columns, by position. index1 is the event name: a low-cardinality sampling key,
 * so rare events are kept even when common ones are sampled. Counts use SUM(_sample_interval).
 */
export const USAGE_COLUMNS = {
  event: "blob1",
  source: "blob2",
  feature: "blob3",
  tool: "blob4",
  subjectKind: "blob5",
  subject: "blob6",
  gameMode: "blob7",
  outcome: "blob8",
  duration: "blob9",
  country: "blob10",
  version: "blob11",
  /** Keyed hashes that change every UTC day and every ISO week; see identity.ts. */
  anonDay: "blob12",
  anonWeek: "blob13",
  /** "1" for a signed-in account, "0" for a visitor, "" when the server can't tell. */
  signedIn: "blob14",
  route: "blob15",
  /** Added in layout version 2; empty before. */
  errorKind: "blob16",
  /** Added in layout version 3; empty before. */
  placement: "blob17",
} as const;
