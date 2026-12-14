import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { QuestsPageFromUrl } from "@/app/components/quests/quests-page-from-url";
import { FaqSection } from "@/app/components/seo/faq-section";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import type { GameMode } from "@/components/game-mode/mode";
import { QUEST_HUB_DESCRIPTION, QUEST_HUB_NAME, QUEST_HUB_TITLE, questHubFaq } from "@/app/lib/seo/quests";
import type { QuestList } from "@/app/lib/quests/types";
import { PAGE_COLUMN } from "@/app/components/global/page-header";
import { AboutHeader } from "@/app/components/quests/phone-about";
import { cn } from "@/lib/utils";
import { KnightStrip } from "@/app/components/home/knight-strip";

export const questsHubMetadata: Metadata = {
  title: QUEST_HUB_TITLE,
  description: QUEST_HUB_DESCRIPTION,
  alternates: { canonical: "/quests" },
  openGraph: {
    title: `${QUEST_HUB_TITLE} | EFT Toolset`,
    description: QUEST_HUB_DESCRIPTION,
    url: "/quests",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
  twitter: { card: "summary_large_image", title: `${QUEST_HUB_TITLE} | EFT Toolset`, description: QUEST_HUB_DESCRIPTION },
};

/** The quest hub, rendered with the visitor's game mode's quest list. */
export function QuestsHub({
  loaded,
}: {
  loaded: { gameMode: GameMode; list: QuestList; renderedAt: number; gunsmithSlugs?: string[] };
}) {
  const faq = questHubFaq(loaded.list);
  return (
    <div className={cn(PAGE_COLUMN, "max-sm:gap-5")}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: QUEST_HUB_NAME, path: "/quests" },
        ])}
      />
      <JsonLd data={faqPage(faq)} />
      <AboutHeader title="Tarkov quests" label="About the quest tracker">
        Mark quests complete to see what opens next and which items to keep. Each game mode tracks progress separately. Browse{" "}
        <Link href="/keys" className="text-accent-hi underline underline-offset-2">
          keys by map
        </Link>{" "}
        and ready{" "}
        <Link href="/gun-builder/gunsmith" className="text-accent-hi underline underline-offset-2">
          Gunsmith builds
        </Link>
        .
      </AboutHeader>
      <KnightStrip layout="quests" />
      <QuestsPageFromUrl initial={loaded} gunsmithSlugs={loaded.gunsmithSlugs} />
      <FaqSection id="quests-faq" title="Quest tracker questions" entries={faq} />
    </div>
  );
}
