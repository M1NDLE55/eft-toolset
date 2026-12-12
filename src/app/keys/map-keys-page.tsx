import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { ClipboardList, Map as MapIcon } from "lucide-react";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { ServerModeNote } from "@/components/game-mode/server-mode-note";
import type { GameMode } from "@/components/game-mode/mode";
import type { KeyCount, MapKeys } from "@/app/lib/reference/keys";
import { formatRoubles, plural } from "@/app/lib/seo/format";
import type { FaqEntry } from "@/app/lib/seo/item";
import { mapQuestsPath } from "@/app/lib/seo/map-quests";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, SECTION_HEADING } from "@/app/components/global/page-header";
import { AboutHeader } from "@/app/components/quests/phone-about";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MapKeysView } from "@/app/components/reference/map-keys-view";

export function keysFaq(map: MapKeys): FaqEntry[] {
  const entries: FaqEntry[] = [];
  const forTasks = map.keys.filter((key) => key.tasks.length > 0);
  if (forTasks.length) {
    entries.push({
      question: `Which ${map.name} keys are needed for quests?`,
      answer: `${forTasks.map((key) => `${key.name} (${key.tasks.join(", ")})`).join("; ")}.`,
    });
  }
  const priced = map.keys.filter((key) => key.buyPrice !== null);
  if (priced.length) {
    const top = priced[0];
    entries.push({
      question: `What is the most expensive ${map.name} key?`,
      answer: `${top.name}, at about ${formatRoubles(top.buyPrice!)} to buy${top.buySource ? ` from ${top.buySource === "Flea Market" ? "the flea market" : top.buySource}` : ""}.`,
    });
  }
  entries.push({
    question: `How many keys are there on ${map.name}?`,
    answer: `${plural(map.keys.length, "key")} open locks on ${map.name}. The interactive map's key layer shows each locked door and which key opens it.`,
  });
  return entries;
}

export interface MapKeysPageData {
  gameMode: GameMode;
  config: { key: string; name: string };
  keys: MapKeys & { gameMode: GameMode };
  /** Other maps with a keys page. */
  otherMaps: KeyCount[];
  /** Quest pages for the tasks the keys list, by task name; null for a name several quests share. */
  questSlugs: Record<string, string | null>;
  metadata: Metadata;
}

export function MapKeysPage({ data }: { data: MapKeysPageData }) {
  const { config, keys: loaded, otherMaps, questSlugs } = data;
  const faq = keysFaq(loaded);
  return (
    // A phone folds the intro behind "About" and keeps the two buttons on one row, so the keys start near the top.
    <div className={cn(PAGE_COLUMN, "max-sm:gap-5")}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Keys by map", path: "/keys" },
          { name: `${config.name} keys`, path: `/keys/${config.key}` },
        ])}
      />
      <JsonLd data={faqPage(faq)} />
      <AboutHeader
        label={`About ${config.name} keys`}
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/keys" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">
              Keys by map
            </Link>
          </nav>
        }
        title={`${config.name} keys`}
        actions={
          <div className="flex flex-wrap gap-2 max-sm:grid max-sm:grid-cols-2">
            <Button asChild variant="outline">
              <Link href={mapQuestsPath(config.key)} aria-label={`${config.name} quests`}>
                <ClipboardList aria-hidden />
                <span className="sm:hidden">Quests</span>
                <span className="max-sm:hidden">{config.name} quests</span>
              </Link>
            </Button>
            <Button asChild>
              <Link href={`/maps/${config.key}`} aria-label="Interactive map">
                <MapIcon aria-hidden />
                <span className="sm:hidden">Map</span>
                <span className="max-sm:hidden">Interactive map</span>
              </Link>
            </Button>
          </div>
        }
      >
        Every key that opens a lock on {config.name}, with live buy and sell prices and the quests that need it. See
        where each locked door is on the{" "}
        <Link href={`/maps/${config.key}`} className="text-accent-hi underline underline-offset-2">
          interactive {config.name} map
        </Link>
        . <ServerModeNote rendered={loaded.gameMode} />
      </AboutHeader>
      <MapKeysView gameMode={loaded.gameMode} map={loaded} questSlugs={questSlugs} />
      <FaqSection id="keys-faq" title={`${config.name} key questions`} entries={faq} />
      <nav aria-label="Keys on other maps" className="flex flex-col gap-2">
        <h2 className={SECTION_HEADING}>Keys on other maps</h2>
        <ul className="flex flex-wrap gap-1.5">
          {otherMaps.map((map) => (
            <li key={map.key}>
              <Link
                href={`/keys/${map.key}`}
                className="inline-flex items-center gap-1.5 border border-line-2 bg-panel px-2.5 py-1.5 text-xs text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
              >
                <span>{map.name} keys</span>
                <span className="text-3xs tabular-nums text-ink-dim">{map.keys}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
