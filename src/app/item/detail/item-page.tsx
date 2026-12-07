import { ChevronRight } from "lucide-react";
import type { ComposedItem } from "@/app/lib/cache/types";
import type { ItemReference } from "@/app/lib/cache/fetcher";
import type { Metadata } from "@/app/lib/seo/metadata";
import type { ItemWiki } from "@/app/lib/wiki/item-wiki";
import type { ItemQuests } from "@/app/lib/quests/item-quests";
import { ItemPageClient } from "./item-page-client";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { itemSummary } from "@/app/lib/seo/item";
import { heading } from "@/app/components/quests/quest-bits";
import { ITEM_HUB_NAME } from "@/app/lib/seo/site-copy";
import { ItemQuestLinks } from "@/app/components/item/item-quests";
import type { GameMode } from "@/components/game-mode/mode";
import type { RenderDataUnavailableError } from "@/app/lib/render-errors";
import { itemReference } from "@/app/lib/item-links";
import { NotFoundPage, useReportPageError } from "@/app/components/global/route-status";

/** What the item page renders, read on the server for the visitor's game mode (item-page.server.ts). */
export interface ItemPageData {
  gameMode: GameMode;
  reference: ItemReference;
  item: ComposedItem;
  canonical: string | null;
  /** When the item's data is from: the render, or its oldest copy when that was stale. */
  renderedAt: number;
  /** Built from copies whose refresh didn't finish in time: the page is cached briefly. */
  stale?: boolean;
  /** The item's wiki page, the same in every game mode; null without one. */
  wiki: ItemWiki | null;
  /** The quests that use the item, when the quest list was read in time. */
  usedBy: ItemQuests | null;
  metadata: Metadata;
  /** The price version the item was rendered from, for the live price push (live-prices.ts). */
  pricesVersion?: number | null;
}

export function ItemPage({ data }: { data: ItemPageData }) {
  const { item, reference, canonical, renderedAt, gameMode, wiki, usedBy, pricesVersion } = data;
  return (
    <>
      {canonical && (
        <JsonLd
          data={breadcrumbList([
            { name: "EFT Toolset", path: "/" },
            { name: ITEM_HUB_NAME, path: "/item" },
            { name: item.name, path: `/item/${canonical}` },
          ])}
        />
      )}
      <ItemPageClient reference={reference} initial={{ gameMode, item, renderedAt, pricesVersion: pricesVersion ?? undefined }} wiki={wiki} />
      <details className="group flex flex-col gap-2 pt-2">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-dim transition-transform group-open:rotate-90" aria-hidden />
          <h2 id="item-summary" className={heading}>
            About {item.name}
          </h2>
        </summary>
        <div className="mt-2 flex flex-col gap-2 border border-line bg-panel p-4 text-sm leading-relaxed text-ink">
          {itemSummary(item, usedBy).map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </details>
      {usedBy && <ItemQuestLinks quests={usedBy} />}
    </>
  );
}

/**
 * The item page when the server couldn't load the item in time. The response stays a server error,
 * so crawlers retry and the edge cache keeps its copy, but the visitor's browser loads the item
 * itself rather than showing the error page.
 */
export function ItemPageFallback({ segment, error }: { segment: string; error: RenderDataUnavailableError }) {
  useReportPageError(error);
  const reference = itemReference(segment);
  if (!reference) return <NotFoundPage />;
  return <ItemPageClient reference={reference} initial={null} wiki={null} />;
}
