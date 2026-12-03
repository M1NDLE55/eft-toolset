import type { FaqEntry } from "@/app/lib/seo/item";

/** A page's visible questions and answers, matching its FAQ structured data. */
export function FaqSection({ id, title, entries }: { id: string; title: string; entries: FaqEntry[] }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-xs font-bold uppercase tracking-widest text-accent">
        {title}
      </h2>
      <dl className="flex flex-col divide-y divide-line border border-line bg-panel">
        {entries.map((entry) => (
          <div key={entry.question} className="flex flex-col gap-1 px-3 py-2.5">
            <dt className="text-sm font-semibold text-ink-strong">{entry.question}</dt>
            <dd className="text-sm text-ink-mid">{entry.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
