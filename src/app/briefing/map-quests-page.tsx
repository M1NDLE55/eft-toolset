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

export interface MapQuestsPageData extends MapQuestsData {
  gameMode: GameMode;
  hasKeys?: boolean;
  metadata: Metadata;
}

const link = "text-accent-hi underline underline-offset-2";

/**
 * Every quest with an objective on one map, by trader, with the keys each needs: what people
 * searching for a map's quests want, and a way from there into Raid Briefing with those quests.
 */
export function MapQuestsPage({ data }: { data: MapQuestsPageData }) {
  const { map, quests, keyItems, otherMaps, gameMode, hasKeys = true } = data;
  const faq = mapQuestsFaq(data);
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
              <Link href="/briefing" className="hover:text-accent-hi hover:underline underline-offset-2">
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
            <Button asChild size="lg">
              <Link href={briefingStartPath(map.key)}>
                <Radar aria-hidden />
                Plan a {map.name} raid
                <ArrowRight aria-hidden />
              </Link>
            </Button>
          }
          intro={
            quests.length > 0 && (
              <>
                Every Escape from Tarkov quest with an objective on {map.name}, searchable by trader, Kappa requirement
                and key. Start a raid briefing to see the{" "}
                <Link href={`/maps/${map.key}`} className={link}>
                  {map.name} map
                </Link>{" "}
                with objectives marked, each quest&apos;s steps, and everything to bring.{" "}
                <ServerQuestModeNote rendered={gameMode} />
              </>
            )
          }
        >
          <nav aria-label={`${map.name} links`} className="flex flex-wrap gap-1.5">
            <Link
              href={`/maps/${map.key}`}
              className={`${chip} inline-flex items-center gap-1.5 bg-panel text-3xs font-bold uppercase tracking-widest`}
            >
              <MapIcon className="h-3.5 w-3.5 text-accent" aria-hidden />
              {map.name} map
            </Link>
            {hasKeys && (
              <Link
                href={`/keys/${map.key}`}
                className={`${chip} inline-flex items-center gap-1.5 bg-panel text-3xs font-bold uppercase tracking-widest`}
              >
                <KeyRound className="h-3.5 w-3.5 text-accent" aria-hidden />
                {map.name} keys &amp; prices
              </Link>
            )}
            <Link
              href={`/quests?map=${encodeURIComponent(map.key)}`}
              className={`${chip} inline-flex items-center gap-1.5 bg-panel text-3xs font-bold uppercase tracking-widest`}
            >
              <ClipboardList className="h-3.5 w-3.5 text-accent" aria-hidden />
              Quest tracker
            </Link>
          </nav>
        </PageHeader>

        {quests.length === 0 ? (
          <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
            No quests have an objective on {map.name} yet. You can still{" "}
            <Link href={briefingStartPath(map.key)} className={link}>
              brief a raid there
            </Link>{" "}
            with the map and your own marks.
          </p>
        ) : (
          <MapQuestsView gameMode={gameMode} map={map} quests={quests} keyItems={keyItems} />
        )}

        {faq.length > 0 && (
          <FaqSection id="map-quests-faq" title={`${map.name} quest questions`} entries={faq} />
        )}

        <nav aria-label="Quests on other maps" className="flex flex-col gap-2">
          <h2 className={heading}>Quests on other maps</h2>
          <ul className="flex flex-wrap gap-1.5">
            {otherMaps.map((other) => (
              <li key={other.key}>
                <Link
                  href={mapQuestsPath(other.key)}
                  className="inline-flex items-center gap-1.5 border border-line-2 bg-panel px-2.5 py-1.5 text-xs text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
                >
                  <span>{other.name} quests</span>
                  <span className="text-3xs tabular-nums text-ink-dim">{other.count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
