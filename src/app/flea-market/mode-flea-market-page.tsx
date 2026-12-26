import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { FixedModePriceTables } from "@/app/components/item/price-highlights";
import { ModeItemSearch } from "@/app/components/item/mode-item-search";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import type { PriceHighlights } from "@/app/lib/api/tarkov-server";
import { UseModeButton } from "@/components/game-mode/use-mode-button";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PageHeader } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";

/** The modes with a flea market page of their own; PVP's prices are on /item. */
export type FleaMarketMode = "pve" | "pvp-season";

interface ModePage {
  path: string;
  /** How the page names the mode in its text. */
  name: string;
  title: string;
  description: string;
  intro: string;
  /** In place of intro while the mode has no flea prices (a season's first hours): no "live" claim. */
  introWithoutFlea?: string;
  faq: { question: string; answer: string }[];
}

const UPDATES = {
  answer:
    "Prices come from tarkov.dev, which updates them about every ten minutes. EFT Toolset fetches them as soon as tarkov.dev publishes, and an open page updates by itself.",
};
const WHAT_TO_SELL =
  "Check the tables below for the items worth most per inventory slot, then open an item to see whether a task or hideout upgrade still needs it before you sell.";

export const FLEA_MARKET_PAGES: Record<FleaMarketMode, ModePage> = {
  pve: {
    path: "/flea-market/pve",
    name: "PVE",
    title: "Tarkov PVE Flea Market Prices: Live PVE Item Values",
    description:
      "Live Escape from Tarkov PVE flea market prices: the most valuable PVE loot per slot, the most expensive items and keys, and a price checker for every item with trader prices and quest uses.",
    intro: "Live flea market prices for Escape from Tarkov PVE.",
    faq: [
      {
        question: "Are PVE flea market prices different from PVP?",
        answer:
          "Yes. PVE has its own flea market and economy, so the same item can sell for very different amounts. This page always shows PVE prices; switch the header to PVE to see PVE prices on every item page and tool.",
      },
      { question: "How often do PVE prices update?", ...UPDATES },
      { question: "What should I sell in PVE?", answer: WHAT_TO_SELL },
    ],
  },
  "pvp-season": {
    path: "/flea-market/seasonal",
    name: "seasonal PVP",
    title: "Tarkov Seasonal Flea Market Prices: Live Season Item Values",
    description:
      "Live Escape from Tarkov seasonal PVP flea market prices: the most valuable loot per slot on the season's market, the most expensive items and keys, and a price checker for every item with trader prices and quest uses.",
    intro: "Live flea market prices for Escape from Tarkov's seasonal PVP, the character that starts from zero each season.",
    introWithoutFlea: "Flea market and trader prices for Escape from Tarkov's seasonal PVP, the character that starts from zero each season.",
    faq: [
      {
        question: "Are seasonal flea market prices different from regular PVP?",
        answer:
          "Yes. A season runs on its own servers with its own flea market, and everyone starts from zero, so prices move differently from the permanent PVP market, especially early in a season. This page always shows seasonal prices; switch the header to Season to see them on every item page and tool.",
      },
      { question: "How often do seasonal prices update?", ...UPDATES },
      { question: "What should I sell in the season?", answer: WHAT_TO_SELL },
    ],
  },
};

export function fleaMarketMetadata(mode: FleaMarketMode): Metadata {
  const page = FLEA_MARKET_PAGES[mode];
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      title: `${page.title} | EFT Toolset`,
      description: page.description,
      url: page.path,
      images: [{ url: "/item-scanner-og.png", width: 1200, height: 630 }],
    },
  };
}

const MARKET_MODES: { label: string; href: string; mode: "regular" | FleaMarketMode }[] = [
  { label: "PVP", href: "/item", mode: "regular" },
  { label: "PVE", href: "/flea-market/pve", mode: "pve" },
  { label: "Seasonal", href: "/flea-market/seasonal", mode: "pvp-season" },
];

/** One mode's flea market prices, whatever the visitor's mode. */
export function ModeFleaMarketPage({ mode, highlights }: { mode: FleaMarketMode; highlights: PriceHighlights }) {
  const page = FLEA_MARKET_PAGES[mode];
  return (
    <>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Tarkov item prices", path: "/item" },
          { name: `${page.name} flea market prices`, path: page.path },
        ])}
      />
      <JsonLd data={faqPage(page.faq)} />
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/item" className="hover:text-accent-hi hover:underline underline-offset-2">
              Item prices
            </Link>
          </nav>
        }
        title={`Tarkov ${page.name} flea market prices`}
        actions={<UseModeButton mode={mode} />}
        intro={
          <>
            {(highlights?.fleaPriced === false && page.introWithoutFlea) || page.intro} Search any item below to check its {page.name} flea and trader prices, best place to sell after
            fees, and every task, hideout upgrade, barter and craft that needs it.
          </>
        }
      >
        <nav aria-label="Flea market modes" className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap">
          {MARKET_MODES.map((entry) => {
            const active = entry.mode === mode;
            return (
              <Link
                key={entry.href}
                href={entry.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "border px-3 py-1.5 text-center text-3xs font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                  active
                    ? "border-accent bg-accent-wash text-ink-title"
                    : "border-line-2 bg-panel text-ink-soft hover:border-accent hover:text-ink-title"
                )}
              >
                {entry.label}
              </Link>
            );
          })}
        </nav>
      </PageHeader>
      <ModeItemSearch mode={mode} />
      {highlights ? (
        <FixedModePriceTables gameMode={mode} highlights={highlights} />
      ) : (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          {page.name} prices are temporarily unavailable. Try again in a moment.
        </p>
      )}
      <FaqSection id={`${mode}-faq`} title={`${page.name} price questions`} entries={page.faq} />
    </>
  );
}
