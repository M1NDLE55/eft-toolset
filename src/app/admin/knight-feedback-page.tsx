"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Download, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { KNIGHT_FEEDBACK_REASON_LABELS, KNIGHT_FEEDBACK_REASONS, type KnightFeedbackRating, type KnightFeedbackReason } from "@/app/lib/knight/api-types";
import type { KnightFeedbackDetail, KnightFeedbackSummary } from "@/app/lib/durable/knight-feedback-store";
import type { FeedbackSnapshot } from "@/app/lib/knight/feedback-snapshot";
import type { Metadata } from "@/app/lib/seo/metadata";
import { cn } from "@/lib/utils";

export const ADMIN_KNIGHT_FEEDBACK_METADATA: Metadata = {
  title: "Knight feedback",
  robots: { index: false, follow: false },
};

const API = "/api/admin/knight-feedback";

interface Filters {
  rating: KnightFeedbackRating | "";
  reason: KnightFeedbackReason | "";
  unreviewed: boolean;
  hasTrace: boolean;
}

type ListState =
  | { kind: "loading" }
  | { kind: "ready"; items: KnightFeedbackSummary[]; nextCursor: string | null; loadingMore: boolean }
  | { kind: "signed_out" }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

async function errorText(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { error?: string | { message?: string } };
    const message = typeof body.error === "string" ? body.error : body.error?.message;
    return message || fallback;
  } catch {
    return fallback;
  }
}

function listUrl(filters: Filters, cursor?: string) {
  const params = new URLSearchParams();
  if (filters.rating) params.set("rating", filters.rating);
  if (filters.reason) params.set("reason", filters.reason);
  if (filters.unreviewed) params.set("unreviewed", "1");
  if (filters.hasTrace) params.set("hasTrace", "1");
  if (cursor) params.set("cursor", cursor);
  params.set("limit", "25");
  return `${API}?${params}`;
}

async function loadPage(filters: Filters, cursor?: string): Promise<{ items: KnightFeedbackSummary[]; nextCursor: string | null } | Exclude<ListState, { kind: "ready" } | { kind: "loading" }>> {
  try {
    const response = await fetch(listUrl(filters, cursor), { cache: "no-store" });
    if (response.status === 401) return { kind: "signed_out" };
    if (response.status === 403 || response.status === 404) return { kind: "denied", message: await errorText(response, "Not found.") };
    if (!response.ok) return { kind: "error", message: await errorText(response, "The feedback couldn't be read.") };
    return (await response.json()) as { items: KnightFeedbackSummary[]; nextCursor: string | null };
  } catch {
    return { kind: "error", message: "The feedback couldn't be read." };
  }
}

const formatTime = (ms: number | null) => (ms === null ? "-" : new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }));

function RatingIcon({ rating }: { rating: KnightFeedbackRating }) {
  return rating === "up" ? (
    <ThumbsUp className="size-3.5 text-[#199e70]" aria-label="Helpful" />
  ) : (
    <ThumbsDown className="size-3.5 text-[#e66767]" aria-label="Unhelpful" />
  );
}

function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "warn" | "ok" }) {
  return (
    <span
      className={cn(
        "border px-1.5 py-0.5 text-3xs font-bold uppercase tracking-widest",
        tone === "warn" ? "border-amber-800/60 text-amber-300" : tone === "ok" ? "border-[#199e70]/60 text-[#5fd1a8]" : "border-line-3 text-ink-muted"
      )}
    >
      {children}
    </span>
  );
}

function FilterButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 border px-3 py-1.5 text-xs font-bold uppercase tracking-widest",
        active ? "border-accent bg-accent text-on-accent" : "border-line-3 text-ink-body hover:border-accent"
      )}
    >
      {children}
    </button>
  );
}

