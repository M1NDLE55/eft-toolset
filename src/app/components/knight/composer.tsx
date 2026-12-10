"use client";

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
}) {
  const length = value.length;
  const tooLong = length > KNIGHT_MAX_MESSAGE;
  const canSend = !streaming && !blockedReason && value.trim().length > 0 && !tooLong;

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      <div
        className={cn(
          "flex items-end gap-2 border bg-well p-1.5 transition-colors focus-within:border-accent-line-2",
          tooLong ? "border-red-900/70" : "border-line-2"
        )}
      >
        <label htmlFor="knight-message" className="sr-only">
          Message Knight
        </label>
        <textarea
          id="knight-message"
          rows={1}
          value={value}
          disabled={locked}
          placeholder={locked ? "Today's messages are used up" : "Ask Knight about prices, builds, quests or a raid plan…"}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (canSend) onSend();
          }}
          className="field-sizing-content max-h-48 min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-sm leading-relaxed text-ink-strong outline-none placeholder:text-ink-faint disabled:cursor-not-allowed"
        />
        {streaming ? (
          <Button type="button" variant="outline" onClick={onStop} className="shrink-0" title="Stop Knight's reply">
            <Square className="fill-current" aria-hidden />
            <span className="max-sm:sr-only">Stop</span>
          </Button>
        ) : (
          <Button type="submit" disabled={!canSend} className="shrink-0">
            <SendHorizontal aria-hidden />
            <span className="max-sm:sr-only">Send</span>
          </Button>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 px-0.5 text-3xs uppercase tracking-widest">
        <span className={cn(blockedReason ? "text-amber-300" : "text-ink-faint")}>
          {blockedReason ?? (
            <>
              <span className="max-sm:hidden">Enter to send · Shift+Enter for a new line · </span>Knight can make mistakes; check before you spend roubles
            </>
          )}
        </span>
        {length >= COUNTER_FROM && (
          <span aria-live="polite" className={cn("shrink-0 tabular-nums", tooLong ? "font-bold text-red-300" : "text-ink-low")}>
            {length}/{KNIGHT_MAX_MESSAGE}
          </span>
        )}
      </div>
    </form>
  );
}
