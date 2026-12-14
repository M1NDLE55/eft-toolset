"use client";

import { Fragment } from "react";
import { Zap } from "lucide-react";
import type { KnightDisplayMessage, KnightPublicCard } from "@/app/lib/knight/api-types";
import { KnightMarkdown } from "@/app/lib/knight/markdown";
import { cn } from "@/lib/utils";
import { ConfirmationCardView } from "./confirmation-card";
import { KnightReplyFooter, useFeedbackAcknowledged, type KnightFeedbackHandlers } from "./feedback-controls";
import { KnightAvatar } from "./knight-header";
import { currentCard, isRateable, type KnightCardUpdate, type KnightStreaming } from "./use-knight-chat";
import { KnightVisuals } from "./visuals";

const tagClass = "flex items-center gap-2 text-3xs font-bold uppercase tracking-widest";
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;

/** Military local time: "0800 HRS", "1334 HRS" ("" when unreadable). */
export function knightTimeLabel(createdAt: number) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}${mm} HRS`;
}

/** The local calendar day a message was sent on ("" when its time is unreadable). */
function dayKey(createdAt: number) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? "" : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Military calendar date: "11 DEC", or "31 DEC 25" when it isn't this year. */
export function knightDayLabel(createdAt: number, now = new Date()) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "EARLIER";
  const dd = String(date.getDate()).padStart(2, "0");
  const mmm = MONTHS[date.getMonth()];
  if (date.getFullYear() === now.getFullYear()) return `${dd} ${mmm}`;
  return `${dd} ${mmm} ${String(date.getFullYear()).slice(-2)}`;
}

/** A quiet hairline between days, only shown once the log spans more than one. */
function DayDivider({ createdAt }: { createdAt: number }) {
  const label = knightDayLabel(createdAt);
  return (
    <li role="separator" aria-label={label} className="flex items-center gap-3 text-3xs uppercase tracking-widest tabular-nums text-ink-faint">
      <span className="h-px flex-1 bg-line/70" aria-hidden />
      <span aria-hidden>{label}</span>
      <span className="h-px flex-1 bg-line/70" aria-hidden />
    </li>
  );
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

function KnightRow({
  message,
  cards,
  feedback,
  latest,
}: {
  message: KnightDisplayMessage;
  cards: CardProps;
  feedback: KnightFeedbackHandlers | undefined;
  latest: boolean;
}) {
  const tools = message.toolsUsed ?? [];
  const rateable = feedback !== undefined && isRateable(message);
  return (
    <li className="flex flex-col gap-1.5">
      <div className={tagClass}>
        <span className="flex items-center">
          <KnightAvatar size="sm" className="size-5 sm:size-6" />
          <span className="sr-only">Knight</span>
        </span>
        <span className="font-normal tabular-nums text-ink-faint">{knightTimeLabel(message.createdAt)}</span>
      </div>
      {message.content.trim() && (
        <div className="border-l-2 border-accent-line/70 py-0.5 pl-2.5 text-sm leading-relaxed text-ink-body sm:pl-3.5">
          <KnightMarkdown text={message.content} />
        </div>
      )}
      <KnightVisuals visuals={message.visuals} createdAt={message.createdAt} />
      <Cards cards={message.cards ?? []} {...cards} />
      {rateable ? (
        <KnightReplyFooter
          messageId={message.id}
          feedback={message.feedback}
          tools={tools.length > 0 ? [...new Set(tools.map(toolName))].join(", ") : null}
          latest={latest}
          handlers={feedback}
        />
      ) : (
        tools.length > 0 && (
          <p className="hidden text-3xs uppercase tracking-widest text-ink-faint sm:block">
            Intel from · <span className="normal-case tracking-normal text-ink-dim">{[...new Set(tools.map(toolName))].join(", ")}</span>
          </p>
        )
      )}
    </li>
  );
}

function UserRow({ message }: { message: KnightDisplayMessage }) {
  return (
    <li className="flex flex-col items-end gap-1.5">
      <div className={tagClass}>
        <span className="font-normal tabular-nums text-ink-faint">{knightTimeLabel(message.createdAt)}</span>
        <span className="text-ink-mid">You</span>
      </div>
      <div className="max-w-[88%] border border-line/70 bg-raised/55 px-3 py-1.5 text-sm leading-relaxed whitespace-pre-wrap text-ink-strong [overflow-wrap:anywhere] sm:max-w-[85%] sm:px-3.5 sm:py-2">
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
        <span className="shrink-0 pt-0.5 text-3xs tabular-nums text-ink-faint">{knightTimeLabel(message.createdAt)}</span>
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
        <span className="flex items-center">
          <KnightAvatar size="sm" className="size-5 sm:size-6" />
          <span className="sr-only">Knight</span>
        </span>
        <span className="font-normal text-ink-faint">live</span>
      </div>
      {streaming.text && (
        <div className="border-l-2 border-accent py-0.5 pl-2.5 text-sm leading-relaxed text-ink-body sm:pl-3.5">
          <KnightMarkdown text={streaming.text} />
        </div>
      )}
      <KnightVisuals visuals={streaming.visuals} />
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
  forceDayDividers = false,
  onDecide,
  feedback,
}: {
  messages: KnightDisplayMessage[];
  pendingCards: KnightPublicCard[];
  cardUpdates: Record<string, KnightCardUpdate>;
  busyCards: Record<string, "accept" | "deny">;
  streaming: KnightStreaming | null;
  /** Show day dividers even when the messages span only one day (e.g. yesterday preloaded above a fresh Today view). */
  forceDayDividers?: boolean;
  onDecide: (actionId: string, decision: "accept" | "deny") => void;
  /** Rating replies (👍 / 👎); without it, no rating controls show. */
  feedback?: Omit<KnightFeedbackHandlers, "acknowledged" | "acknowledge">;
}) {
  const [acknowledged, acknowledge] = useFeedbackAcknowledged();
  const handlers: KnightFeedbackHandlers | undefined = feedback ? { ...feedback, acknowledged, acknowledge } : undefined;
  // The pre-click notice sits on the newest saved reply, and only while nothing is streaming.
  const latestRateable = streaming ? undefined : messages.findLast((message) => isRateable(message) && !feedback?.gone[message.id])?.id;
  const pending = new Map(pendingCards.map((card) => [card.actionId, card]));
  const cards: CardProps = { pending, updates: cardUpdates, busy: busyCards, onDecide };
  // Cards waiting on the player that no message shows (a reply saved without them): kept at the end so
  // a reload never loses one.
  const shown = new Set(messages.flatMap((message) => (message.cards ?? []).map((card) => card.actionId)));
  const orphans = pendingCards.filter((card) => !shown.has(card.actionId));
  // Day dividers only once earlier days are loaded: a today-only chat stays clean.
  const days = messages.map((message) => dayKey(message.createdAt));
  const multiDay = forceDayDividers || new Set(days).size > 1;

  return (
    <ol aria-label="Conversation with Knight" className="flex flex-col gap-3.5 sm:gap-5">
      {messages.map((message, index) => (
        <Fragment key={message.id}>
          {multiDay && days[index] !== days[index - 1] && <DayDivider createdAt={message.createdAt} />}
          {message.role === "user" ? (
            <UserRow message={message} />
          ) : message.role === "system" ? (
            <SystemRow message={message} cards={cards} />
          ) : (
            <KnightRow message={message} cards={cards} feedback={handlers} latest={message.id === latestRateable} />
          )}
        </Fragment>
      ))}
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
