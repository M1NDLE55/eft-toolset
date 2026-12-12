import type { Metadata } from "@/app/lib/seo/metadata";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { ArrowRight, ExternalLink, Radar, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { briefingStartPath, mapQuestsPath } from "@/app/lib/seo/map-quests";
import { chip, heading, QuestBadges } from "@/app/components/quests/quest-bits";
import { isAnyMapQuest, QuestBody, questMetaParts } from "@/app/components/quests/quest-body";
import { FaqSection } from "@/app/components/seo/faq-section";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { ServerModeNote } from "@/components/game-mode/server-mode-note";
import { MODE_LABEL, type GameMode } from "@/components/game-mode/mode";
import { questName } from "@/app/lib/quests/display";
import type { QuestDetail, QuestSummary } from "@/app/lib/quests/types";
import { QUEST_HUB_NAME, questDescription, questFaq, questTitle } from "@/app/lib/seo/quests";
import type { QuestWiki } from "@/app/lib/wiki/quest-wiki";
import { QUEST_OG_ALT } from "@/app/lib/seo/quest-og";
import { PAGE_COLUMN, PageHeader, PageMedia } from "@/app/components/global/page-header";
import { cn } from "@/lib/utils";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";

/** Breadcrumb links: a comfortable height to tap on a phone. */
const CRUMB = "hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-10 max-sm:items-center";

/** The map, quests and keys links: a strip that scrolls sideways on a phone, wrapping from sm up. */
const STRIP_CHIP = cn(chip, "shrink-0 whitespace-nowrap max-sm:py-2.5");

/** What the quest page renders, read on the server for the visitor's game mode (quest-page.server.ts). */
export interface QuestPageData {
  /** The visitor's game mode; the quest may be shown from the other (detail.gameMode). */
  gameMode: GameMode;
  slug: string;
  detail: QuestDetail;
  wiki: QuestWiki | null;
  /** Maps that have a keys page. */
  mapsWithKeys: string[];
  /** The quest's Gunsmith build page, when it has one. */
  buildPage: string | null;
  /** The trader's quests before and after it, in play order. */
  neighbours: QuestSummary[];
  metadata: Metadata;
}

/** The quest's page metadata. The share image is its opengraph-image route, also used for Twitter. */
export function questMetadata(detail: QuestDetail, slug: string): Metadata {
  const title = questTitle(detail);
  const description = questDescription(detail);
  const url = `/quests/${detail.quest.slug ?? slug}`;
  const image = { alt: QUEST_OG_ALT, type: "image/png", width: 1200, height: 630 };
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: { title: `${title} | EFT Toolset`, description, url, type: "article", images: [{ url: `${url}/opengraph-image`, ...image }] },
    twitter: { card: "summary_large_image", title: `${title} | EFT Toolset`, description, images: [{ url: `${url}/twitter-image`, ...image }] },
  };
}

