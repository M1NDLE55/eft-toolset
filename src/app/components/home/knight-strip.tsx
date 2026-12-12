"use client";

import { useState } from "react";
import { ArrowUpRight, Send } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { useRouter } from "@/app/lib/navigation/hooks";
import { KnightAvatar } from "@/app/components/knight/knight-header";
import { useSignedInHint } from "@/app/lib/account/signed-in";
import { KNIGHT_ASK_MAX_CHARS, askKnightHref } from "@/app/lib/knight/ask-link";
import type { HomeLayout } from "@/app/lib/settings/store";
import { cn } from "@/lib/utils";

const prompts = {
  bento: ["What should I focus on next?", "What do I need for my quests?"],
  search: ["Keep or sell a LEDX?", "What do I need gas analyzers for?"],
  market: ["What’s worth picking up today?", "Where should I sell a GPU?"],
  maps: ["Which map has the most of my open quests?", "Plan a Customs stash run"],
  groups: ["Which valuables should I keep for quests?", "What should I track on the flea market?"],
  routes: ["Plan a loot run on Customs for my open quests", "Which map has the most of my open quests?"],
  briefing: ["Create a raid briefing for my open quests", "What should I bring for my quests?"],
  quests: ["What are my best open quests to stack into one raid?", "Which quest items should I keep?"],
} satisfies Record<HomeLayout | "groups" | "routes" | "briefing" | "quests", string[]>;

const focus = "focus-visible:outline-2 focus-visible:outline-accent";

export function KnightStrip({ layout = "bento" }: { layout?: keyof typeof prompts }) {
  const router = useRouter();
  const signedIn = useSignedInHint();
  const [value, setValue] = useState("");
  const dashboard = layout === "bento";
  const draft = layout === "routes" || layout === "briefing";

  return (
    <section
      aria-labelledby="home-knight-title"
      className={cn("flex w-full min-w-0 flex-col justify-center gap-3 border-l-2 border-accent bg-panel p-4", !dashboard && "sm:py-3")}
    >
      <div className={cn("flex min-w-0 flex-col gap-3", !dashboard && "sm:flex-row sm:items-center sm:gap-5")}>
        <Link href="/knight" className={cn("group flex flex-wrap items-center gap-x-3 gap-y-1", focus)}>
          <KnightAvatar size="lg" className="transition-colors group-hover:border-accent" />
          <span>
            <span id="home-knight-title" className="flex items-center gap-1 text-sm font-black uppercase tracking-widest text-ink-title group-hover:text-accent-hi">
              Knight <ArrowUpRight aria-hidden className="size-3.5 text-accent" />
            </span>
            <span className="block text-xs text-ink-mid">Tarkov AI assistant</span>
          </span>
          {!signedIn && <span className={cn("ml-auto text-2xs text-ink-low", !dashboard && "sm:hidden")}>Free with sign-in</span>}
        </Link>
        {dashboard && <p className="text-sm text-ink-body">What’s in your stash? I can check prices and flag what you need for quests.</p>}
        <form
          aria-label="Ask Knight"
          className="flex min-w-0 flex-1 items-stretch border border-line-2 bg-well focus-within:border-accent"
          onSubmit={(event) => {
            event.preventDefault();
            router.push(askKnightHref(value, { send: true }));
          }}
        >
          <input
            id="home-knight-question"
            aria-label="Message Knight"
            value={value}
            maxLength={KNIGHT_ASK_MAX_CHARS}
            enterKeyHint="send"
            autoComplete="off"
            placeholder="Message Knight…"
            onChange={(event) => setValue(event.target.value)}
            className="min-w-0 flex-1 bg-transparent px-3 text-base text-ink-strong outline-none placeholder:text-ink-low sm:text-sm"
          />
          <button type="submit" aria-label={value.trim() ? "Send to Knight" : "Open Knight chat"} className={cn("grid size-10 place-items-center text-accent-hi hover:bg-accent-wash", focus)}>
            <Send className="size-4" aria-hidden />
          </button>
        </form>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {prompts[layout].map((prompt, index) => (
          <Link key={prompt} href={askKnightHref(prompt, { send: !draft })} className={cn("inline-flex min-h-9 items-center text-left text-ink-soft hover:text-accent-hi sm:min-h-6", !dashboard && index > 0 && "max-sm:hidden", focus)}>
            <span aria-hidden className="mr-1.5 text-accent">↗</span>{prompt}
          </Link>
        ))}
        {!signedIn && !dashboard && <span className="ml-auto hidden text-2xs text-ink-low sm:block">Free with sign-in</span>}
      </div>
    </section>
  );
}
