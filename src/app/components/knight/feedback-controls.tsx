"use client";

import { useEffect, useRef, useState } from "react";
import { ThumbsDown, ThumbsUp, X } from "lucide-react";
import {
  KNIGHT_FEEDBACK_COMMENT_MAX,
  KNIGHT_FEEDBACK_REASON_LABELS,
  KNIGHT_FEEDBACK_REASONS,
  type KnightFeedbackRating,
  type KnightFeedbackReason,
} from "@/app/lib/knight/api-types";
import { cn } from "@/lib/utils";
import type { KnightFeedbackOutcome } from "./use-knight-chat";

/** Set once this browser has rated a reply: the pre-click notice stops showing. */
export const FEEDBACK_ACK_KEY = "eft-toolset:knight-feedback-acknowledged";
export const FEEDBACK_POLICY_HREF = "/policies/disclaimer-and-use-policy#knight-feedback";

function readAcknowledged() {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(FEEDBACK_ACK_KEY) === "1";
  } catch {
    // Storage blocked: keep showing the notice.
    return false;
  }
}

/** Whether this browser has rated before, and a way to record that it now has. */
export function useFeedbackAcknowledged(): [boolean, () => void] {
  const [acknowledged, setAcknowledged] = useState(readAcknowledged);
  const acknowledge = () => {
    try {
      window.localStorage.setItem(FEEDBACK_ACK_KEY, "1");
    } catch {
      // Storage blocked: the notice comes back next visit.
    }
    setAcknowledged(true);
  };
  return [acknowledged, acknowledge];
}

export interface KnightFeedbackHandlers {
  busy: Record<string, boolean>;
  gone: Record<string, boolean>;
  acknowledged: boolean;
  acknowledge: () => void;
  onRate: (messageId: string, rating: KnightFeedbackRating) => Promise<KnightFeedbackOutcome>;
  onSaveNote: (messageId: string, note: { reason?: KnightFeedbackReason | null; comment?: string | null }) => Promise<KnightFeedbackOutcome>;
}

function PolicyLink() {
  return (
    <a href={FEEDBACK_POLICY_HREF} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-ink-body">
      Policy
    </a>
  );
}

const thumbClass =
  "flex size-9 items-center justify-center border border-transparent text-ink-faint transition-colors hover:border-line-2 hover:text-ink-body focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 sm:size-8";
const activeClass = "border-accent-line bg-accent-deep text-accent-hi hover:text-accent-hi";

/**
 * The footer row under a saved reply: the tools it used (wider screens), and 👍 / 👎. A rating is
 * saved at once; the pre-click notice (until this browser first rates) and the line after a click
 * say what it shares. 👎 opens an optional strip for a reason and a note. Clicking the active thumb
 * again undoes the rating.
 */
export function KnightReplyFooter({
  messageId,
  feedback,
  tools,
  latest,
  handlers,
}: {
  messageId: string;
  feedback: KnightFeedbackRating | undefined;
  tools: string | null;
  /** The newest saved reply: where the pre-click notice shows. */
  latest: boolean;
  handlers: KnightFeedbackHandlers | undefined;
}) {
  const [status, setStatus] = useState<"full" | "compact" | null>(null);
  const [stripOpen, setStripOpen] = useState(false);
  const gone = handlers?.gone[messageId] === true;
  const rateable = Boolean(handlers) && !gone;
  if (!tools && !rateable) return null;
  const busy = handlers?.busy[messageId] === true;

  const click = async (rating: KnightFeedbackRating) => {
    if (!handlers || busy) return;
    const undoing = feedback === rating;
    const firstTime = !handlers.acknowledged;
    const result = await handlers.onRate(messageId, rating);
    if (result !== "ok") return;
    if (undoing) {
      setStatus(null);
      setStripOpen(false);
      return;
    }
    handlers.acknowledge();
    setStatus((current) => current ?? (firstTime ? "full" : "compact"));
    setStripOpen(rating === "down");
  };

  const undo = () => {
    if (feedback) void click(feedback);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-9 items-center justify-between gap-x-3 gap-y-1 sm:min-h-8">
        {tools ? (
          <p className="hidden text-3xs uppercase tracking-widest text-ink-faint sm:block">
            Intel from · <span className="normal-case tracking-normal text-ink-dim">{tools}</span>
          </p>
        ) : (
          <span aria-hidden />
        )}
        {rateable && handlers && (
          <div className="ml-auto flex items-center gap-1">
            {latest && !handlers.acknowledged && !feedback && (
              <p className="mr-1 text-right text-3xs leading-tight text-ink-faint">
                Rating shares this chat session (up to 8h) · <PolicyLink />
              </p>
            )}
            <button
              type="button"
              aria-pressed={feedback === "up"}
              aria-label="Helpful reply (shares this chat for review)"
              title="Helpful"
              disabled={busy}
              onClick={() => void click("up")}
              className={cn(thumbClass, feedback === "up" && activeClass)}
            >
              <ThumbsUp className="size-4 sm:size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              aria-pressed={feedback === "down"}
              aria-label="Unhelpful reply (shares this chat for review)"
              title="Not helpful"
              disabled={busy}
              onClick={() => void click("down")}
              className={cn(thumbClass, feedback === "down" && activeClass)}
            >
              <ThumbsDown className="size-4 sm:size-3.5" aria-hidden />
            </button>
          </div>
        )}
      </div>
      {rateable && feedback && status && (
        <p role="status" className="text-right text-3xs text-ink-faint">
          {status === "full" && !stripOpen ? "Shared this reply and the chat before it (up to 8h)" : "Shared"} ·{" "}
          <button type="button" onClick={undo} disabled={busy} className="underline underline-offset-2 hover:text-ink-body">
            Undo
          </button>
          {status === "full" && !stripOpen && (
            <>
              {" "}
              · <PolicyLink />
            </>
          )}
        </p>
      )}
      {rateable && handlers && feedback === "down" && stripOpen && (
        <DownStrip messageId={messageId} busy={busy} onSave={handlers.onSaveNote} onClose={() => setStripOpen(false)} />
      )}
    </div>
  );
}

