import type { Metadata } from "@/app/lib/seo/metadata";
import { GunsmithView } from "@/app/components/gun-builder/gunsmith-view";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import type { GameMode } from "@/components/game-mode/mode";
import type { GunsmithTaskSummary, GunsmithTaskView } from "@/app/lib/builds/gunsmith-pages";
import { GUNSMITH_HUB_NAME, gunsmithFaq } from "@/app/lib/seo/gunsmith";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN } from "@/app/components/global/page-header";

export interface GunsmithPageData {
  gameMode: GameMode;
  slug: string;
  view: GunsmithTaskView;
  /** The tasks before and after it in the list. */
  previous: GunsmithTaskSummary | null;
  next: GunsmithTaskSummary | null;
  metadata: Metadata;
}

export function GunsmithPage({ data: { gameMode, slug, view, previous, next } }: { data: GunsmithPageData }) {
  const { task } = view;
  const faq = gunsmithFaq(view);
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Gun builder", path: "/gun-builder" },
          { name: GUNSMITH_HUB_NAME, path: "/gun-builder/gunsmith" },
          { name: task.name, path: `/gun-builder/gunsmith/${slug}` },
        ])}
      />
      {faq.length > 0 && <JsonLd data={faqPage(faq)} />}
      <GunsmithView gameMode={gameMode} slug={slug} view={view} previous={previous} next={next} />
      {faq.length > 0 && (
        <FaqSection id="gunsmith-faq" title={`${task.name} questions`} entries={faq} />
      )}
    </div>
  );
}
