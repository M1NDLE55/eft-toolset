import { DurableObject } from "cloudflare:workers";
import type { KnightFeedbackReason } from "@/app/lib/knight/api-types";
import { outcome, type Outcome } from "./outcome";
import {
  KnightFeedbackStore,
  type KnightFeedbackChange,
  type KnightFeedbackDetail,
  type KnightFeedbackFilter,
  type KnightFeedbackSubmit,
  type KnightFeedbackSummary,
} from "./knight-feedback-store";
import type { Sql } from "./sql";

/**
 * Knight's response feedback for review, in one object named "knight-feedback". Ratings are few
 * (and capped), so one object is plenty. Rows are keyed by an opaque owner token, never a user id.
 * The alarm deletes rows 90 days after their rating.
 */
export class KnightFeedbackDO extends DurableObject<Env> {
  private readonly store: KnightFeedbackStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new KnightFeedbackStore(ctx.storage.sql as unknown as Sql, (work) => ctx.storage.transactionSync(work));
    void ctx.blockConcurrencyWhile(async () => {
      this.store.migrate();
    });
  }

  async submit(input: KnightFeedbackSubmit): Promise<Outcome<{ created: boolean; id: string }>> {
    const result = outcome(() => this.store.submit(input));
    if (result.ok && result.value.created) await this.schedule();
    return result;
  }

  update(ownerToken: string, messageId: string, change: KnightFeedbackChange): Outcome<{ id: string } | null> {
    return outcome(() => this.store.update(ownerToken, messageId, change));
  }

  updateNote(ownerToken: string, messageId: string, reason: KnightFeedbackReason | null, comment: string | null): Outcome<{ id: string } | null> {
    return outcome(() => this.store.updateNote(ownerToken, messageId, reason, comment));
  }

  deleteForMessage(ownerToken: string, messageId: string): boolean {
    return this.store.deleteForMessage(ownerToken, messageId);
  }

  deleteForOwner(ownerToken: string): number {
    return this.store.deleteForOwner(ownerToken);
  }

  list(filter: KnightFeedbackFilter): Outcome<{ items: KnightFeedbackSummary[]; nextCursor: string | null }> {
    return outcome(() => this.store.list(filter));
  }

  get(id: string): KnightFeedbackDetail | null {
    return this.store.get(id);
  }

  setReviewed(id: string, reviewed: boolean): Outcome<KnightFeedbackDetail> {
    return outcome(() => this.store.setReviewed(id, reviewed));
  }

  deleteById(id: string): boolean {
    return this.store.deleteById(id);
  }

  private async schedule() {
    const due = this.store.sweep();
    if (due === null) return;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > due) await this.ctx.storage.setAlarm(due);
  }

  async alarm() {
    await this.schedule();
  }
}
