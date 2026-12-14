import type { Metadata } from "@/app/lib/seo/metadata";
import { AmmoChartClient } from "@/app/components/reference/ammo-chart-client";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { ServerModeNote } from "@/components/game-mode/server-mode-note";
import type { GameMode } from "@/components/game-mode/mode";
import { AMMO_HUB_DESCRIPTION, AMMO_HUB_TITLE, bestByCaliber, type Caliber } from "@/app/lib/seo/ammo";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";

export const ammoHubMetadata: Metadata = {
  title: AMMO_HUB_TITLE,
  description: AMMO_HUB_DESCRIPTION,
  alternates: { canonical: "/ammo" },
  openGraph: {
    title: `${AMMO_HUB_TITLE} | EFT Toolset`,
    description: AMMO_HUB_DESCRIPTION,
    url: "/ammo",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
};

const COMMON = ["545x39", "556x45NATO", "762x39", "762x51", "762x54R", "9x19PARA", "12g"];

export interface AmmoHubData {
  gameMode: GameMode;
  calibers: Caliber[];
}

/** The ammo chart, rendered for the visitor's game mode. */
export function AmmoHub({ data: { gameMode, calibers } }: { data: AmmoHubData }) {
  const best = bestByCaliber(calibers, COMMON);
  const faq = [
    ...(best.length
      ? [
          {
            question: "What is the best ammo in Tarkov?",
            answer: `Against armor, the highest-penetration rounds of the common calibres are ${best.join(", ")}. Open a calibre for every round and its price.`,
          },
        ]
      : []),
    {
      question: "What do penetration and armor damage mean?",
      answer:
        "Penetration is how well a round goes through armor: the higher it is compared with the armor's class and condition, the more likely it goes through. Armor damage is how much of the round's damage the armor's durability takes when it's hit.",
    },
    {
      question: "Are the ammo prices live?",
      answer:
        "Yes. Each round shows the cheapest current price from a trader or the flea market, for PVP, PVE or seasonal PVP depending on the switch in the header. Rounds no one sells are marked loot only.",
    },
  ];
  return (
    <div className={`${PAGE_COLUMN} max-sm:gap-5`}>
      <JsonLd data={breadcrumbList([{ name: "EFT Toolset", path: "/" }, { name: "Ammo chart", path: "/ammo" }])} />
      <JsonLd data={faqPage(faq)} />
      <PageHeader
        className="max-sm:gap-2"
        title="Tarkov ammo chart"
        intro={
          <>
            {/* Phones get one short line so the rounds start on the first screen. */}
            <span className="sm:hidden">Every Tarkov round by penetration, damage and live price. </span>
            <span className="max-sm:hidden">
              Search, filter and compare every Escape from Tarkov round by penetration, armor class effectiveness,
              damage, velocity, recoil and live trader or flea prices.{" "}
            </span>
            <ServerModeNote rendered={gameMode} />{" "}
            {/* Inline at the end of the intro rather than a row of its own, so a phone's rounds still start on the first screen. */}
            <AskKnightLink
              prompt="What ammo should I run for my trader level?"
              label="Ask Knight what to run"
              variant="subtle"
              className="align-middle sm:min-h-0"
            />
          </>
        }
      />
      {calibers.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          Ammo data is temporarily unavailable. Try again in a moment.
        </p>
      ) : (
        <AmmoChartClient gameMode={gameMode} calibers={calibers} />
      )}
      <FaqSection id="ammo-faq" title="Ammo questions" entries={faq} />
    </div>
  );
}
