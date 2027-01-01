import { ExternalLink, KeyRound, MapPinOff } from "lucide-react";
import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { isItemSlug } from "@/app/lib/item-links";
import { ExtractList, TransitList } from "@/app/components/maps/map-guide";
import { formatChance, isNamedBoss, type MapGuide, type MapKey } from "@/app/lib/seo/map";
import { plural } from "@/app/lib/seo/format";
import { undrawnMapCoverageText, type FloorPlan, type LootContainerCount, type UndrawnMapCoverage } from "@/app/lib/maps/undrawn";
import { curatedNote } from "@/app/lib/maps/extract-rules";
import { FloorPlanFigure } from "@/app/components/maps/floor-plan";
import type { MapBoss, MapExtract, MapTransit } from "@/app/lib/types/raidPlanner";

/**
 * A map tarkov.dev has raid data for but no drawing (End of the Line): the facts the data has, read on
 * the server from the PVP data, in place of the interactive map. Nothing here says where anything
 * is, and nothing says an extract is always open: tarkov.dev doesn't say what an extract needs
 * beyond an item to hand over, so the rest comes from the curated rules (extract-rules.ts).
 */
export interface UndrawnMapPageData {
  kind: "undrawn";
  mapKey: string;
  name: string;
  players: string | null;
  raidDuration: number | null;
  accessKeys: { name: string; normalizedName: string | null }[];
  wiki: string | null;
  /** One entry per boss or group, as the map guide merges them. */
  bosses: MapBoss[];
  extracts: MapGuide["extracts"];
  transits: MapTransit[];
  /** Keys that open the map's locks. */
  keys: MapKey[];
  keylessLocks: number;
  allLocksAreDoors: boolean;
  /** Each container type with how many there are, most common first. */
  lootContainers: LootContainerCount[];
  /** What tarkov.dev has and lacks for the map, for the note at the top. */
  coverage: UndrawnMapCoverage;
  /** The game's floor plan picture, shown in place of a map while there is one. */
  floorPlan: FloorPlan | null;
  metadata: Metadata;
}

const panel = "border border-line bg-panel";

function escortText(boss: MapBoss) {
  if (boss.escorts <= 0) return null;
  const names = [...new Set((boss.escortKinds ?? []).map((kind) => kind.name))];
  return `up to ${plural(boss.escorts, "escort")}${names.length ? ` (${names.join(", ")})` : ""}`;
}