export function QuestPage({ data }: { data: QuestPageData }) {
  const { gameMode, slug, detail, wiki, buildPage, neighbours } = data;
  const { quest } = detail;
  const withKeys = new Set(data.mapsWithKeys);
  const name = questName(quest);
  const faq = questFaq(detail);
  const otherMode = detail.gameMode !== gameMode;
  const anyMap = isAnyMapQuest(detail);
  // A quest for any map would link every map: the header and objectives say "any map" instead.
  const pages = anyMap
    ? []
    : Array.from(
        new Map(
          quest.maps.flatMap((key) => {
            const map = detail.maps[key];
            return map?.page ? [[map.page, detail.maps[map.page]?.name ?? map.name] as const] : [];
          })
        )
      );
  const meta = questMetaParts(detail);

  return (
    // On a phone the header, then the objectives and the complete box (QuestBody's), come first.
    <div className={cn(PAGE_COLUMN, "max-sm:gap-6")}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: QUEST_HUB_NAME, path: "/quests" },
          { name, path: `/quests/${quest.slug ?? slug}` },
        ])}
      />
      {faq.length > 0 && <JsonLd data={faqPage(faq)} />}
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/quests" className={CRUMB}>
              {QUEST_HUB_NAME}
            </Link>
            {quest.trader && (
              <>
                {" / "}
                <Link href={`/quests?view=chains&trader=${encodeURIComponent(quest.trader)}`} className={CRUMB}>
                  {quest.trader}
                </Link>
              </>
            )}
          </nav>
        }
        title={name}
        className="max-sm:-order-3"
        actions={
          <>
            {/* First beside the title, last on a phone so the quest's own buttons stay on top. */}
            <AskKnightLink
              prompt={`Walk me through the quest ${name} — what do I need to bring and do?`}
              send
              label="Ask Knight about this quest"
              className="max-sm:order-last"
            />
            {buildPage && (
              <Button asChild>
                <Link href={buildPage}>
                  <Wrench aria-hidden />
                  Gunsmith build
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            )}
            {/* Into Raid Briefing with this quest picked, on its own map. Not for a quest only the other mode has. */}
            {pages.length > 0 && !otherMode && (
              <Button asChild variant={buildPage ? "outline" : "default"}>
                <Link href={briefingStartPath(pages[0][0], quest.id)} rel="nofollow">
                  <Radar aria-hidden />
                  Plan a raid with this quest
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            )}
          </>
        }
        media={
          quest.image && (
            <PageMedia className="hidden sm:flex">
              <Image src={quest.image} alt="" width={112} height={64} className="h-16 w-auto object-cover" />
            </PageMedia>
          )
        }
        meta={
          <>
            <p>
              {meta.join(" · ")}
              {detail.wikiLink && (
                <>
                  {" · "}
                  <a href={detail.wikiLink} rel="noopener noreferrer" target="_blank" className="inline-flex items-center gap-0.5 text-accent-hi underline-offset-2 hover:underline max-sm:-my-2.5 max-sm:py-2.5">
                    Wiki <ExternalLink aria-hidden className="h-3 w-3" />
                  </a>
                </>
              )}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <QuestBadges quest={quest} />
            </div>
          </>
        }
        intro={
          <>
            {otherMode && (
              <strong className="font-semibold text-amber-200">
                Only in {MODE_LABEL[detail.gameMode]}: this quest isn&apos;t in {MODE_LABEL[gameMode]}, so this page shows {MODE_LABEL[detail.gameMode]} data.{" "}
              </strong>
            )}
            {/* Left out on a phone, so the objectives start near the top of the screen. */}
            <span className="max-sm:hidden">
              Objectives, items and rewards come from tarkov.dev; tick objectives off as you go. <ServerModeNote rendered={gameMode} prices={detail.gameMode} />
            </span>
          </>
        }
      >
        {pages.length > 0 && (
          <nav aria-label="Maps" className="flex gap-1.5 max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:scrollbar-none sm:flex-wrap">
            {pages.map(([page, mapName]) => (
              <span key={page} className="contents">
                <Link href={`/maps/${page}`} className={STRIP_CHIP}>
                  {mapName} map
                </Link>
                <Link href={mapQuestsPath(page)} className={STRIP_CHIP}>
                  {mapName} quests
                </Link>
                {withKeys.has(page) && (
                  <Link href={`/keys/${page}`} className={STRIP_CHIP}>
                    {mapName} keys
                  </Link>
                )}
              </span>
            ))}
          </nav>
        )}
      </PageHeader>

      <QuestBody detail={detail} wiki={wiki} buildPage={buildPage} />

      {faq.length > 0 && <FaqSection id="quest-faq" title={`${name} questions`} entries={faq} />}

      <nav aria-label="More quests" className="flex flex-col gap-2">
        <h2 className={heading}>More quests</h2>
        <ul className="flex flex-wrap gap-2">
          {neighbours.map((entry) => (
            <li key={entry.id}>
              <Link href={`/quests/${entry.slug}`} className={chip}>
                {questName(entry)}
              </Link>
            </li>
          ))}
          {quest.trader && (
            <li>
              <Link href={`/quests?view=chains&trader=${encodeURIComponent(quest.trader)}`} className={chip}>
                {quest.trader}&apos;s quest chain
              </Link>
            </li>
          )}
          <li>
            <Link href="/quests" className={chip}>
              All quests
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  );
}
