import { MapDirectory } from "@/app/components/maps/map-card";
import { ArrowRight, ClipboardList, KeyRound, Map as MapIcon, Radar } from "lucide-react";
import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { FaqSection } from "@/app/components/seo/faq-section";
import { chip, heading } from "@/app/components/quests/quest-bits";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader } from "@/app/components/global/page-header";
import { ServerQuestModeNote } from "@/components/game-mode/server-mode-note";
import type { GameMode } from "@/components/game-mode/mode";
import { Button } from "@/components/ui/button";
import {
  briefingStartPath,
  mapQuestsFaq,
  mapQuestsPath,
  type MapQuestsData,
} from "@/app/lib/seo/map-quests";
import { plural } from "@/app/lib/seo/format";
import { MapQuestsView } from "@/app/components/briefing/map-quests-view";
import { FloorPlanFigure } from "@/app/components/maps/floor-plan";
import { floorPlanBriefingNote } from "@/app/components/briefing/floor-plan-briefing";
import type { FloorPlan } from "@/app/lib/maps/undrawn";

export interface MapQuestsPageData extends MapQuestsData {
  gameMode: GameMode;
  hasKeys?: boolean;
  /** Set for a map with no drawing yet: its page shows the game's floor plan, and offers no briefing. */
  floorPlan?: FloorPlan;
  metadata: Metadata;
}

const link = "text-accent-hi underline underline-offset-2";
/** The links under the intro: finger-sized on a phone. */
const navChip = `${chip} inline-flex items-center gap-1.5 bg-panel text-3xs font-bold uppercase tracking-widest max-sm:min-h-10`;

/**
 * Every quest with an objective on one map, by trader, with the keys each needs: what people
 * searching for a map's quests want, and a way from there into Raid Briefing with those quests.
 */
export function MapQuestsPage({ data }: { data: MapQuestsPageData }) {
  const { map, quests, keyItems, otherMaps, gameMode, hasKeys = true, floorPlan } = data;
  const drawn = !floorPlan;
  const faq = mapQuestsFaq(data, { drawn });
  const traderCount = new Set(quests.map((quest) => quest.trader ?? "Other")).size;
  const keyCount = Object.keys(keyItems).length;

  return (
    <div className={PAGE_MAIN}>
      <div className={PAGE_COLUMN}>
        <JsonLd
          data={breadcrumbList([
            { name: "EFT Toolset", path: "/" },
            { name: "Raid Briefing", path: "/briefing" },
            { name: `${map.name} quests`, path: mapQuestsPath(map.key) },
          ])}
        />
        {faq.length > 0 && <JsonLd data={faqPage(faq)} />}
        <PageHeader
          eyebrow={
            <nav aria-label="Breadcrumb">
              <Link href="/briefing" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">
                Raid Briefing
              </Link>
            </nav>
          }
          title={`${map.name} quests`}
          meta={
            quests.length > 0 && (
              <p>
                {plural(quests.length, "quest")} · {plural(traderCount, "trader")}
                {keyCount > 0 && ` · ${plural(keyCount, "quest key")}`}
              </p>
            )
          }
          actions={
            drawn && (
            <Button asChild size="lg">
              <Link href={briefingStartPath(map.key)}>
                <Radar aria-hidden />
                Plan a {map.name} raid
                <ArrowRight aria-hidden />
              </Link>
            </Button>
            )
          }
          intro={
            quests.length > 0 &&
            (floorPlan ? (
              <>
                Every Escape from Tarkov quest with an objective on {map.name}, by trader, with the keys it needs.
                There&apos;s no drawn map of {map.name} yet, so objectives can&apos;t be marked on one: the game&apos;s
                floor plan is below instead. <ServerQuestModeNote rendered={gameMode} />
              </>
            ) : (
              <>
                Every Escape from Tarkov quest with an objective on {map.name}, searchable by trader, Kappa requirement
                and key. Start a raid briefing to see the{" "}
                <Link href={`/maps/${map.key}`} className={link}>
                  {map.name} map
                </Link>{" "}
                with objectives marked, each quest&apos;s steps, and everything to bring.{" "}
                <ServerQuestModeNote rendered={gameMode} />
              </>
            ))
          }
        >
          <nav aria-label={`${map.name} links`} className="flex flex-wrap gap-1.5">
            <Link href={`/maps/${map.key}`} className={navChip}>
              <MapIcon className="h-3.5 w-3.5 text-accent" aria-hidden />
              {map.name} map
            </Link>
            {hasKeys && (
              <Link href={`/keys/${map.key}`} className={navChip}>
                <KeyRound className="h-3.5 w-3.5 text-accent" aria-hidden />
                {map.name} keys &amp; prices
              </Link>
            )}
            <Link href={`/quests?map=${encodeURIComponent(map.key)}`} className={navChip}>
              <ClipboardList className="h-3.5 w-3.5 text-accent" aria-hidden />
              Quest tracker
            </Link>
          </nav>
        </PageHeader>

        {floorPlan && <FloorPlanFigure plan={floorPlan} mapName={map.name} detail={floorPlanBriefingNote(map.name)} />}

        {quests.length === 0 ? (
          <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
            No quests have an objective on {map.name} yet.
            {drawn && (
              <>
                {" "}
                You can still{" "}
                <Link href={briefingStartPath(map.key)} className={link}>
                  brief a raid there
                </Link>{" "}
                with the map and your own marks.
              </>
            )}
          </p>
        ) : (
          <MapQuestsView gameMode={gameMode} map={map} quests={quests} keyItems={keyItems} canBrief={drawn} />
        )}

        {faq.length > 0 && (
          <FaqSection id="map-quests-faq" title={`${map.name} quest questions`} entries={faq} />
        )}

        <nav aria-label="Quests on other maps" className="flex flex-col gap-2">
          <h2 className={heading}>Quests on other maps</h2>
          <MapDirectory entries={otherMaps.map((map) => ({
            key: map.key, name: map.name, href: mapQuestsPath(map.key), label: plural(map.count, "quest"),
          }))} />
        </nav>
      </div>
    </div>
  );
}
