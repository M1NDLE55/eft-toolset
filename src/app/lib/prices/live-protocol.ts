// The live price socket's protocol: JSON text frames from the refresher (data-refresh-do.ts) on
// /api/prices/live?mode=<regular|pve|pvp-season>, one kind of message. Pages send only the text "ping", which
// the runtime answers "pong" without waking the refresher.

export const PRICE_SOCKET_PATH = "/api/prices/live";

/**
 * The refresher's state, sent when a page connects, when a check starts (`checking`), and when it
 * ends (with the new version if tarkov.dev published new prices).
 */
export interface PriceUpdate {
  type: "prices";
  /** The current price version; null until the refresher's first check. */
  version: number | null;
  /** When tarkov.dev published those prices (its Last-Modified), as an ISO time. */
  publishedAt: string | null;
  /** When the refresher last confirmed them with tarkov.dev, as an ISO time. */
  confirmedAt: string | null;
  /** A check with tarkov.dev is under way. */
  checking: boolean;
  /** The last check failed. */
  stale: boolean;
  /** How long this socket stays live (from 30 minutes when it opened); then the refresher closes it. */
  liveForMs: number;
  /** The deploy the refresher runs (EFT_BUILD_ID), so an open tab notices a newer one (build-update.ts). */
  build?: string;
}

/** The close code the refresher uses when a socket's time has run out. */
export const PRICE_SOCKET_EXPIRED = 4000;

/** A frame from the socket, checked; null for anything else. */
export function parsePriceUpdate(text: unknown): PriceUpdate | null {
  if (typeof text !== "string" || text.length > 2_000) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  const version = message.version;
  if (message.type !== "prices" || typeof message.checking !== "boolean" || typeof message.stale !== "boolean") return null;
  if (version !== null && !(typeof version === "number" && Number.isSafeInteger(version) && version > 0)) return null;
  const time = (field: unknown) => field === null || (typeof field === "string" && field.length <= 40);
  if (!time(message.publishedAt) || !time(message.confirmedAt)) return null;
  const liveForMs = message.liveForMs;
  if (typeof liveForMs !== "number" || !Number.isFinite(liveForMs) || liveForMs < 0 || liveForMs > 24 * 60 * 60_000) return null;
  // Optional metadata: ignore malformed or oversized values instead of dropping a valid price update.
  const build = typeof message.build === "string" && message.build.length > 0 && message.build.length <= 64 ? message.build : undefined;
  return {
    type: "prices",
    version: version as number | null,
    publishedAt: message.publishedAt as string | null,
    confirmedAt: message.confirmedAt as string | null,
    checking: message.checking,
    stale: message.stale,
    liveForMs,
    ...(build ? { build } : {}),
  };
}
