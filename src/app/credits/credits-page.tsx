import type { Metadata } from "@/app/lib/seo/metadata";
import type { ReactNode } from "react";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { CC_BY_NC_SA_4, SVG_MAP_SOURCE } from "@/app/components/maps/map-chrome";
import wikiSnapshot from "../../../data/wiki/manifest.json";
import { PAGE_COLUMN, PAGE_MAIN, PAGE_TEXT, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";

export const CREDITS_METADATA: Metadata = {
  title: "Credits",
  description: "The data, maps, and software that EFT Toolset is built on, with their licences.",
  alternates: { canonical: "/credits" },
};

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} rel="noopener noreferrer" className="text-accent underline underline-offset-2 hover:text-ink-title">
      {children}
    </a>
  );
}

function mapNames(filter: (map: (typeof mapConfigs)[number]) => boolean) {
  return new Intl.ListFormat("en", { type: "conjunction" }).format(mapConfigs.filter(filter).map((map) => map.name));
}

const sections: { heading: string; content: ReactNode }[] = [
  {
    heading: "tarkov.dev",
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
          It&apos;s a free service, so we try to be a good guest. Your browser asks our server for data instead of
          calling the tarkov.dev API, and our server keeps a copy of each dataset in memory. Each dataset is refreshed
          only as often as tarkov.dev changes it, and only while someone is using the site: prices when tarkov.dev is
          due to publish new ones (about every ten minutes), and everything else at most once an hour. One of our
          servers does the checking for all of them. A refresh asks only whether the data changed, so an unchanged dataset
          isn&apos;t downloaded again. Only one refresh of a dataset runs at a time, and each server makes at most
          four requests to tarkov.dev at once, so busy periods on our site don&apos;t become extra requests. Small
          datasets that rarely change are shared between our servers, so a new server doesn&apos;t download them
          again. If tarkov.dev has trouble, we wait before trying again, longer after each failure or as long as it
          asks, and keep serving the copy we have. Every request names our site and how to reach us. Our responses
          are also cached by our CDN and in your browser, and our own API limits how often each visitor and all
          visitors together can call it.
        </p>
      </>
    ),
  },
  {
    heading: "Interactive maps",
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
    heading: "Escape from Tarkov Wiki",
    content: (
      <>
        <p>
          Text from the{" "}
          <External href="https://escapefromtarkov.fandom.com/wiki/Escape_from_Tarkov_Wiki">Escape from Tarkov Wiki</External>{" "}
          on Fandom is written by its contributors and licensed{" "}
          <External href="https://www.fandom.com/licensing">CC BY-NC-SA</External>, as the wiki states. We adapt it:
          the AI assistant tool <code>get_wiki_page</code> converts pages to plain text and shortens long ones, item
          pages show sections of an item&apos;s wiki page (where to find it, notes, and trivia) as plain text, and our
          glossary&apos;s meanings are mostly written from wiki pages. Each wiki result, item page section, and glossary
          entry links to the page it came from.
        </p>
        <p>
          Both read a copy of the wiki built from the XML database dump that Fandom publishes for download, currently
          the dump of {wikiSnapshot.snapshotDate.slice(0, 10)}. They make no requests to the wiki: the copy is updated
          by downloading a newer dump. <code>get_wiki_page</code> reads the{" "}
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
    heading: "Other glossary sources",
    content: (
      <p>
        A few glossary entries, mostly player slang, cite <External href="https://tarkovforge.com/">Tarkov Forge</External>,
        Reddit threads, or <External href="https://gamerant.com/">Game Rant</External>. Each entry links to its source.
      </p>
    ),
  },
  {
    heading: "Battlestate Games",
    content: (
      <p>
        Escape from Tarkov, its names, images, and game data belong to{" "}
        <External href="https://www.battlestategames.com/">Battlestate Games</External>. EFT Toolset is an unofficial
        fan site and isn&apos;t affiliated with or endorsed by them.
      </p>
    ),
  },
  {
    heading: "Software and fonts",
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
          intro="EFT Toolset is built on other people's work. These are the sources we use, their licences, and how we use them."
        />
        <ol className="flex flex-col gap-5">
          {sections.map((section, index) => (
            <li key={section.heading} className="flex flex-col gap-1.5">
              <h2 className={SECTION_HEADING}>
                {index + 1}. {section.heading}
              </h2>
              <div className={cn("flex flex-col gap-3", PAGE_TEXT)}>{section.content}</div>
            </li>
          ))}
        </ol>
      </article>
    </main>
  );
}
