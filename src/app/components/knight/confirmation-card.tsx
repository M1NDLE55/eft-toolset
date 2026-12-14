"use client";

import { Ban, Check, CircleAlert, Clock, LoaderCircle, ShieldAlert, TriangleAlert, X } from "lucide-react";
import type { KnightCardStatus, KnightPublicCard } from "@/app/lib/knight/api-types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STATUS: Record<Exclude<KnightCardStatus, "pending">, { label: string; className: string; Icon: typeof Check }> = {
  executed: { label: "Executed", className: "border-emerald-800/70 bg-emerald-950/40 text-emerald-300", Icon: Check },
  cancelled: { label: "Cancelled", className: "border-line-3 bg-raised text-ink-muted", Icon: Ban },
  expired: { label: "Expired", className: "border-line-2 bg-raised text-ink-low", Icon: Clock },
  failed: { label: "Failed", className: "border-red-900/70 bg-red-950/40 text-red-300", Icon: CircleAlert },
};

/**
 * An action Knight wants to take that changes the player's library (delete a build, overwrite a
 * plan…): what it is, what it touches, and Accept / Deny. Nothing happens until Accept.
 */
export function ConfirmationCardView({
  card,
  busy,
  onDecide,
}: {
  card: KnightPublicCard;
  /** The decision being sent, while it is. */
  busy?: "accept" | "deny";
  onDecide: (decision: "accept" | "deny") => void;
}) {
  const danger = card.severity === "danger";
  const pending = card.status === "pending";
  const status = card.status === "pending" ? null : STATUS[card.status];
  const SeverityIcon = danger ? ShieldAlert : TriangleAlert;
  const titleId = `knight-card-${card.actionId}`;

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "flex flex-col border-l-2 border bg-panel",
        danger ? "border-red-900/60 border-l-red-500/80" : "border-accent-line border-l-accent",
        !pending && "opacity-90"
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between gap-3 border-b px-3 py-1.5 text-3xs font-bold uppercase tracking-widest",
          danger ? "border-red-900/50 bg-red-950/30 text-red-300" : "border-accent-line bg-accent-wash text-accent-hi"
        )}
      >
        <span className="flex items-center gap-1.5">
          <SeverityIcon className="size-3.5" aria-hidden />
          {danger ? "Confirm · destructive" : "Confirm · changes your data"}
        </span>
        {status && (
          <span className={cn("inline-flex items-center gap-1 border px-1.5 py-px", status.className)}>
            <status.Icon className="size-3" aria-hidden />
            {status.label}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2 px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <h3 id={titleId} className="text-sm font-bold text-ink-title">
            {card.title}
          </h3>
          {card.targetLabel && (
            <p className="text-2xs uppercase tracking-widest text-ink-low">
              Target · <span className="normal-case tracking-normal text-ink-strong">{card.targetLabel}</span>
            </p>
          )}
        </div>
        {card.summary && <p className="text-sm leading-relaxed text-ink-body">{card.summary}</p>}
        {card.impact && (
          <p className={cn("border px-2.5 py-1.5 text-xs leading-relaxed", danger ? "border-red-900/50 bg-red-950/20 text-red-200" : "border-line-2 bg-well text-ink-mid")}>
            <span className="mr-1.5 text-3xs font-bold uppercase tracking-widest text-ink-low">Impact</span>
            {card.impact}
          </p>
        )}

        {pending ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant={danger ? "destructive" : "default"}
              disabled={Boolean(busy)}
              onClick={() => onDecide("accept")}
              aria-describedby={titleId}
            >
              {busy === "accept" ? <LoaderCircle className="animate-spin" aria-hidden /> : <Check aria-hidden />}
              Accept
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => onDecide("deny")} aria-describedby={titleId}>
              {busy === "deny" ? <LoaderCircle className="animate-spin" aria-hidden /> : <X aria-hidden />}
              Deny
            </Button>
            <span role="status" className="text-3xs uppercase tracking-widest text-ink-dim">
              {busy ? (busy === "accept" ? "Executing…" : "Cancelling…") : "Nothing changes until you accept"}
            </span>
          </div>
        ) : (
          card.resolutionSummary && <p className="text-xs text-ink-muted">{card.resolutionSummary}</p>
        )}
      </div>
    </section>
  );
}
