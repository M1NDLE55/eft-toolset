"use client";

import Link from "@/app/lib/navigation/link";
import { askKnightHref } from "@/app/lib/knight/ask-link";
import { cn } from "@/lib/utils";

export type AskKnightLinkVariant = "button" | "subtle";

/**
 * Quiet, Tarkov-native contextual handoff to Knight from any tool page.
 * Shows Knight's avatar and navigates to `/knight?q=...` (with optional auto-send).
 */
export function AskKnightLink({
  prompt,
  send = false,
  label = "Ask Knight",
  variant = "button",
  className,
}: {
  prompt?: string;
  send?: boolean;
  label?: string;
  variant?: AskKnightLinkVariant;
  className?: string;
}) {
  const href = askKnightHref(prompt, { send });
  return (
    <Link
      href={href}
      className={cn(
        "group inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider transition-colors focus-visible:outline-2 focus-visible:outline-accent",
        variant === "button"
          ? "min-h-9 border border-line-2 bg-panel px-2.5 py-1.5 text-ink-soft hover:border-accent hover:text-ink-title max-sm:min-h-10"
          : "min-h-8 text-ink-muted hover:text-accent-hi max-sm:min-h-10",
        className
      )}
    >
      <img
        src="/knight-avatar.webp"
        alt=""
        aria-hidden
        width={64}
        height={64}
        decoding="async"
        className="size-4.5 shrink-0 border border-accent-line/70 bg-well object-cover object-top transition-colors group-hover:border-accent"
      />
      <span className="truncate">{label}</span>
    </Link>
  );
}
