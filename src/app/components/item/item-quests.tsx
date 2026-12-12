import type { ReactNode } from "react";
import Link from "@/app/lib/navigation/link";
import { heading } from "@/app/components/quests/quest-bits";
import { levelLabel } from "@/app/lib/quests/display";
import type { ItemQuestKey, ItemQuests } from "@/app/lib/quests/item-quests";
import type { QuestSummary } from "@/app/lib/quests/types";

/** Rows shown before the rest fold into "Show more"; the folded ones stay in the page. */
const SHOWN = 12;

function QuestSection({ id, title, total, children }: { id: string; title: string; total: number; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className={heading}>
          {title}
        </h2>
        <span className="text-3xs uppercase tracking-widest text-ink-dim">
          {total} {total === 1 ? "quest" : "quests"}
        </span>
      </div>
      {children}
    </section>
  );
}

function Rows<T>({ rows, render }: { rows: T[]; render: (row: T) => ReactNode }) {
  const list = "grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3";
  const rest = rows.slice(SHOWN);
  return (
    <>
      <ul className={list}>{rows.slice(0, SHOWN).map(render)}</ul>
      {rest.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-2xs font-bold uppercase tracking-widest text-accent-hi max-sm:py-3">
            Show {rest.length} more
          </summary>
          <ul className={`${list} mt-2`}>{rest.map(render)}</ul>
        </details>
      )}
    </>
  );
}

function QuestTitle({ quest, name, hint }: { quest: QuestSummary; name: string; hint: string | null }) {
  const level = levelLabel(quest.minPlayerLevel);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {/* On phones the whole row is the link's target, not just its line of text. */}
      <Link
        href={`/quests/${quest.slug}`}
        className="text-sm text-ink underline-offset-2 hover:text-ink-title hover:underline max-sm:after:absolute max-sm:after:inset-0"
      >
        {name}
      </Link>
      <span className="text-2xs text-ink-low">
        {[quest.trader, level ?? "Any level", hint].filter(Boolean).join(" · ")}
      </span>
    </span>
  );
}

function KeyRow(row: ItemQuestKey) {
  return (
    <li key={row.quest.id} className="relative flex items-start justify-between gap-3 border border-line bg-panel px-3 py-2">
      <QuestTitle quest={row.quest} name={row.name} hint={row.hint} />
      {row.maps.length > 0 && <span className="shrink-0 text-right text-2xs text-ink-muted">{row.maps.join(", ")}</span>}
    </li>
  );
}

/**
 * The quests that use an item as a key, with links to their pages. The server page renders it, so it's in
 * the page whatever cards the visitor's layout shows. Quests that need the item handed over are the
 * "Used in tasks" card's.
 */
export function ItemQuestLinks({ quests }: { quests: ItemQuests }) {
  if (quests.keys.length === 0) return null;
  return (
    <div className="flex flex-col gap-6 pt-2">
      <QuestSection id="item-used-in-quests" title="Used in quests" total={quests.keys.length}>
        <Rows rows={quests.keys} render={KeyRow} />
      </QuestSection>
    </div>
  );
}
