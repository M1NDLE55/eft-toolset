import type { Metadata } from "@/app/lib/seo/metadata";
import { MapsHome } from "@/app/components/maps/maps-home";
import { FaqSection } from "@/app/components/seo/faq-section";
import { JsonLd, faqPage, webApplication } from "@/app/components/seo/json-ld";
import { MAPS_DESCRIPTION, MAPS_TITLE } from "@/app/lib/seo/site-copy";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { undrawnMaps } from "@/app/lib/maps/undrawn";

export const MAPS_PAGE_METADATA: Metadata = {
  title: MAPS_TITLE,
  description: MAPS_DESCRIPTION,
  alternates: { canonical: "/maps" },
};

const FAQ = [
  {
    question: "Which Tarkov maps are included?",
    answer:
      `All of them: ${mapConfigs.map((map) => map.name).join(", ")}.` +
      undrawnMaps
        .map((map) =>
          map.floorPlan
            ? ` ${map.name} has no interactive map yet, so its page shows the game's floor plan picture and lists what tarkov.dev has published for it instead.`
            : ` ${map.name} has no drawn map yet, so its page lists what tarkov.dev has published for it instead.`
        )
        .join(""),
  },
  {
    question: "Does the map show extracts and boss spawns?",
    answer:
      "Yes. Each map has layers for PMC and Scav extracts, transits, spawns, bosses, keys and locks, hazards and loot, with names on the map. Each map page also lists its extracts, bosses and keys.",
  },
  {
    question: "Can I draw on the maps?",
    answer:
      "Yes. Open any map and draw straight away: routes with distances, freehand lines, arrows and notes, on every level. Save what you drew as a sketch, or share it with a link.",
  },
  {
    question: "How do I plan a raid with my quests?",
    answer:
      "Use Raid Briefing: pick a map and the quests you want to do there, and it puts the map, each quest's objectives and the items you need on one page, live for your squad.",
  },
  {
    question: "Are the maps free?",
    answer: "Yes. They're free, need no account, and work on desktop and mobile.",
  },
];

export function MapsPage() {
  return (
    <>
      <JsonLd data={webApplication({ name: "EFT Toolset Interactive Maps", path: "/maps", description: MAPS_DESCRIPTION })} />
      <JsonLd data={faqPage(FAQ)} />
      <MapsHome>
        <FaqSection id="maps-faq" title="Map questions" entries={FAQ} />
      </MapsHome>
    </>
  );
}