export function AdminKnightFeedbackPage() {
  const [filters, setFilters] = useState<Filters>({ rating: "", reason: "", unreviewed: false, hasTrace: false });
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadPage(filters).then((page) => {
      if (cancelled) return;
      setState("items" in page ? { kind: "ready", items: page.items, nextCursor: page.nextCursor, loadingMore: false } : page);
    });
    return () => {
      cancelled = true;
    };
  }, [filters]);

  const change = (next: Partial<Filters>) => {
    setState({ kind: "loading" });
    setFilters((current) => ({ ...current, ...next }));
  };

  const more = async () => {
    if (state.kind !== "ready" || !state.nextCursor || state.loadingMore) return;
    setState({ ...state, loadingMore: true });
    const page = await loadPage(filters, state.nextCursor);
    setState((current) => {
      if (current.kind !== "ready") return current;
      if (!("items" in page)) return { ...current, loadingMore: false };
      const seen = new Set(current.items.map((item) => item.id));
      return { kind: "ready", items: [...current.items, ...page.items.filter((item) => !seen.has(item.id))], nextCursor: page.nextCursor, loadingMore: false };
    });
  };

  const updateItem = (item: KnightFeedbackSummary) =>
    setState((current) => (current.kind === "ready" ? { ...current, items: current.items.map((entry) => (entry.id === item.id ? { ...entry, ...item } : entry)) } : current));
  const removeItem = (id: string) => {
    setState((current) => (current.kind === "ready" ? { ...current, items: current.items.filter((entry) => entry.id !== id) } : current));
    setSelected(null);
  };

  return (
    <main className="flex flex-1 justify-center p-4 pb-12">
      <div className="flex w-full max-w-6xl flex-col gap-6">
        <header className="flex flex-col gap-3 pt-6">
          <div>
            <h1 className="text-2xl font-black uppercase tracking-widest text-ink-title">Knight feedback</h1>
            <p className="text-xs text-ink-muted">
              Rated replies and the chat before them, redacted, kept 90 days. Shown as plain text. Admins only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Rating" className="flex gap-1">
              <FilterButton active={filters.rating === ""} onClick={() => change({ rating: "" })}>
                All
              </FilterButton>
              <FilterButton active={filters.rating === "up"} onClick={() => change({ rating: "up", reason: "" })}>
                <ThumbsUp className="size-3.5" aria-hidden /> <span className="sr-only">Helpful</span>
              </FilterButton>
              <FilterButton active={filters.rating === "down"} onClick={() => change({ rating: "down" })}>
                <ThumbsDown className="size-3.5" aria-hidden /> <span className="sr-only">Unhelpful</span>
              </FilterButton>
            </div>
            <label className="flex items-center gap-2 text-xs text-ink-body">
              <span className="sr-only">Reason</span>
              <select
                value={filters.reason}
                onChange={(event) => change({ reason: event.target.value as KnightFeedbackReason | "" })}
                className="border border-line-3 bg-raised px-2 py-1.5 text-xs text-ink-body"
              >
                <option value="">Any reason</option>
                {KNIGHT_FEEDBACK_REASONS.map((reason) => (
                  <option key={reason} value={reason}>
                    {KNIGHT_FEEDBACK_REASON_LABELS[reason]}
                  </option>
                ))}
              </select>
            </label>
            <FilterButton active={filters.unreviewed} onClick={() => change({ unreviewed: !filters.unreviewed })}>
              Unreviewed only
            </FilterButton>
            <FilterButton active={filters.hasTrace} onClick={() => change({ hasTrace: !filters.hasTrace })}>
              With trace
            </FilterButton>
          </div>
        </header>
        <Body state={state} selected={selected} onSelect={setSelected} onMore={() => void more()} onUpdate={updateItem} onDelete={removeItem} />
      </div>
    </main>
  );
}

