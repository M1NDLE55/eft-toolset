"use client";

import { Radio, Zap } from "lucide-react";
import type { KnightDisplayMessage, KnightPublicCard } from "@/app/lib/knight/api-types";
import { KnightMarkdown } from "@/app/lib/knight/markdown";
import { cn } from "@/lib/utils";
import { ConfirmationCardView } from "./confirmation-card";
import { currentCard, type KnightCardUpdate, type KnightStreaming } from "./use-knight-chat";

const tagClass = "flex items-center gap-2 text-3xs font-bold uppercase tracking-widest";

function time(createdAt: number) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** "get_item_prices" → "item prices". */
function toolName(name: string) {
  return name.replace(/^(?:get|find|search|list|create|update|delete)_/, "").replace(/_/g, " ");
}

function withEllipsis(label: string) {
  return /[.…]$/.test(label) ? label : `${label}…`;
}

interface CardProps {
  pending: Map<string, KnightPublicCard>;
  updates: Record<string, KnightCardUpdate>;
  busy: Record<string, "accept" | "deny">;
  onDecide: (actionId: string, decision: "accept" | "deny") => void;
}

function Cards({ cards, pending, updates, busy, onDecide }: CardProps & { cards: KnightPublicCard[] }) {
  if (cards.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {cards.map((card) => (
        <ConfirmationCardView
          key={card.actionId}
          card={currentCard(card, pending, updates)}
          busy={busy[card.actionId]}
          onDecide={(decision) => onDecide(card.actionId, decision)}
        />
      ))}
    </div>
  );
}

function KnightRow({ message, cards }: { message: KnightDisplayMessage; cards: CardProps }) {
  const tools = message.toolsUsed ?? [];
  return (
    <li className="flex flex-col gap-1.5">
      <div className={tagClass}>
        <span className="flex items-center gap-1.5 text-accent-hi">
          <Radio className="size-3" aria-hidden />
          Knight · Intel
        </span>
        <span className="font-normal text-ink-faint">{time(message.createdAt)}</span>
      </div>
      {message.content.trim() && (
        <div className="border-l-2 border-accent-line-2 bg-panel px-3.5 py-3 text-sm leading-relaxed text-ink-body">
          <KnightMarkdown text={message.content} />
        </div>
      )}
      <Cards cards={message.cards ?? []} {...cards} />
      {tools.length > 0 && (
        <p className="text-3xs uppercase tracking-widest text-ink-faint">
          Intel from · <span className="normal-case tracking-normal text-ink-dim">{[...new Set(tools.map(toolName))].join(", ")}</span>
        </p>
      )}
    </li>
  );
}

function UserRow({ message }: { message: KnightDisplayMessage }) {
  return (
    <li className="flex flex-col items-end gap-1.5">
      <div className={tagClass}>
        <span className="font-normal text-ink-faint">{time(message.createdAt)}</span>
        <span className="text-ink-mid">You</span>
      </div>
      <div className="max-w-[88%] border-r-2 border-line-3 bg-raised-2 px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-ink-strong [overflow-wrap:anywhere]">
        {message.content}
      </div>
    </li>
  );
}

function SystemRow({ message, cards }: { message: KnightDisplayMessage; cards: CardProps }) {
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-start gap-2.5 border border-accent-line bg-accent-deep px-3 py-2 text-xs leading-relaxed text-ink-mid">
        <span className={cn(tagClass, "shrink-0 pt-0.5 text-accent")}>
          <Zap className="size-3" aria-hidden />
          Action
        </span>
        <KnightMarkdown text={message.content} className="flex-1 gap-1.5" />
        <span className="shrink-0 pt-0.5 text-3xs text-ink-faint">{time(message.createdAt)}</span>
      </div>
      <Cards cards={message.cards ?? []} {...cards} />
    </li>
  );
}

/** The reply being written, with what Knight is doing while a tool runs. */
function StreamingRow({ streaming }: { streaming: KnightStreaming }) {
  const status = streaming.toolLabel ? withEllipsis(streaming.toolLabel) : streaming.text ? null : "On the radio…";
  return (
    <li className="flex flex-col gap-1.5" aria-busy="true">
      <div className={tagClass}>
        <span className="flex items-center gap-1.5 text-accent-hi">
          <Radio className="size-3" aria-hidden />
          Knight · Intel
        </span>
        <span className="font-normal text-ink-faint">live</span>
      </div>
      {streaming.text && (
        <div className="border-l-2 border-accent bg-panel px-3.5 py-3 text-sm leading-relaxed text-ink-body">
          <KnightMarkdown text={streaming.text} />
        </div>
      )}
      {status && (
        <p role="status" className="flex items-center gap-2 text-2xs uppercase tracking-widest text-accent">
          <span className="relative flex size-2" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping bg-accent opacity-60" />
            <span className="relative inline-flex size-2 bg-accent-hi" />
          </span>
          <span className="animate-pulse">{status}</span>
        </p>
      )}
    </li>
  );
}

export function KnightMessageLog({
  messages,
  pendingCards,
  cardUpdates,
  busyCards,
  streaming,
  onDecide,
}: {
  messages: KnightDisplayMessage[];
  pendingCards: KnightPublicCard[];
  cardUpdates: Record<string, KnightCardUpdate>;
  busyCards: Record<string, "accept" | "deny">;
  streaming: KnightStreaming | null;
  onDecide: (actionId: string, decision: "accept" | "deny") => void;
}) {
  const pending = new Map(pendingCards.map((card) => [card.actionId, card]));
  const cards: CardProps = { pending, updates: cardUpdates, busy: busyCards, onDecide };
  // Cards waiting on the player that no message shows (a reply saved without them): kept at the end so
  // a reload never loses one.
  const shown = new Set(messages.flatMap((message) => (message.cards ?? []).map((card) => card.actionId)));
  const orphans = pendingCards.filter((card) => !shown.has(card.actionId));

  return (
    <ol aria-label="Conversation with Knight" className="flex flex-col gap-5">
      {messages.map((message) =>
        message.role === "user" ? (
          <UserRow key={message.id} message={message} />
        ) : message.role === "system" ? (
          <SystemRow key={message.id} message={message} cards={cards} />
        ) : (
          <KnightRow key={message.id} message={message} cards={cards} />
        )
      )}
      {orphans.length > 0 && (
        <li className="flex flex-col gap-1.5">
          <div className={cn(tagClass, "text-accent")}>
            <Zap className="size-3" aria-hidden />
            Awaiting your call
          </div>
          <Cards cards={orphans} {...cards} />
        </li>
      )}
      {streaming && <StreamingRow streaming={streaming} />}
    </ol>
  );
}
