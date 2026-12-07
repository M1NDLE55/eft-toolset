import { ChevronRight } from "lucide-react";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import type { FaqEntry } from "@/app/lib/seo/item";

/**
 * A page's questions and answers, matching its FAQ structured data: one line per question, its
 * answer opening underneath. The answers stay in the page while closed, so search engines still read them.
 */
export function FaqSection({ id, title, entries }: { id: string; title: string; entries: FaqEntry[] }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className={SECTION_HEADING}>
        {title}
      </h2>
      <div className="flex flex-col divide-y divide-line border-y border-line">
        {entries.map((entry) => (
          <details key={entry.question} className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-2.5 text-sm text-ink-soft hover:text-ink-strong focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-low transition-transform group-open:rotate-90 motion-reduce:transition-none" />
              <span className="group-open:text-ink-strong">{entry.question}</span>
            </summary>
            <p className="max-w-3xl pb-3 pl-5.5 text-sm leading-relaxed text-ink-mid">{entry.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
