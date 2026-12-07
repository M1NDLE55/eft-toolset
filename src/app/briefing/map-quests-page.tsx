import { ArrowRight, Radar } from "lucide-react";
import type { Metadata } from "@/app/lib/seo/metadata";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { FaqSection } from "@/app/components/seo/faq-section";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { Badge, chip, heading } from "@/app/components/quests/quest-bits";
import {
  PAGE_COLUMN,
  PAGE_MAIN,
  PageHeader,
} from "@/app/components/global/page-header";
import { ServerQuestModeNote } from "@/components/game-mode/server-mode-note";
import type { GameMode } from "@/components/game-mode/mode";
import { Button } from "@/components/ui/button";
import {
  briefingStartPath,
  mapQuestsFaq,
  mapQuestsPath,
  type MapQuest,
  type MapQuestsData,
} from "@/app/lib/seo/map-quests";
import { plural } from "@/app/lib/seo/format";

export interface MapQuestsPageData extends MapQuestsData {
  gameMode: GameMode;
  metadata: Metadata;
}

const link = "text-accent-hi underline underline-offset-2";

/**
 * Every quest with an objective on one map, by trader, with the keys each needs: what people
 * searching for a map's quests want, and a way from there into Raid Briefing with those quests.
 */
export function MapQuestsPage({ data }: { data: MapQuestsPageData }) {
  const { map, quests, keyItems, otherMaps, gameMode } = data;
  const faq = mapQuestsFaq(data);
  const traders = new Map<string, MapQuest[]>();
  for (const quest of quests) {
    const trader = quest.trader ?? "Other";
    traders.set(trader, [...(traders.get(trader) ?? []), quest]);
  }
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
              <Link
                href="/briefing"
                className="hover:text-accent-hi hover:underline underline-offset-2"
              >
                Raid Briefing
              </Link>
            </nav>
          }
          title={`${map.name} quests`}
          meta={
            quests.length > 0 && (
              <p>
                {plural(quests.length, "quest")} ·{" "}
                {plural(traders.size, "trader")}
                {keyCount > 0 && ` · ${plural(keyCount, "key")}`}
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
                Every Escape from Tarkov quest with an objective on {map.name},
                by trader and level, with the keys it needs. Pick the ones
                you&apos;re doing and start a raid briefing: the{" "}
                <Link href={`/maps/${map.key}`} className={link}>
                  {map.name} map
                </Link>{" "}
                with their objectives marked, each quest&apos;s steps, and the
                keys and items to bring with prices.{" "}
                <ServerQuestModeNote rendered={gameMode} />
              </>
            )
          }
        />

        {quests.length === 0 && (
          <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
            No quests have an objective on {map.name} yet. You can still{" "}
            <Link href={briefingStartPath(map.key)} className={link}>
              brief a raid there
            </Link>{" "}
            with the map and your own marks.
          </p>
        )}

        {[...traders].map(([trader, list]) => (
          <section
            key={trader}
            aria-labelledby={`trader-${trader}`}
            className="flex flex-col gap-3"
          >
            <h2 id={`trader-${trader}`} className={heading}>
              {trader} · {list.length}
            </h2>
            <ul className="divide-y divide-raised-2 border border-line bg-panel">
              {list.map((quest) => (
                <QuestRow
                  key={quest.id}
                  quest={quest}
                  mapKey={map.key}
                  keyItems={keyItems}
                />
              ))}
            </ul>
          </section>
        ))}

        {faq.length > 0 && (
          <FaqSection
            id="map-quests-faq"
            title={`${map.name} quest questions`}
            entries={faq}
          />
        )}

        <nav aria-label="Quests on other maps" className="flex flex-col gap-2">
          <h2 className={heading}>Quests on other maps</h2>
          <ul className="flex flex-wrap gap-2">
            {otherMaps.map((other) => (
              <li key={other.key}>
                <Link href={mapQuestsPath(other.key)} className={chip}>
                  {other.name} quests
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}

function QuestRow({
  quest,
  mapKey,
  keyItems,
}: {
  quest: MapQuest;
  mapKey: string;
  keyItems: MapQuestsData["keyItems"];
}) {
  const keys = quest.keys.flatMap((id) =>
    keyItems[id] ? [{ id, ...keyItems[id] }] : [],
  );
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {quest.slug ? (
            <Link
              href={`/quests/${quest.slug}`}
              className="text-sm font-semibold text-ink-strong underline-offset-2 hover:text-ink-title hover:underline"
            >
              {quest.name}
            </Link>
          ) : (
            <span className="text-sm font-semibold text-ink-strong">
              {quest.name}
            </span>
          )}
          {quest.level > 1 && (
            <span className="text-xs text-ink-muted">Level {quest.level}</span>
          )}
          {quest.kappa && <Badge>Kappa</Badge>}
          {quest.lightkeeper && <Badge tone="plain">Lightkeeper</Badge>}
          {quest.faction && <Badge tone="plain">{quest.faction} only</Badge>}
        </div>
        {keys.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-muted">
            <span>Key:</span>
            {keys.map((key, index) => (
              <span key={key.id} className="inline-flex items-center gap-1">
                {index > 0 && <span aria-hidden>or</span>}
                {key.image && (
                  <Image
                    src={key.image}
                    alt=""
                    width={20}
                    height={20}
                    className="size-5 object-contain"
                  />
                )}
                {key.slug ? (
                  <ItemRundownLink
                    item={{ name: key.name, normalizedName: key.slug }}
                    className="text-ink-soft underline-offset-2 hover:text-ink-title hover:underline"
                  >
                    {key.name}
                  </ItemRundownLink>
                ) : (
                  <span className="text-ink-soft">{key.name}</span>
                )}
              </span>
            ))}
          </p>
        )}
      </div>
      <Link
        href={briefingStartPath(mapKey, quest.id)}
        rel="nofollow"
        className="inline-flex shrink-0 items-center gap-1 self-start text-3xs font-bold uppercase tracking-widest text-accent hover:text-accent-hi sm:self-center"
      >
        Plan a raid with it <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </li>
  );
}
