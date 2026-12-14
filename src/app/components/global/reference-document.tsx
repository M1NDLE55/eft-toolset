import type { ReactNode } from "react";
import { ArrowUp, ChevronDown } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader } from "./page-header";

type Section = {
  id: string;
  heading: string;
  content: ReactNode;
  category?: string;
  licence?: string;
};

export function ReferenceDocument({
  title,
  intro,
  sections,
  related,
}: {
  title: string;
  intro: string;
  sections: readonly Section[];
  related: { href: string; label: string };
}) {
  return (
    <main className={PAGE_MAIN}>
      <article id="overview" className={PAGE_COLUMN + " scroll-mt-20"}>
        <PageHeader
          title={title}
          intro={intro}
          eyebrow={
            <Link className="text-accent-hi hover:underline" href={related.href}>
              {related.label} ↗
            </Link>
          }
        />
        <details className="group border-y border-line-2 bg-panel">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 text-sm font-bold text-ink-strong hover:bg-raised [&::-webkit-details-marker]:hidden">
            Contents
            <span className="ml-auto text-xs font-normal text-ink-muted">{sections.length} sections</span>
            <ChevronDown aria-hidden className="size-4 text-accent group-open:rotate-180" />
          </summary>
          <nav aria-label="Contents" className="border-t border-line px-4 py-2">
            <ol className="grid gap-x-6 sm:grid-cols-2">
              {sections.map(({ id, heading }, index) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="flex min-h-11 items-baseline gap-3 py-2.5 text-sm text-ink-body hover:text-accent-hi"
                  >
                    <span className="font-mono text-xs text-accent">{String(index + 1).padStart(2, "0")}</span>
                    {heading}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </details>
        <div className="divide-y divide-line-2">
          {sections.map(({ id, heading, content, category, licence }, index) => (
            <section
              key={id}
              id={id}
              aria-labelledby={id + "-title"}
              className="scroll-mt-20 py-7 first:pt-0 last:pb-0"
            >
              <header className="mb-3 flex items-baseline gap-3 sm:gap-5">
                <span aria-hidden className="font-mono text-sm text-accent">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h2 id={id + "-title"} className="text-lg font-bold leading-snug text-ink-strong">
                  {heading}
                </h2>
              </header>
              <div className="max-w-[70ch] space-y-4 text-sm leading-7 text-ink-body sm:ml-9 sm:text-[length:var(--text-base)] marker:text-accent">
                {licence && (
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className="text-ink-muted">{category}</span>
                    <span className="border-l border-accent-line pl-3 text-accent-hi">{licence}</span>
                  </p>
                )}
                {content}
              </div>
            </section>
          ))}
        </div>
        <a
          href="#overview"
          className="flex min-h-11 items-center justify-end gap-2 border-t border-line-2 text-sm text-accent-hi hover:underline"
        >
          Back to top <ArrowUp aria-hidden className="size-4" />
        </a>
      </article>
    </main>
  );
}
