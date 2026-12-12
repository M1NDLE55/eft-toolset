"use client";

import type { ReactNode } from "react";
import { SendHorizontal, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { KNIGHT_MAX_MESSAGE } from "./use-knight-chat";

/** The counter shows from here on. */
const COUNTER_FROM = KNIGHT_MAX_MESSAGE - 400;

/**
 * The message box: Enter sends, Shift+Enter starts a new line. While Knight answers, Send becomes
 * Stop; the box stays editable so the next message can be written meanwhile.
 */
export function KnightComposer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  blockedReason,
  locked = false,
  meta,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  /** Why nothing can be sent right now (the daily limit, a cooldown), if so. */
  blockedReason?: string | null;
  /** Nothing can be written either (the day's messages are used up). */
  locked?: boolean;
  /** Subtle status shown on the right of the footer line. */
  meta?: ReactNode;
}) {
  const length = value.length;
  const tooLong = length > KNIGHT_MAX_MESSAGE;
  const canSend = !streaming && !blockedReason && value.trim().length > 0 && !tooLong;

  return (
    <form
      className="flex flex-col gap-1 sm:gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      <div
        className={cn(
          "flex items-end gap-1.5 border bg-panel/45 p-1 transition-colors focus-within:border-accent-line-2 sm:gap-2 sm:p-1.5",
          tooLong ? "border-red-900/70" : "border-line-2/80"
        )}
      >
        <label htmlFor="knight-message" className="sr-only">
          Message Knight
        </label>
        <textarea
          id="knight-message"
          rows={1}
          enterKeyHint="send"
          value={value}
          disabled={locked}
          placeholder={locked ? "Today's messages are used up" : "Ask Knight…"}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (canSend) onSend();
          }}
          className="field-sizing-content max-h-28 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[16px] leading-snug text-ink-strong outline-none placeholder:text-ink-faint disabled:cursor-not-allowed sm:max-h-48 sm:min-h-10 sm:px-2.5 sm:py-2 sm:text-sm sm:leading-relaxed"
        />
        {streaming ? (
          <Button type="button" variant="outline" onClick={onStop} className="size-11 shrink-0 p-0 sm:size-auto sm:px-3.5 sm:py-2" title="Stop Knight's reply">
            <Square className="fill-current" aria-hidden />
            <span className="max-sm:sr-only">Stop</span>
          </Button>
        ) : (
          <Button type="submit" disabled={!canSend} className="size-11 shrink-0 p-0 sm:size-auto sm:px-3.5 sm:py-2">
            <SendHorizontal aria-hidden />
            <span className="max-sm:sr-only">Send</span>
          </Button>
        )}
      </div>
      <div className="flex items-center justify-between gap-x-2 px-0.5 text-4xs uppercase tracking-wider sm:flex-wrap sm:gap-x-3 sm:gap-y-1 sm:text-3xs sm:tracking-widest">
        <span className={cn("min-w-0 truncate", blockedReason ? "text-amber-300" : "text-ink-faint")}>
          {blockedReason ? (
            blockedReason
          ) : (
            <>
              <span className="sm:hidden">Knight can make mistakes — verify first</span>
              <span className="hidden sm:inline">Knight can make mistakes; check before you spend roubles</span>
            </>
          )}
        </span>
        {(length >= COUNTER_FROM || meta) && (
          <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
            {length >= COUNTER_FROM && (
              <span aria-live="polite" className={cn("shrink-0 tabular-nums", tooLong ? "font-bold text-red-300" : "text-ink-low")}>
                {length}/{KNIGHT_MAX_MESSAGE}
              </span>
            )}
            {meta}
          </div>
        )}
      </div>
    </form>
  );
}
