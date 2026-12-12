"use client";

import { useState } from "react";
import Link from "@/app/lib/navigation/link";
import { useRouter } from "@/app/lib/navigation/hooks";
import { KnightAvatar } from "@/app/components/knight/knight-header";
import { KNIGHT_ASK_MAX_CHARS, askKnightHref } from "@/app/lib/knight/ask-link";
import { cn } from "@/lib/utils";

export const KNIGHT_STRIP_PROMPTS = ["Budget M4A1 under 250k", "Customs stash run", "Keep or sell LEDX?"] as const;

const focus = "focus-visible:outline-2 focus-visible:outline-accent";

/**
 * The home page's radio line to Knight: a question box that opens /knight and sends it straight
 * away, plus a few one-tap prompts. Signed-out visitors land on the gate with the question kept.
 */
export function KnightStrip({ compact = false, className }: { compact?: boolean; className?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");

  return (
    <section
      aria-labelledby="home-knight-title"
      className={cn(
        "flex w-full min-w-0 flex-col gap-2.5 border border-line border-l-2 border-l-accent bg-panel p-3 sm:p-4",
        compact ? "sm:gap-2 sm:py-3" : "sm:gap-3",
        className
      )}
    >
      <div className={cn("flex min-w-0 flex-col gap-2.5", !compact && "md:flex-row md:items-center md:gap-4")}>
        <Link href="/knight" className={cn("group flex min-w-0 shrink-0 items-center gap-3", focus)}>
          <KnightAvatar className="size-9 transition-colors group-hover:border-accent sm:size-10" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span id="home-knight-title" className="text-sm font-black uppercase leading-none tracking-widest text-ink-title group-hover:text-accent-hi">
              Knight
            </span>
            <span className="text-xs leading-snug text-ink-muted">Tactical AI · builds, loot routes, prices &amp; quests</span>
          </span>
        </Link>
        <form
          role="search"
          aria-label="Ask Knight"
          className="flex min-w-0 flex-1 items-stretch gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            router.push(askKnightHref(value, { send: true }));
          }}
        >
          <label htmlFor="home-knight-question" className="sr-only">
            Ask Knight
          </label>
          <input
            id="home-knight-question"
            type="text"
            value={value}
            maxLength={KNIGHT_ASK_MAX_CHARS}
            enterKeyHint="send"
            autoComplete="off"
            placeholder="Ask Knight anything…"
            onChange={(event) => setValue(event.target.value)}
            // 16px on phones so iOS Safari doesn't zoom in on focus.
            className="min-h-10 min-w-0 flex-1 border border-line-2 bg-well px-3 text-base text-ink-strong outline-none transition-colors placeholder:text-ink-faint focus:border-accent-line-2 sm:min-h-9 sm:text-sm"
          />
          <button
            type="submit"
            className={cn(
              "min-h-10 shrink-0 bg-accent px-4 text-xs font-bold uppercase tracking-widest text-on-accent transition-colors hover:bg-accent-hi sm:min-h-9",
              focus
            )}
          >
            Ask
          </button>
        </form>
      </div>
      <ul aria-label="Try asking Knight" className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
        {KNIGHT_STRIP_PROMPTS.map((prompt) => (
          <li key={prompt} className="min-w-0">
            <Link
              href={askKnightHref(prompt, { send: true })}
              className={cn(
                "flex min-h-8 max-w-full items-center border border-line/80 px-2.5 text-xs text-ink-soft transition-colors hover:border-accent-line hover:bg-accent-wash/50 hover:text-accent-hi max-sm:min-h-9",
                focus
              )}
            >
              <span className="truncate">{prompt}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
