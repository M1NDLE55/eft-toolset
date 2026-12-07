import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { RecentItems } from "@/app/components/item/scouted-items";
import { PriceHighlightTables } from "@/app/components/item/price-highlights";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import type { PriceHighlights } from "@/app/lib/api/tarkov-server";
import type { GameMode } from "@/components/game-mode/mode";
import { ITEM_HUB_DESCRIPTION, ITEM_HUB_NAME, ITEM_HUB_TITLE } from "@/app/lib/seo/site-copy";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";

export const itemHubMetadata: Metadata = {
  title: ITEM_HUB_TITLE,
  description: ITEM_HUB_DESCRIPTION,
  alternates: { canonical: "/item" },
};

const FAQ = [
  {
    question: "How often do Tarkov flea market prices update?",
    answer:
      "Prices come from tarkov.dev, which updates flea market prices about every ten minutes. EFT Toolset fetches them as soon as tarkov.dev publishes, and open pages update by themselves, so item pages track what players are listing at.",
  },
  {
    question: "What is the best price to sell an item for?",
    answer:
      "Each item page compares the flea market, after its listing fee, with every trader that buys the item and marks the best. The flea market usually pays more, but traders pay instantly with no fee and no flea level requirement.",
  },
  {
    question: "What does price per slot mean?",
    answer:
      "Price per slot is the best sell price divided by the inventory slots an item takes. It is the quickest way to decide what to keep in a full backpack: a 1×1 item worth 60,000 ₽ beats a 2×2 item worth 200,000 ₽.",
  },
  {
    question: "Are PVE flea market prices different from PVP?",
    answer:
      "Yes. PVE has its own flea market and economy, so prices can differ a lot. Use the PVP / PVE switch in the header and every price on the site changes to that mode.",
  },
  {
    question: "Should I keep an item for quests or the hideout?",
    answer:
      "Every item page lists the tasks and hideout upgrades that need the item, how many, and whether they must be found in raid, so you know whether to keep it or sell it.",
  },
];

export interface ItemHubData {
  gameMode: GameMode;
  highlights: PriceHighlights;
}

/** The price hub, rendered for the visitor's game mode. */
export function ItemHub({ data: { gameMode, highlights } }: { data: ItemHubData }) {
  return (
    <>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: ITEM_HUB_NAME, path: "/item" },
        ])}
      />
      <JsonLd data={faqPage(FAQ)} />
      <div data-item-hub className={PAGE_COLUMN}>
        <PageHeader
          title="Tarkov flea market prices"
          intro={
            <>
              Live flea market and trader prices for every Escape from Tarkov item, in PVP, PVE and seasonal PVP. Search any item to see
              what it sells for, the best place to sell it after the flea fee, its value per slot, and every task, hideout
              upgrade, barter and craft that needs it. Press <kbd className="border border-line-2 px-1 text-2xs">/</kbd>{" "}
              anywhere to search. Playing PVE or the season? See the{" "}
              <Link href="/flea-market/pve" className="text-accent-hi underline underline-offset-2">
                PVE
              </Link>{" "}
              and{" "}
              <Link href="/flea-market/seasonal" className="text-accent-hi underline underline-offset-2">
                seasonal
              </Link>{" "}
              flea market prices.
            </>
          }
        />
        <RecentItems />
        <PriceHighlightTables gameMode={gameMode} highlights={highlights} />
        <FaqSection id="price-faq" title="Flea market price questions" entries={FAQ} />
      </div>
    </>
  );
}
