import {
  KNIGHT_FEEDBACK_COMMENT_MAX,
  isKnightFeedbackReason,
  type KnightFeedbackRating,
  type KnightFeedbackReason,
} from "@/app/lib/knight/api-types";
import { byteLength, KNIGHT_SNAPSHOT_MAX_BYTES } from "@/app/lib/knight/feedback-snapshot";
import { invalid, migrate, notFound, type Migration, type Sql } from "./sql";

/**
 * Knight's response feedback (thumbs up and down), in one object (KnightFeedbackDO, named
 * "knight-feedback"): one row per rated reply, with the frozen snapshot of the chat it came from.
 * Rows carry an opaque owner token (made in the player's UserDO), never a user id, name, email or
 * IP address, so undo and account deletion can find a player's rows and nothing else can. Rows go
 * 90 days after the rating, on undo, or with the account.
 */
export const KNIGHT_FEEDBACK_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    statements: [
      `CREATE TABLE knight_feedback (
        id TEXT PRIMARY KEY,
        owner_token TEXT NOT NULL,
        message_id TEXT NOT NULL,
        rating TEXT NOT NULL CHECK (rating IN ('up', 'down')),
        reason TEXT,
        comment TEXT,
        snapshot TEXT NOT NULL,
        message_created_at INTEGER NOT NULL,
        rated_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        reviewed_at INTEGER,
        has_trace INTEGER NOT NULL DEFAULT 0,
        UNIQUE (owner_token, message_id)
      )`,
      "CREATE INDEX knight_feedback_rated ON knight_feedback (rated_at DESC)",
      "CREATE INDEX knight_feedback_owner ON knight_feedback (owner_token, rated_at)",
      "CREATE INDEX knight_feedback_rating ON knight_feedback (rating, rated_at)",
    ],
  },
];

/** Feedback rows are deleted this long after the rating. */
export const KNIGHT_FEEDBACK_RETENTION_MS = 90 * 24 * 60 * 60_000;
/** One player's rows at most; past it the oldest thumbs-up goes first, else their oldest row. */
export const KNIGHT_FEEDBACK_OWNER_CAP = 100;
/** All rows at most; past it the oldest reviewed row goes first, else the oldest row. */
export const KNIGHT_FEEDBACK_GLOBAL_CAP = 10_000;
const DEFAULT_PAGE = 25;
const MAX_PAGE = 100;
const PREVIEW_CHARS = 200;

export interface KnightFeedbackSubmit {
  ownerToken: string;
  messageId: string;
  rating: KnightFeedbackRating;
  reason?: KnightFeedbackReason | null;
  comment?: string | null;
  /** The snapshot, as JSON (feedback-snapshot.ts). */
  snapshot: string;
  messageCreatedAt: number;
  hasTrace: boolean;
}

/** A change to an existing rating: undefined leaves a field as it is, null clears it. */
export interface KnightFeedbackChange {
  rating?: KnightFeedbackRating;
  reason?: KnightFeedbackReason | null;
  comment?: string | null;
}

export interface KnightFeedbackFilter {
  rating?: KnightFeedbackRating;
  reason?: KnightFeedbackReason;
  unreviewed?: boolean;
  hasTrace?: boolean;
  limit?: number;
  cursor?: string;
}

export interface KnightFeedbackSummary {
  id: string;
  rating: KnightFeedbackRating;
  reason: KnightFeedbackReason | null;
  comment: string | null;
  messageCreatedAt: number;
  ratedAt: number;
  updatedAt: number;
  reviewedAt: number | null;
  hasTrace: boolean;
  /** The player's question and the start of the reply, for the list. */
  preview: { question: string | null; reply: string | null };
  messageCount: number;
  contextTrimmed: number;
}

export interface KnightFeedbackDetail extends KnightFeedbackSummary {
  snapshot: unknown;
}

type Row = {
  id: string;
  owner_token: string;
  message_id: string;
  rating: KnightFeedbackRating;
  reason: string | null;
  comment: string | null;
  snapshot: string;
  message_created_at: number;
  rated_at: number;
  updated_at: number;
  reviewed_at: number | null;
  has_trace: number;
};

