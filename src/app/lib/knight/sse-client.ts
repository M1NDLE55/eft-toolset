import type { KnightQuota, KnightSseEvent } from "./api-types";

/**
 * Server-sent events from POST /api/knight/chat, read from a fetch body. Chunks can end anywhere (in
 * the middle of a line, or of a multi-byte character, which the TextDecoder handles), so lines are
 * buffered until complete and an event is emitted at the blank line that ends it.
 */
export class KnightSseParser {
  private buffer = "";
  private data: string[] = [];

  /** Feed decoded text; returns the events it completed. */
  push(chunk: string): KnightSseEvent[] {
    this.buffer += chunk;
    const events: KnightSseEvent[] = [];
    let newline = this.buffer.search(/\r\n|\r|\n/);
    while (newline !== -1) {
      // A lone "\r" at the very end may be the first half of "\r\n": wait for the next chunk.
      if (this.buffer[newline] === "\r" && newline === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, newline);
      const width = this.buffer.startsWith("\r\n", newline) ? 2 : 1;
      this.buffer = this.buffer.slice(newline + width);
      const event = this.line(line);
      if (event) events.push(event);
      newline = this.buffer.search(/\r\n|\r|\n/);
    }
    return events;
  }

  /** The stream ended: an event that wasn't closed by a blank line still counts. */
  flush(): KnightSseEvent[] {
    const events: KnightSseEvent[] = [];
    if (this.buffer) {
      const event = this.line(this.buffer);
      this.buffer = "";
      if (event) events.push(event);
    }
    const last = this.dispatch();
    if (last) events.push(last);
    return events;
  }

  private line(line: string): KnightSseEvent | null {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return null; // A comment (keep-alive).
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") this.data.push(value);
    // "event", "id" and "retry" aren't needed: each payload names its own type.
    return null;
  }

  private dispatch(): KnightSseEvent | null {
    if (this.data.length === 0) return null;
    const payload = this.data.join("\n");
    this.data = [];
    return parseKnightEvent(payload);
  }
}

export function parseKnightEvent(payload: string): KnightSseEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const event = value as { type?: unknown };
  switch (event.type) {
    case "tool":
    case "delta":
    case "done":
    case "error":
      return value as KnightSseEvent;
    case "visual": {
      // A card a tool produced; one without a kind can't be drawn.
      const visual = (value as { visual?: unknown }).visual;
      return visual && typeof visual === "object" && typeof (visual as { kind?: unknown }).kind === "string" ? (value as KnightSseEvent) : null;
    }
    default:
      return null;
  }
}

/** An error answer from a Knight endpoint, whatever shape its JSON body has. */
export interface KnightHttpError {
  status: number;
  code: string;
  message: string;
  retryAfterSec?: number;
  quota?: KnightQuota;
}

export async function readKnightError(response: Response): Promise<KnightHttpError> {
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: the status says enough.
  }
  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : undefined);
  const header = Number(response.headers.get("Retry-After"));
  const retryAfterSec =
    typeof body.retryAfterSec === "number"
      ? body.retryAfterSec
      : body.quota && typeof (body.quota as KnightQuota).retryAfterSec === "number"
        ? (body.quota as KnightQuota).retryAfterSec
        : Number.isFinite(header) && header > 0
          ? header
          : undefined;
  return {
    status: response.status,
    code: text("code") ?? text("error") ?? `http_${response.status}`,
    message: text("message") ?? (text("error") && text("error") !== text("code") ? (text("error") as string) : ""),
    retryAfterSec,
    quota: isQuota(body.quota) ? body.quota : undefined,
  };
}

export function isQuota(value: unknown): value is KnightQuota {
  if (!value || typeof value !== "object") return false;
  const quota = value as Partial<KnightQuota>;
  return typeof quota.dailyLimit === "number" && typeof quota.remainingDaily === "number";
}

/** "42s", "3 min", "2 h 5 min". */
export function formatWait(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  if (total < 60) return `${total}s`;
  const minutes = Math.ceil(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
