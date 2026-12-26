import { ExternalLink, KeyRound, MapPinOff } from "lucide-react";
import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { PAGE_COLUMN, PAGE_MAIN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { isItemSlug } from "@/app/lib/item-links";
import { formatChance, isNamedBoss } from "@/app/lib/seo/map";
import { plural } from "@/app/lib/seo/format";
import type { MapBoss } from "@/app/lib/types/raidPlanner";

/**
 * A map tarkov.dev has raid data for but no drawing (End of the Line): the facts the data has, read on
 * the server from the PVP data, in place of the interactive map.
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
  metadata: Metadata;
}

const panel = "border border-line bg-panel";

function escortText(boss: MapBoss) {
  if (boss.escorts <= 0) return null;
  const names = [...new Set((boss.escortKinds ?? []).map((kind) => kind.name))];
  return `up to ${plural(boss.escorts, "escort")}${names.length ? ` (${names.join(", ")})` : ""}`;
}

export function UndrawnMapPage({ data }: { data: UndrawnMapPageData }) {
  const { mapKey, name, players, raidDuration, accessKeys, wiki, bosses } = data;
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

        <p className="flex items-start gap-2 border border-dashed border-line-2 p-4 text-sm text-ink-mid">
          <MapPinOff className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <span>
            No drawn map yet. tarkov.dev has published {name}&apos;s raid details and bosses, but no map drawing,
            extracts or loot, so there is nothing to draw on or plan a route over. This page lists what the data has.
          </span>
        </p>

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