function checkRating(rating: unknown): asserts rating is KnightFeedbackRating {
  if (rating !== "up" && rating !== "down") throw invalid("rating must be up or down.");
}

function checkReason(reason: unknown): KnightFeedbackReason | null {
  if (reason === null || reason === undefined) return null;
  if (!isKnightFeedbackReason(reason)) throw invalid("That isn't a feedback reason.");
  return reason;
}

function cleanComment(comment: unknown): string | null {
  if (comment === null || comment === undefined) return null;
  if (typeof comment !== "string") throw invalid("comment must be text.");
  const trimmed = comment.trim();
  if (trimmed.length > KNIGHT_FEEDBACK_COMMENT_MAX) throw invalid(`Notes are at most ${KNIGHT_FEEDBACK_COMMENT_MAX} characters.`);
  return trimmed || null;
}

function clip(text: string | undefined | null) {
  if (typeof text !== "string") return null;
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text;
}

function parseSnapshot(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function summary(row: Row, snapshot: Record<string, unknown> | null): KnightFeedbackSummary {
  const messages = Array.isArray(snapshot?.messages) ? (snapshot.messages as { role?: string; content?: string }[]) : [];
  const reply = messages.at(-1);
  const question = messages.findLast((message) => message.role === "user");
  return {
    id: row.id,
    rating: row.rating,
    reason: isKnightFeedbackReason(row.reason) ? row.reason : null,
    comment: row.comment,
    messageCreatedAt: row.message_created_at,
    ratedAt: row.rated_at,
    updatedAt: row.updated_at,
    reviewedAt: row.reviewed_at,
    hasTrace: row.has_trace === 1,
    preview: { question: clip(question?.content), reply: clip(reply?.content) },
    messageCount: messages.length,
    contextTrimmed: typeof snapshot?.contextTrimmed === "number" ? snapshot.contextTrimmed : 0,
  };
}

/** A page's position: the last row's rating time and id. */
function encodeCursor(row: Pick<Row, "rated_at" | "id">) {
  return `${row.rated_at}.${row.id}`;
}

function decodeCursor(cursor: string | undefined): { ratedAt: number; id: string } | null {
  if (!cursor) return null;
  const match = /^(\d{1,16})\.([A-Za-z0-9_-]{1,64})$/.exec(cursor);
  if (!match) throw invalid("That cursor isn't valid.");
  return { ratedAt: Number(match[1]), id: match[2] };
}

export class KnightFeedbackStore {
  constructor(
    private readonly sql: Sql,
    private readonly transaction: (work: () => void) => void,
    private readonly now: () => number = () => Date.now(),
    private readonly random: () => string = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12)
  ) {}

  migrate() {
    return migrate(this.sql, KNIGHT_FEEDBACK_MIGRATIONS, this.transaction);
  }

  private atomically<T>(work: () => T): T {
    let result: T;
    this.transaction(() => {
      result = work();
    });
    return result!;
  }

  private find(ownerToken: string, messageId: string) {
    return this.sql.exec<{ id: string; rating: KnightFeedbackRating }>("SELECT id, rating FROM knight_feedback WHERE owner_token = ? AND message_id = ?", ownerToken, messageId).toArray()[0];
  }

  /**
   * Stores a rating with its snapshot. A reply already rated by this owner keeps its first snapshot:
   * only the rating, reason and note change. A new row may push out older ones (the per-owner and
   * global caps).
   */
  submit(input: KnightFeedbackSubmit): { created: boolean; id: string } {
    checkRating(input.rating);
    if (typeof input.ownerToken !== "string" || !input.ownerToken) throw invalid("ownerToken is missing.");
    if (typeof input.messageId !== "string" || !input.messageId) throw invalid("messageId is missing.");
    const reason = input.rating === "up" ? null : input.reason === undefined ? undefined : checkReason(input.reason);
    const comment = input.comment === undefined ? undefined : cleanComment(input.comment);
    if (typeof input.snapshot !== "string" || byteLength(input.snapshot) > KNIGHT_SNAPSHOT_MAX_BYTES) throw invalid("The snapshot is too large.");
    return this.atomically(() => {
      const existing = this.find(input.ownerToken, input.messageId);
      if (existing) {
        this.change(input.ownerToken, input.messageId, { rating: input.rating, reason, comment });
        return { created: false, id: existing.id };
      }
      const now = this.now();
      this.evictFor(input.ownerToken);
      const id = `fb_${now.toString(36)}_${this.random()}`;
      this.sql.exec(
        `INSERT INTO knight_feedback (id, owner_token, message_id, rating, reason, comment, snapshot, message_created_at, rated_at, updated_at, reviewed_at, has_trace)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        id,
        input.ownerToken,
        input.messageId,
        input.rating,
        reason ?? null,
        comment ?? null,
        input.snapshot,
        Math.trunc(input.messageCreatedAt),
        now,
        now,
        input.hasTrace ? 1 : 0
      );
      return { created: true, id };
    });
  }

  /** Makes room for one more row: the owner's cap first, then the global one. */
  private evictFor(ownerToken: string) {
    const owned = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM knight_feedback WHERE owner_token = ?", ownerToken).one().n;
    for (let extra = owned - KNIGHT_FEEDBACK_OWNER_CAP + 1; extra > 0; extra -= 1) {
      const victim =
        this.sql.exec<{ id: string }>("SELECT id FROM knight_feedback WHERE owner_token = ? AND rating = 'up' ORDER BY rated_at, id LIMIT 1", ownerToken).toArray()[0] ??
        this.sql.exec<{ id: string }>("SELECT id FROM knight_feedback WHERE owner_token = ? ORDER BY rated_at, id LIMIT 1", ownerToken).toArray()[0];
      if (!victim) break;
      this.sql.exec("DELETE FROM knight_feedback WHERE id = ?", victim.id);
    }
    const total = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM knight_feedback").one().n;
    for (let extra = total - KNIGHT_FEEDBACK_GLOBAL_CAP + 1; extra > 0; extra -= 1) {
      const victim =
        this.sql.exec<{ id: string }>("SELECT id FROM knight_feedback WHERE reviewed_at IS NOT NULL ORDER BY rated_at, id LIMIT 1").toArray()[0] ??
        this.sql.exec<{ id: string }>("SELECT id FROM knight_feedback ORDER BY rated_at, id LIMIT 1").toArray()[0];
      if (!victim) break;
      this.sql.exec("DELETE FROM knight_feedback WHERE id = ?", victim.id);
    }
  }

  private change(ownerToken: string, messageId: string, change: KnightFeedbackChange) {
    const current = this.sql
      .exec<{ rating: KnightFeedbackRating; reason: string | null; comment: string | null }>("SELECT rating, reason, comment FROM knight_feedback WHERE owner_token = ? AND message_id = ?", ownerToken, messageId)
      .toArray()[0];
    if (!current) return false;
    const rating = change.rating ?? current.rating;
    const reason = rating === "up" ? null : change.reason === undefined ? current.reason : change.reason;
    const comment = change.comment === undefined ? current.comment : change.comment;
    this.sql.exec(
      "UPDATE knight_feedback SET rating = ?, reason = ?, comment = ?, updated_at = ? WHERE owner_token = ? AND message_id = ?",
      rating,
      reason,
      comment,
      this.now(),
      ownerToken,
      messageId
    );
    return true;
  }

  /**
   * Changes an existing rating (a flip between up and down, a reason, a note) without touching its
   * snapshot. Null when this owner hasn't rated that reply (the caller stores a new one).
   */
  update(ownerToken: string, messageId: string, change: KnightFeedbackChange): { id: string } | null {
    if (change.rating !== undefined) checkRating(change.rating);
    const clean: KnightFeedbackChange = {
      ...(change.rating !== undefined ? { rating: change.rating } : {}),
      ...(change.reason !== undefined ? { reason: checkReason(change.reason) } : {}),
      ...(change.comment !== undefined ? { comment: cleanComment(change.comment) } : {}),
    };
    return this.atomically(() => {
      const existing = this.find(ownerToken, messageId);
      if (!existing) return null;
      this.change(ownerToken, messageId, clean);
      return { id: existing.id };
    });
  }

  /** Just the reason and the note, for the 👎 strip's Save. */
  updateNote(ownerToken: string, messageId: string, reason: KnightFeedbackReason | null, comment: string | null) {
    return this.update(ownerToken, messageId, { reason, comment });
  }

  /** Undo: the player's rating of that reply, and its snapshot, are gone. */
  deleteForMessage(ownerToken: string, messageId: string): boolean {
    return this.sql.exec("DELETE FROM knight_feedback WHERE owner_token = ? AND message_id = ? RETURNING id", ownerToken, messageId).toArray().length > 0;
  }

  /** Account deletion: every row of that owner. */
  deleteForOwner(ownerToken: string): number {
    return this.sql.exec("DELETE FROM knight_feedback WHERE owner_token = ? RETURNING id", ownerToken).toArray().length;
  }

  /** Rows rated 90 or more days ago go. Returns when the next row is due, or null. */
  sweep(): number | null {
    this.sql.exec("DELETE FROM knight_feedback WHERE rated_at <= ?", this.now() - KNIGHT_FEEDBACK_RETENTION_MS);
    const next = this.sql.exec<{ t: number | null }>("SELECT MIN(rated_at) AS t FROM knight_feedback").one().t;
    return next === null ? null : next + KNIGHT_FEEDBACK_RETENTION_MS;
  }

  // Admin review

  /** Newest first, filtered, a page at a time. */
  list(filter: KnightFeedbackFilter = {}): { items: KnightFeedbackSummary[]; nextCursor: string | null } {
    const where: string[] = [];
    const bindings: (string | number)[] = [];
    if (filter.rating !== undefined) {
      checkRating(filter.rating);
      where.push("rating = ?");
      bindings.push(filter.rating);
    }
    if (filter.reason !== undefined) {
      where.push("reason = ?");
      bindings.push(checkReason(filter.reason)!);
    }
    if (filter.unreviewed) where.push("reviewed_at IS NULL");
    if (filter.hasTrace) where.push("has_trace = 1");
    const cursor = decodeCursor(filter.cursor);
    if (cursor) {
      where.push("(rated_at < ? OR (rated_at = ? AND id < ?))");
      bindings.push(cursor.ratedAt, cursor.ratedAt, cursor.id);
    }
    const limit = Math.max(1, Math.min(MAX_PAGE, Math.trunc(filter.limit ?? DEFAULT_PAGE) || DEFAULT_PAGE));
    const rows = this.sql
      .exec<Row>(`SELECT * FROM knight_feedback ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY rated_at DESC, id DESC LIMIT ?`, ...bindings, limit + 1)
      .toArray();
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => summary(row, parseSnapshot(row.snapshot))),
      nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  /** One row with its whole snapshot. */
  get(id: string): KnightFeedbackDetail | null {
    const row = this.sql.exec<Row>("SELECT * FROM knight_feedback WHERE id = ?", id).toArray()[0];
    if (!row) return null;
    const snapshot = parseSnapshot(row.snapshot);
    return { ...summary(row, snapshot), snapshot };
  }

  setReviewed(id: string, reviewed: boolean): KnightFeedbackDetail {
    if (typeof reviewed !== "boolean") throw invalid("reviewed must be true or false.");
    const changed = this.sql.exec("UPDATE knight_feedback SET reviewed_at = ? WHERE id = ? RETURNING id", reviewed ? this.now() : null, id).toArray().length > 0;
    if (!changed) throw notFound("No feedback with that id.");
    return this.get(id)!;
  }

  deleteById(id: string): boolean {
    return this.sql.exec("DELETE FROM knight_feedback WHERE id = ? RETURNING id", id).toArray().length > 0;
  }

  count(): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM knight_feedback").one().n;
  }
}