function Body({
  state,
  selected,
  onSelect,
  onMore,
  onUpdate,
  onDelete,
}: {
  state: ListState;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onMore: () => void;
  onUpdate: (item: KnightFeedbackSummary) => void;
  onDelete: (id: string) => void;
}) {
  if (state.kind === "loading") return <p className="text-sm text-ink-muted">Loading…</p>;
  if (state.kind === "signed_out") {
    return (
      <p className="text-sm text-ink-body">
        Sign in with a reviewer account to see Knight feedback.{" "}
        <a href="/auth/sign-in" className="text-accent underline underline-offset-2">
          Sign in
        </a>
      </p>
    );
  }
  if (state.kind === "denied" || state.kind === "error") return <p className="text-sm text-[#e66767]">{state.message}</p>;
  if (state.items.length === 0) return <p className="text-sm text-ink-muted">No feedback matches.</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section aria-label="Feedback" className="flex flex-col gap-2">
        <ul className="flex flex-col gap-2">
          {state.items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={selected === item.id}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "flex w-full flex-col gap-1.5 border bg-raised p-3 text-left",
                  selected === item.id ? "border-accent" : "border-line-2 hover:border-line-3"
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <RatingIcon rating={item.rating} />
                  {item.reason ? <Badge>{KNIGHT_FEEDBACK_REASON_LABELS[item.reason]}</Badge> : null}
                  {item.reviewedAt ? <Badge tone="ok">Reviewed</Badge> : null}
                  {!item.hasTrace ? <Badge tone="warn">Trace expired</Badge> : null}
                  <span className="ml-auto text-3xs tabular-nums text-ink-faint">{formatTime(item.ratedAt)}</span>
                </span>
                {item.preview.question ? <span className="line-clamp-2 text-xs whitespace-pre-wrap text-ink-mid">Q: {item.preview.question}</span> : null}
                {item.preview.reply ? <span className="line-clamp-3 text-xs whitespace-pre-wrap text-ink-body">A: {item.preview.reply}</span> : null}
                {item.comment ? <span className="line-clamp-2 text-xs whitespace-pre-wrap text-ink-dim">Note: {item.comment}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {state.nextCursor ? (
          <button
            type="button"
            onClick={onMore}
            disabled={state.loadingMore}
            className="border border-line-3 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-ink-body hover:border-accent disabled:opacity-60"
          >
            {state.loadingMore ? "Loading…" : "Load more"}
          </button>
        ) : null}
      </section>
      {selected ? <Detail key={selected} id={selected} onUpdate={onUpdate} onDelete={onDelete} /> : <p className="text-sm text-ink-muted">Pick a report to read it.</p>}
    </div>
  );
}

type DetailState = { kind: "loading" } | { kind: "ready"; item: KnightFeedbackDetail; busy: boolean; error: string | null } | { kind: "error"; message: string };

function Detail({ id, onUpdate, onDelete }: { id: string; onUpdate: (item: KnightFeedbackSummary) => void; onDelete: (id: string) => void }) {
  const [state, setState] = useState<DetailState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`${API}/${encodeURIComponent(id)}`, { cache: "no-store" });
        const next: DetailState = response.ok
          ? { kind: "ready", item: (await response.json()) as KnightFeedbackDetail, busy: false, error: null }
          : { kind: "error", message: await errorText(response, "That report couldn't be read.") };
        if (!cancelled) setState(next);
      } catch {
        if (!cancelled) setState({ kind: "error", message: "That report couldn't be read." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (state.kind === "loading") return <p className="text-sm text-ink-muted">Loading…</p>;
  if (state.kind === "error") return <p className="text-sm text-[#e66767]">{state.message}</p>;
  const { item } = state;
  const snapshot = item.snapshot as Partial<FeedbackSnapshot> | null;

  const mutate = async (init: RequestInit, done: (response: Response) => Promise<void>) => {
    setState({ ...state, busy: true, error: null });
    try {
      const response = await fetch(`${API}/${encodeURIComponent(id)}`, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
      if (!response.ok) {
        const message = await errorText(response, "That didn't work.");
        setState((current) => (current.kind === "ready" ? { ...current, busy: false, error: message } : current));
        return;
      }
      await done(response);
    } catch {
      setState((current) => (current.kind === "ready" ? { ...current, busy: false, error: "That didn't work." } : current));
    }
  };

  const toggleReviewed = () =>
    mutate({ method: "PATCH", body: JSON.stringify({ reviewed: item.reviewedAt === null }) }, async (response) => {
      const next = (await response.json()) as KnightFeedbackDetail;
      setState({ kind: "ready", item: next, busy: false, error: null });
      onUpdate(next);
    });

  const remove = () => {
    if (!window.confirm("Delete this feedback report? This can't be undone.")) return;
    void mutate({ method: "DELETE" }, async () => onDelete(id));
  };

  const download = () => {
    const blob = new Blob([JSON.stringify(item, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `knight-feedback-${item.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-label="Report" className="flex min-w-0 flex-col gap-4 border border-line-2 bg-raised p-4">
      <header className="flex flex-wrap items-center gap-2">
        <RatingIcon rating={item.rating} />
        {item.reason ? <Badge>{KNIGHT_FEEDBACK_REASON_LABELS[item.reason]}</Badge> : null}
        {item.reviewedAt ? <Badge tone="ok">Reviewed</Badge> : <Badge>Unreviewed</Badge>}
        {!item.hasTrace ? <Badge tone="warn">Trace expired</Badge> : null}
        {item.contextTrimmed > 0 ? <Badge tone="warn">{item.contextTrimmed} earlier messages trimmed</Badge> : null}
        <span className="ml-auto flex flex-wrap gap-1">
          <button
            type="button"
            disabled={state.busy}
            onClick={() => void toggleReviewed()}
            className="border border-line-3 px-2.5 py-1 text-2xs font-bold uppercase tracking-widest text-ink-body hover:border-accent disabled:opacity-60"
          >
            {item.reviewedAt ? "Mark unreviewed" : "Mark reviewed"}
          </button>
          <button
            type="button"
            onClick={download}
            className="flex items-center gap-1 border border-line-3 px-2.5 py-1 text-2xs font-bold uppercase tracking-widest text-ink-body hover:border-accent"
          >
            <Download className="size-3" aria-hidden /> JSON
          </button>
          <button
            type="button"
            disabled={state.busy}
            onClick={remove}
            className="flex items-center gap-1 border border-red-900/60 px-2.5 py-1 text-2xs font-bold uppercase tracking-widest text-red-300 hover:border-red-500 disabled:opacity-60"
          >
            <Trash2 className="size-3" aria-hidden /> Delete
          </button>
        </span>
      </header>
      {state.error ? <p className="text-xs text-[#e66767]">{state.error}</p> : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-ink-muted">Rated</dt>
        <dd className="tabular-nums text-ink-body">{formatTime(item.ratedAt)}</dd>
        <dt className="text-ink-muted">Updated</dt>
        <dd className="tabular-nums text-ink-body">{formatTime(item.updatedAt)}</dd>
        <dt className="text-ink-muted">Reply sent</dt>
        <dd className="tabular-nums text-ink-body">{formatTime(item.messageCreatedAt)}</dd>
        <dt className="text-ink-muted">Reviewed</dt>
        <dd className="tabular-nums text-ink-body">{formatTime(item.reviewedAt)}</dd>
        <dt className="text-ink-muted">Id</dt>
        <dd className="font-mono text-ink-dim [overflow-wrap:anywhere]">{item.id}</dd>
      </dl>
      {item.comment ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-2xs font-bold uppercase tracking-widest text-accent">Player note</h3>
          <p className="border border-line/70 bg-well px-3 py-2 text-xs whitespace-pre-wrap text-ink-body [overflow-wrap:anywhere]">{item.comment}</p>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <h3 className="text-2xs font-bold uppercase tracking-widest text-accent">Conversation ({snapshot?.messages?.length ?? 0} messages)</h3>
        <ol className="flex flex-col gap-2">
          {(snapshot?.messages ?? []).map((message) => (
            <li
              key={message.id}
              className={cn(
                "flex flex-col gap-1 border px-3 py-2",
                message.id === snapshot?.ratedMessageId ? "border-accent" : "border-line/70",
                message.role === "user" ? "bg-well" : "bg-raised"
              )}
            >
              <span className="flex items-center gap-2 text-3xs uppercase tracking-widest text-ink-muted">
                {message.role}
                <span className="tabular-nums text-ink-faint">{formatTime(message.createdAt)}</span>
                {message.id === snapshot?.ratedMessageId ? <Badge>Rated reply</Badge> : null}
              </span>
              <p className="text-xs whitespace-pre-wrap text-ink-body [overflow-wrap:anywhere]">{message.content}</p>
              {message.toolsUsed?.length ? <p className="text-3xs text-ink-faint">Tools: {message.toolsUsed.join(", ")}</p> : null}
              {message.cards?.length ? <JsonBlock label="Confirmation cards" value={message.cards} /> : null}
              {message.visuals?.length ? <JsonBlock label="Visuals" value={message.visuals} /> : null}
            </li>
          ))}
        </ol>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-2xs font-bold uppercase tracking-widest text-accent">Turn trace</h3>
        {snapshot?.trace ? <JsonBlock label="Trace" value={snapshot.trace} open /> : <Badge tone="warn">Trace expired</Badge>}
        {snapshot?.earlierTraces ? <JsonBlock label="Earlier turns' tool calls" value={snapshot.earlierTraces} /> : null}
      </div>
    </section>
  );
}

/** Data shown as formatted JSON text: never rendered as markup or links. */
function JsonBlock({ label, value, open = false }: { label: string; value: unknown; open?: boolean }) {
  return (
    <details open={open} className="text-xs">
      <summary className="cursor-pointer text-ink-muted">{label}</summary>
      <pre className="mt-1 max-h-[32rem] overflow-auto border border-line/70 bg-well p-2 text-3xs leading-relaxed whitespace-pre-wrap text-ink-body [overflow-wrap:anywhere]">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}