/** What was wrong with a 👎 reply: one optional reason and an optional note. Never blocks the chat. */
function DownStrip({
  messageId,
  busy,
  onSave,
  onClose,
}: {
  messageId: string;
  busy: boolean;
  onSave: KnightFeedbackHandlers["onSaveNote"];
  onClose: () => void;
}) {
  const [reason, setReason] = useState<KnightFeedbackReason | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<"reason" | "note" | null>(null);
  const groupRef = useRef<HTMLDivElement>(null);

  // Focus the reasons, not the note, so a phone's keyboard doesn't open by itself.
  useEffect(() => {
    groupRef.current?.focus();
  }, []);

  const pick = async (next: KnightFeedbackReason) => {
    const value = reason === next ? null : next;
    const previous = reason;
    setReason(value);
    const result = await onSave(messageId, { reason: value });
    if (result === "ok") setSaved("reason");
    else setReason(previous);
  };

  const saveNote = async () => {
    const result = await onSave(messageId, { reason, comment: note.trim() || null });
    if (result === "ok") setSaved("note");
  };

  return (
    <div className="flex flex-col gap-2 border border-line/70 bg-raised/40 px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-3xs uppercase tracking-widest text-ink-mid">What was off? (optional)</p>
        <button type="button" aria-label="Close feedback" onClick={onClose} className="-m-1 p-1 text-ink-faint hover:text-ink-body">
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <div ref={groupRef} tabIndex={-1} role="group" aria-label="What was off with this reply" className="flex flex-wrap gap-1.5 outline-none">
        {KNIGHT_FEEDBACK_REASONS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={reason === option}
            disabled={busy}
            onClick={() => void pick(option)}
            className={cn(
              "min-h-8 border px-2.5 py-1 text-2xs transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60",
              reason === option ? "border-accent bg-accent-deep text-accent-hi" : "border-line-2 text-ink-body hover:border-accent"
            )}
          >
            {KNIGHT_FEEDBACK_REASON_LABELS[option]}
          </button>
        ))}
      </div>
      {noteOpen ? (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void saveNote();
          }}
        >
          <label className="sr-only" htmlFor={`knight-feedback-note-${messageId}`}>
            Note for the reviewers
          </label>
          <textarea
            id={`knight-feedback-note-${messageId}`}
            value={note}
            maxLength={KNIGHT_FEEDBACK_COMMENT_MAX}
            rows={2}
            onChange={(event) => {
              setNote(event.target.value);
              setSaved(null);
            }}
            placeholder="What should Knight have said? Please leave out personal details."
            className="w-full resize-y border border-line-2 bg-well px-2.5 py-1.5 text-xs text-ink-strong placeholder:text-ink-faint focus-visible:border-accent focus-visible:outline-none"
          />
          <div className="flex items-center justify-between gap-2 text-3xs text-ink-faint">
            <span className="tabular-nums">
              {note.length}/{KNIGHT_FEEDBACK_COMMENT_MAX}
            </span>
            <button
              type="submit"
              disabled={busy}
              className="border border-accent-line px-2.5 py-1 text-3xs font-bold uppercase tracking-widest text-accent-hi hover:border-accent disabled:opacity-60"
            >
              Save note
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setNoteOpen(true)} className="self-start text-3xs text-ink-mid underline underline-offset-2 hover:text-ink-body">
          Add a note
        </button>
      )}
      <p role="status" className="text-3xs text-ink-faint">
        {saved === "note" ? "Note saved · " : saved === "reason" ? "Saved · " : ""}Shares this chat session (up to 8h) · <PolicyLink />
      </p>
    </div>
  );
}
