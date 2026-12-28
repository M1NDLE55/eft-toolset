import type { Metadata } from "@/app/lib/seo/metadata";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, PAGE_TEXT, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { CURRENT_SEASON } from "@/app/lib/prices/seasonal-market";
import type { Season } from "@/app/lib/season/season";
import { ModifierIcon, ModifierPicker, ModifierText } from "./modifier-picker";

const TITLE = "Tarkov Season 2 UNTAR Control: Modifiers, Rules & Dates";
const DESCRIPTION =
  "Escape from Tarkov Season 2, UNTAR Control: when it started and ends, the global modifiers everyone plays with, and every personal modifier with its points and what it can't be combined with. Plan your picks with the points calculator.";

export const SEASON_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/season" },
  openGraph: {
    title: `${TITLE} | EFT Toolset`,
    description: DESCRIPTION,
    url: "/season",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
};

// The rules below are from the patch notes that introduced seasons (update 1.1.0.0), as the wiki's
// Changelog page has them.
const FAQ = [
  {
    question: "Does a new season wipe my PVP or PVE character?",
    answer:
      "No. The seasonal character is a separate profile on its own servers, independent of your permanent PVP and PVE characters. Only the seasonal character's progress is reset when a new season starts.",
  },
  {
    question: "Do I have to pick personal modifiers?",
    answer:
      "No, they're optional. If you do pick some, your points balance must be zero or higher before you can create the character: negative modifiers give points and positive modifiers use them.",
  },
  {
    question: "Can I turn off a global modifier?",
    answer: "No. Global modifiers apply to every seasonal character and can't be changed or turned off.",
  },
];

function formatDate(time: number) {
  return new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function SeasonPage({ season }: { season: Season | null }) {
  const facts = [
    { label: "Started", value: formatDate(CURRENT_SEASON.marketOpenedAt) },
    ...(season?.end ? [{ label: "Ends", value: formatDate(season.end) }] : []),
  ];
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd data={breadcrumbList([{ name: "EFT Toolset", path: "/" }, { name: "Season 2: UNTAR Control", path: "/season" }])} />
      <JsonLd data={faqPage(FAQ)} />
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
        <PageHeader
          className="min-w-0 flex-1"
          eyebrow="Tarkov Season 2"
          title="UNTAR Control"
          intro="A season is a fresh start: a separate PVP character on its own servers, with its own rules, that resets when the next season begins. In this one, UN troops hold parts of Tarkov."
        >
          <dl className="flex flex-wrap gap-x-8 gap-y-3 pt-1">
            {facts.map((fact) => (
              <div key={fact.label} className="flex flex-col gap-0.5">
                <dt className="text-3xs font-bold uppercase tracking-widest text-ink-low">{fact.label}</dt>
                <dd className="text-sm font-semibold text-ink-title">{fact.value}</dd>
              </div>
            ))}
          </dl>
          <p className={PAGE_TEXT}>
            See the{" "}
            <Link href="/flea-market/seasonal" className="text-accent-hi underline underline-offset-2">
              seasonal flea market prices
            </Link>
            , or switch the game mode to Season and open the{" "}
            <Link href="/maps" className="text-accent-hi underline underline-offset-2">
              maps
            </Link>{" "}
            to see where UN troops spawn.
          </p>
        </PageHeader>
        {season?.image && (
          <Image src={season.image} alt="" width={320} height={180} className="h-auto w-full max-w-80 border border-line object-cover max-md:hidden" />
        )}
      </div>

      {season ? (
        <>
          {season.global.length > 0 && (
            <section aria-labelledby="global-modifiers" className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <h2 id="global-modifiers" className={SECTION_HEADING}>
                  Global modifiers
                </h2>
                <p className={PAGE_TEXT}>These apply to every seasonal character. You can&apos;t turn them off.</p>
              </div>
              <ul className="grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
                {season.global.map((modifier) => (
                  <li key={modifier.id} className="flex gap-3 bg-panel p-3">
                    <ModifierIcon modifier={modifier} />
                    <ModifierText modifier={modifier} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {season.personal.length > 0 && <ModifierPicker modifiers={season.personal} />}
        </>
      ) : (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          The season&apos;s modifiers are temporarily unavailable. Try again in a moment.
        </p>
      )}

      <FaqSection id="season-faq" title="Season questions" entries={FAQ} />
    </div>
  );
}
