"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";
import { copyText } from "@/app/lib/browser/clipboard";

export default function Share({ title }: { title: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  async function handleShare() {
    const url = window.location.href;
    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title, url });
        return;
      }
      await copyText(url);
      setStatus("copied");
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setStatus("error");
    }
    window.setTimeout(() => setStatus("idle"), 1800);
  }

  return (
    <button
      type="button"
      onClick={handleShare}
      aria-live="polite"
      aria-label={status === "idle" ? "Share this item" : undefined}
      className="flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 border sm:h-9 sm:min-w-0 border-line-2 px-2.5 text-2xs font-bold uppercase tracking-widest text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
    >
      {status === "copied" ? <Check className="h-4 w-4 text-emerald-400" /> : <Share2 className="h-4 w-4" />}
      <span className={status === "idle" ? "hidden sm:inline" : undefined}>
        {status === "copied" ? "Copied" : status === "error" ? "Failed" : "Share"}
      </span>
    </button>
  );
}
