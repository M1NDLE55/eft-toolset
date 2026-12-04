import type { Metadata } from "@/app/lib/seo/metadata";
import { BriefingHome } from "@/app/components/briefing/briefing-home";
import { FaqSection } from "@/app/components/seo/faq-section";
import { JsonLd, faqPage, webApplication } from "@/app/components/seo/json-ld";
import { BRIEFING_DESCRIPTION, BRIEFING_TITLE } from "@/app/lib/seo/site-copy";

export const BRIEFING_PAGE_METADATA: Metadata = {
  title: BRIEFING_TITLE,
  description: BRIEFING_DESCRIPTION,
  alternates: { canonical: "/briefing" },
};

const FAQ = [
  {
    question: "What does Raid Briefing do?",
    answer:
      "It puts everything for one raid on one page. Pick the map and the quests you're doing there, and you get the map with the quests' objectives marked, a tab per quest with its steps, keys and items, and a list of everything to bring with prices.",
  },
  {
    question: "Do I have to save a briefing?",
    answer:
      "No. Start one, use it, and discard it when you're done; it waits in your browser until then. Save it if you want to come back to it.",
  },
  {
    question: "Can my squad see the same briefing?",
    answer:
      "Yes. Signed in, press Share live and invite them: everyone sees the same map, drawings and quests as they change, and editors can add to them.",
  },
  {
    question: "Does it know which quests I can do?",
    answer:
      "It uses the progress you track on the Quests page: quests you can take now are listed first, and ticking objectives in a briefing updates your progress.",
  },
  {
    question: "Is Raid Briefing free?",
    answer: "Yes. It's free and works on desktop and mobile. Sharing live needs a free account.",
  },
];

export function BriefingPage() {
  return (
    <>
      <JsonLd data={webApplication({ name: "EFT Toolset Raid Briefing", path: "/briefing", description: BRIEFING_DESCRIPTION })} />
      <JsonLd data={faqPage(FAQ)} />
      <BriefingHome>
        <FaqSection id="briefing-faq" title="Raid Briefing questions" entries={FAQ} />
      </BriefingHome>
    </>
  );
}