export function UndrawnMapPage({ data }: { data: UndrawnMapPageData }) {
  const { mapKey, name, players, raidDuration, accessKeys, wiki, bosses, extracts, transits, keys, keylessLocks, allLocksAreDoors, lootContainers, coverage, floorPlan } = data;
  const noteFor = (extract: MapExtract) => curatedNote(mapKey, extract.name);
  const lock = allLocksAreDoors ? "locked door" : "lock";
  const facts = [players ? `${players} players` : null, raidDuration ? `${raidDuration}-minute raids` : null].filter(Boolean);
  return (
    <div className={PAGE_MAIN}>
      <div className={PAGE_COLUMN}>
        <JsonLd
          data={breadcrumbList([
            { name: "EFT Toolset", path: "/" },
            { name: "Maps", path: "/maps" },
            { name: name, path: `/maps/${mapKey}` },
          ])}
        />
        <PageHeader
          eyebrow={
            <nav aria-label="Breadcrumb">
              <Link href="/maps" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-10 max-sm:items-center">
                Maps
              </Link>
            </nav>
          }
          title={name}
          meta={facts.length > 0 && <p>{facts.join(" · ")}</p>}
        />

        {floorPlan ? (
          <FloorPlanFigure
            plan={floorPlan}
            mapName={name}
            detail={`${undrawnMapCoverageText(name, coverage)}, so nothing can be drawn or planned on it, and nothing below has a place on the picture.`}
          />
        ) : (
          <p className="flex items-start gap-2 border border-dashed border-line-2 p-4 text-sm text-ink-mid">
            <MapPinOff className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span>
              No drawn map yet. {undrawnMapCoverageText(name, coverage)}, so there is nothing to draw on or plan a route
              over. This page lists what the data has.
            </span>
          </p>
        )}

        {accessKeys.length > 0 && (
          <section aria-labelledby="map-access" className="flex flex-col gap-2">
            <h2 id="map-access" className={SECTION_HEADING}>
              To enter {name}
            </h2>
            <ul className={`${panel} divide-y divide-raised-2 text-sm`}>
              {accessKeys.map((key) => (
                <li key={key.name} className="flex items-center gap-2 px-3 py-2">
                  <KeyRound className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
                  {key.normalizedName && isItemSlug(key.normalizedName) ? (
                    <ItemRundownLink item={key} className="text-ink underline-offset-2 hover:text-ink-title hover:underline">
                      {key.name}
                    </ItemRundownLink>
                  ) : (
                    <span className="text-ink">{key.name}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {(extracts.pmc.length > 0 || extracts.scav.length > 0 || extracts.shared.length > 0) && (
          <section aria-labelledby="map-extracts" className="flex flex-col gap-2">
            <h2 id="map-extracts" className={SECTION_HEADING}>
              {name} extracts
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <ExtractList title="PMC extracts" extracts={extracts.pmc} noteFor={noteFor} />
              <ExtractList title="Scav extracts" extracts={extracts.scav} />
              <ExtractList title="PMC and Scav" extracts={extracts.shared} noteFor={noteFor} />
            </div>
          </section>
        )}

        {transits.length > 0 && (
          <section aria-labelledby="map-transits" className="flex flex-col gap-2">
            <h2 id="map-transits" className={SECTION_HEADING}>
              {name} transits
            </h2>
            <TransitList transits={transits} />
          </section>
        )}

        {(keys.length > 0 || keylessLocks > 0) && (
          <section aria-labelledby="map-locks" className="flex flex-col gap-2">
            <h2 id="map-locks" className={SECTION_HEADING}>
              {name} {lock}s and keys
            </h2>
            <ul className={`${panel} divide-y divide-raised-2 text-sm`}>
              {keys.map((key) => (
                <li key={key.name} className="flex items-baseline justify-between gap-3 px-3 py-2">
                  <span className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 self-center text-accent" aria-hidden />
                    {key.normalizedName && isItemSlug(key.normalizedName) ? (
                      <ItemRundownLink item={key} className="text-ink underline-offset-2 hover:text-ink-title hover:underline">
                        {key.name}
                      </ItemRundownLink>
                    ) : (
                      <span className="text-ink">{key.name}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs text-ink-muted">Opens {plural(key.locks, lock)}</span>
                </li>
              ))}
              {keylessLocks > 0 && (
                <li className="px-3 py-2 text-ink-mid">{plural(keylessLocks, lock)} with no key in the data</li>
              )}
            </ul>
          </section>
        )}

        {bosses.length > 0 && (
          <section aria-labelledby="map-bosses" className="flex flex-col gap-2">
            <h2 id="map-bosses" className={SECTION_HEADING}>
              {bosses.some(isNamedBoss) ? `${name} bosses and spawn chances` : `${name} special spawns`}
            </h2>
            <ul className={`${panel} divide-y divide-raised-2 text-sm`}>
              {bosses.map((boss) => {
                const escorts = escortText(boss);
                return (
                  <li key={boss.name} className="flex flex-col gap-0.5 px-3 py-2">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-semibold text-ink-strong">{boss.name}</span>
                      <span className="shrink-0 tabular-nums text-ink-title">{formatChance(boss.spawnChance)}</span>
                    </span>
                    {escorts && <span className="text-xs text-ink-muted">{escorts}</span>}
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-ink-muted">PVP chances. Spawn areas aren&apos;t named in the data yet.</p>
          </section>
        )}

        {lootContainers.length > 0 && (
          <section aria-labelledby="map-loot-containers" className="flex flex-col gap-2">
            <h2 id="map-loot-containers" className={SECTION_HEADING}>
              {name} loot containers
            </h2>
            <ul className={`${panel} grid grid-cols-1 gap-x-6 px-3 py-1 text-sm sm:grid-cols-2 md:grid-cols-3`}>
              {lootContainers.map((container) => (
                <li key={container.name} className="flex items-baseline justify-between gap-2 py-1">
                  <span className="text-ink">{container.name}</span>
                  <span className="shrink-0 tabular-nums text-ink-title">{container.count}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-ink-muted">
              How many of each container the PVP data lists. It counts containers only, not loose loot, and without a drawn map we can&apos;t
              show where they are.
            </p>
          </section>
        )}

        {wiki && (
          <p className="text-sm text-ink-mid">
            <a href={wiki} rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent-hi underline underline-offset-2">
              {name} on the Escape from Tarkov Wiki
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
