import type { Metadata } from "@/app/lib/seo/metadata";
import type { ReactNode } from "react";
import Link from "@/app/lib/navigation/link";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { CC_BY_NC_SA_4, SVG_MAP_SOURCE } from "@/app/components/maps/map-chrome";
import wikiSnapshot from "../../../data/wiki/manifest.json";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader } from "@/app/components/global/page-header";

export const CREDITS_METADATA: Metadata = {
  title: "Credits",
  description: "The data, maps, and software that EFT Toolset is built on, with their licences.",
  alternates: { canonical: "/credits" },
};

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} rel="noopener noreferrer" className="text-accent-hi underline underline-offset-2 hover:text-ink-title">
      {children}
    </a>
  );
}

function mapNames(filter: (map: (typeof mapConfigs)[number]) => boolean) {
  return new Intl.ListFormat("en", { type: "conjunction" }).format(mapConfigs.filter(filter).map((map) => map.name));
}

const sections: { id: string; heading: string; category: string; licence: string; content: ReactNode }[] = [
  {
    id: "tarkov-dev",
    heading: "tarkov.dev",
    category: "API & Live Data",
    licence: "Free Community API",
    content: (
      <>
        <p>
          Item, price, trader, quest, and map data comes from the free{" "}
          <External href="https://tarkov.dev/api/">tarkov.dev API</External> by{" "}
          <External href="https://github.com/the-hideout">The Hideout</External>. The interactive maps&apos;
          setup and place names are generated from tarkov.dev&apos;s{" "}
          <External href="https://github.com/the-hideout/tarkov-dev/blob/main/src/data/maps.json">maps.json</External>,
          and item images, map tiles, and map SVGs load from assets.tarkov.dev.
        </p>
        <p>
          It&apos;s a free service, so we try to be a good guest:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Your browser asks our server rather than calling tarkov.dev directly, and our server keeps cached copies
            that refresh only while someone is using the site (prices every ~10 minutes, other data at most once an hour).
          </li>
          <li>
            One server checks whether a dataset actually changed before downloading it, with at most one refresh per
            dataset at a time and four concurrent upstream requests per server.
          </li>
          <li>
            Rarely changing datasets are shared across servers; if tarkov.dev has trouble, we back off and keep serving
            the last copy we have.
          </li>
          <li>
            Every request identifies our site, responses are cached by our CDN and your browser, and our own API rate-limits traffic.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "interactive-maps",
    heading: "Interactive maps",
    category: "Map Artwork",
    licence: "CC BY-NC-SA 4.0",
    content: (
      <>
        <p>
          The SVG maps of {mapNames((map) => map.strategy === "svg")} are by Shebuka, from{" "}
          <External href={SVG_MAP_SOURCE}>tarkov-dev-svg-maps</External>, licensed{" "}
          <External href={CC_BY_NC_SA_4}>CC BY-NC-SA 4.0</External>. Each map credits them the same way. We modify
          them in two ways, noted on each map as &ldquo;Modified: floor visibility, recoloured&rdquo;: the map
          shows only the floor you pick and fades or hides the others, and it draws the artwork in our own colour
          scheme (for example green land, grey rock and outlined buildings). We don&apos;t redraw the shapes, and
          your plan&apos;s markings, place names and map layers are drawn on separate layers on top.
        </p>
        <p>
          The other maps are image tiles from assets.tarkov.dev, credited on each map as tarkov.dev lists them: Shebuka
          ({mapNames((map) => map.strategy === "tile" && map.author === "Shebuka")}),{" "}
          <External href="https://tarkovbot.eu/">TarkovBOT.eu</External> (
          {mapNames((map) => map.author === "TarkovBOT.eu")}), and tarkov.dev (
          {mapNames((map) => map.author === "Tarkov.dev")}).
        </p>
      </>
    ),
  },
  {
    id: "wiki",
    heading: "Escape from Tarkov Wiki",
    category: "Guides & Images",
    licence: "CC BY-NC-SA",
    content: (
      <>
        <p>
          Text from the{" "}
          <External href="https://escapefromtarkov.fandom.com/wiki/Escape_from_Tarkov_Wiki">Escape from Tarkov Wiki</External>{" "}
          on Fandom is written by its contributors and licensed{" "}
          <External href="https://www.fandom.com/licensing">CC BY-NC-SA</External>, as the wiki states. We adapt it:
          the AI assistant tool <code className="text-xs text-ink-strong">get_wiki_page</code> converts pages to plain text and shortens long ones, item
          pages show sections of an item&apos;s wiki page (where to find it, notes, and trivia) as plain text, and our
          glossary&apos;s meanings are mostly written from wiki pages. Each wiki result, item page section, and glossary
          entry links to the page it came from.
        </p>
        <p>
          Both read a copy of the wiki built from the XML database dump that Fandom publishes for download, currently
          the dump of {wikiSnapshot.snapshotDate.slice(0, 10)}. They make no requests to the wiki: the copy is updated
          by downloading a newer dump. <code className="text-xs text-ink-strong">get_wiki_page</code> reads the{" "}
          {wikiSnapshot.pages.toLocaleString("en-US")} pages on quests, bosses, maps, keys, traders, skills, mechanics,
          and lore, and leaves out item, weapon, and ammo pages, whose stats come from tarkov.dev. Item pages read
          those, without the sections that repeat tarkov.dev&apos;s data.
        </p>
        <p>
          Quest pages also show the images in a quest&apos;s wiki page, such as where an objective is on the map. Your
          browser loads them straight from Fandom&apos;s image server; our server
          doesn&apos;t download, store, or resize them, and only passes on each image&apos;s file name, caption, and
          uploader. They&apos;re licensed <External href="https://www.fandom.com/licensing">CC BY-NC-SA</External> like
          the wiki&apos;s text. Each image is credited beneath it with its file name, its uploader (or the wiki&apos;s
          contributors), and the licence, and links to its file page on the wiki. If an image doesn&apos;t load, a link
          to its file page shows instead.
        </p>
      </>
    ),
  },
  {
    id: "glossary",
    heading: "Other glossary sources",
    category: "Community",
    licence: "Cited per entry",
    content: (
      <p>
        A few glossary entries, mostly player slang, cite <External href="https://tarkovforge.com/">Tarkov Forge</External>,
        Reddit threads, or <External href="https://gamerant.com/">Game Rant</External>. Each entry links to its source.
      </p>
    ),
  },
  {
    id: "bsg",
    heading: "Battlestate Games",
    category: "Game IP",
    licence: "Unofficial Fan Site",
    content: (
      <p>
        Escape from Tarkov, its names, images, and game data belong to{" "}
        <External href="https://www.battlestategames.com/">Battlestate Games</External>. EFT Toolset is an unofficial
        fan site and isn&apos;t affiliated with or endorsed by them.
      </p>
    ),
  },
  {
    id: "software",
    heading: "Software and fonts",
    category: "Open Source",
    licence: "GPL-3.0 / MIT / OFL",
    content: (
      <p>
        Built with <External href="https://tanstack.com/start">TanStack Start</External> and{" "}
        <External href="https://react.dev/">React</External> (MIT), <External href="https://leafletjs.com/">Leaflet</External>{" "}
        (BSD-2-Clause), <External href="https://www.radix-ui.com/">Radix UI</External> (MIT), and{" "}
        <External href="https://lucide.dev/">Lucide</External> icons (ISC), set in{" "}
        <External href="https://rsms.me/inter/">Inter</External>, <External href="https://github.com/IBM/plex">IBM Plex Sans</External>{" "}
        and <External href="https://fonts.google.com/specimen/Rajdhani">Rajdhani</External> (SIL Open Font License). Our own code is{" "}
        <External href="https://github.com/M1NDLE55/eft-toolset">open source</External> under the GPL-3.0.
      </p>
    ),
  },
];

export function CreditsPage() {
  return (
    <main className={PAGE_MAIN}>
      <article className={PAGE_COLUMN}>
        <PageHeader
          title="Credits"
          intro="EFT Toolset is built on community data, map artwork and open-source software. These are every source we use, their licences, and how we use them."
        >
          <nav aria-label="Jump to credit section" className="flex flex-wrap gap-1.5">
            {sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="border border-line-2 bg-panel px-2.5 py-1 text-2xs font-bold max-sm:inline-flex max-sm:min-h-10 max-sm:items-center uppercase tracking-widest text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
              >
                {section.heading}
              </a>
            ))}
          </nav>
        </PageHeader>

        <ol className="flex flex-col gap-4">
          {sections.map((section, index) => (
            <li
              key={section.id}
              id={section.id}
              className="scroll-mt-20 border border-line bg-panel"
            >
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-raised px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="text-3xs font-bold tabular-nums text-ink-dim">0{index + 1}</span>
                  <h2 className="text-sm font-bold uppercase tracking-widest text-accent">{section.heading}</h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="border border-line-2 bg-base px-2 py-0.5 text-4xs font-bold uppercase tracking-wider text-ink-low">
                    {section.category}
                  </span>
                  <span className="border border-accent-line bg-accent-wash px-2 py-0.5 text-4xs font-bold uppercase tracking-wider text-accent-hi">
                    {section.licence}
                  </span>
                </div>
              </header>
              <div className="flex max-w-3xl flex-col gap-3 p-4 text-sm leading-relaxed text-ink-mid">
                {section.content}
              </div>
            </li>
          ))}
        </ol>

        <p className="text-xs text-ink-muted">
          See also our{" "}
          <Link href="/policies/disclaimer-and-use-policy" className="text-accent-hi underline underline-offset-2">
            Disclaimer and use policy
          </Link>
          .
        </p>
      </article>
    </main>
  );
}
