import { briefingStartPath, mapQuestsPath } from "@/app/lib/seo/map-quests";
import Link from "@/app/lib/navigation/link";
import { ArrowRight, ChevronDown, KeyRound } from "lucide-react";
import type { MapConfig } from "@/app/lib/maps/types";
import type { MapExtract, MapTransit } from "@/app/lib/types/raidPlanner";
import { isItemSlug } from "@/app/lib/item-links";
import { formatChance, isNamedBoss, list, mapIntro, type MapGuide as Guide, type MapGuideFacts } from "@/app/lib/seo/map";
import type { FaqEntry } from "@/app/lib/seo/item";
import { formatRoubles, plural } from "@/app/lib/seo/format";
import { FaqSection } from "@/app/components/seo/faq-section";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { SECTION_HEADING } from "@/app/components/global/page-header";

export const MAP_GUIDE_ID = "map-guide";
/** Height of the strip under the map that links down to the guide. */
export const MAP_GUIDE_STRIP_CLASS = "h-11";

const heading = SECTION_HEADING;
const panel = "border border-line bg-panel";

/** What an extract takes: a fee, or an item to hand over, linked to its page. */
function TransferText({ item }: { item: NonNullable<MapExtract["transferItem"]> }) {
  if (/^roubles?$/i.test(item.name)) return <>Costs {formatRoubles(item.count)}</>;
  const name =
    item.normalizedName && isItemSlug(item.normalizedName) ? (
      <ItemRundownLink item={item} className="underline-offset-2 hover:text-ink-title hover:underline">
        {item.name}
      </ItemRundownLink>
    ) : (
      item.name
    );
  return (
    <>
      Needs {item.count > 1 ? `${item.count}× ` : ""}
      {name}
    </>
  );
}

/**
 * Extracts with what each takes. That sits beside the name where it fits, and wraps below it in full where
 * it doesn't. `noteFor` gives a need the data doesn't list.
 */
export function ExtractList({
  title,
  extracts,
  noteFor,
}: {
  title: string;
  extracts: MapExtract[];
  noteFor?: (extract: MapExtract) => string | null;
}) {
  if (extracts.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-2xs font-bold uppercase tracking-widest text-ink-body">
        {title} <span className="text-ink-dim">· {extracts.length}</span>
      </h3>
      <ul className={`${panel} divide-y divide-raised-2 text-sm`}>
        {extracts.map((extract) => {
          const need = extract.transferItem ? <TransferText item={extract.transferItem} /> : noteFor?.(extract);
          return (
            <li key={extract.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-1.5">
              <span className="min-w-0 text-ink">{extract.name}</span>
              {need && <span className="min-w-0 text-xs text-ink-muted">{need}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function TransitList({ transits }: { transits: MapTransit[] }) {
  return (
    <ul className={`${panel} divide-y divide-raised-2 text-sm`}>
      {transits.map((transit) => (
        <li key={transit.id} className="flex flex-col gap-0.5 px-3 py-1.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
          <span className="text-ink">{transit.description}</span>
          {transit.conditions && <span className="text-xs text-ink-muted">{transit.conditions}</span>}
        </li>
      ))}
    </ul>
  );
}

export function MapGuideStrip({ config, hasKeys = false }: { config: MapConfig; hasKeys?: boolean }) {
  return (
    <div className={`${MAP_GUIDE_STRIP_CLASS} flex items-stretch border-t border-line bg-base`}>
      <a
        href={`#${MAP_GUIDE_ID}`}
        className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-3 text-3xs font-bold uppercase tracking-widest text-accent hover:text-accent-hi focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span className="truncate">{config.name} extracts, bosses, keys &amp; quests</span>
        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
      </a>
      {hasKeys && (
        <Link
          href={`/keys/${config.key}`}
          className="flex shrink-0 items-center gap-1.5 border-l border-line px-3 text-3xs font-bold uppercase tracking-widest text-accent-hi transition-colors hover:bg-accent-wash hover:text-ink-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Keys
        </Link>
      )}
    </div>
  );
}

/** A written guide under the interactive map, from the same data: indexable and quick to scan. */
export function MapGuide({
  config,
  details,
  guide,
  faq,
}: {
  config: MapConfig;
  details: MapGuideFacts;
  guide: Guide;
  faq: FaqEntry[];
}) {
  const name = config.name;
  return (
    <section id={MAP_GUIDE_ID} aria-labelledby="map-guide-title" className="flex justify-center px-4 py-10">
      <div className="flex w-full max-w-[min(56rem,var(--page-width))] flex-col gap-8">
        <div className="flex flex-col gap-2">
          <h2 id="map-guide-title" className="text-xl font-black uppercase tracking-widest text-ink-title">
            {name} map guide
          </h2>
          <p className="max-w-3xl text-sm text-ink-mid">{mapIntro(name, details, guide)}</p>
        </div>

        {(guide.extracts.pmc.length > 0 || guide.extracts.scav.length > 0 || guide.extracts.shared.length > 0) && (
          <section aria-labelledby="map-extracts" className="flex flex-col gap-3">
            <h2 id="map-extracts" className={heading}>
              {name} extracts
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <ExtractList title="PMC extracts" extracts={guide.extracts.pmc} />
              <ExtractList title="Scav extracts" extracts={guide.extracts.scav} />
              <ExtractList title="PMC and Scav" extracts={guide.extracts.shared} />
            </div>
            {guide.disabledExtracts.length > 0 && (
              <p className="text-xs text-ink-muted">
                Co-op extracts are disabled in Seasonal, so {list(guide.disabledExtracts)} {guide.disabledExtracts.length === 1 ? "isn't" : "aren't"} listed or on the map.
              </p>
            )}
          </section>
        )}

        {details.transits.length > 0 && (
          <section aria-labelledby="map-transits" className="flex flex-col gap-3">
            <h2 id="map-transits" className={heading}>
              {name} transits
            </h2>
            <TransitList transits={details.transits} />
          </section>
        )}

        {guide.bosses.length > 0 && (
          <section aria-labelledby="map-bosses" className="flex flex-col gap-3">
            <h2 id="map-bosses" className={heading}>
              {guide.bosses.some(isNamedBoss) ? `${name} bosses and spawn chances` : `${name} special spawns`}
            </h2>
            <ul className={`${panel} divide-y divide-raised-2 text-sm`}>
              {guide.bosses.map((boss) => {
                const locations = Array.from(new Set(boss.locations.map((location) => location.name))).filter(Boolean);
                return (
                  <li key={boss.name} className="flex flex-col gap-0.5 px-3 py-2">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-semibold text-ink-strong">{boss.name}</span>
                      <span className="shrink-0 tabular-nums text-ink-title">{formatChance(boss.spawnChance)}</span>
                    </span>
                    {(locations.length > 0 || boss.escorts > 0) && (
                      <span className="text-xs text-ink-muted">
                        {locations.length > 0 && `Spawns at ${locations.join(", ")}`}
                        {locations.length > 0 && boss.escorts > 0 && " · "}
                        {boss.escorts > 0 && `up to ${plural(boss.escorts, "guard")}`}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {guide.keys.length > 0 && (
          <section aria-labelledby="map-keys" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="map-keys" className={heading}>
                  {name} keys
                </h2>
                <Link
                  href={`/keys/${config.key}`}
                  className="inline-flex shrink-0 items-center gap-1.5 border border-accent-line bg-accent-wash px-3 py-1.5 text-3xs font-bold uppercase tracking-widest text-accent-hi transition-colors hover:border-accent hover:text-ink-title"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden />
                  All {name} keys &amp; prices
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              </div>
              <p className="text-xs text-ink-muted">
                {plural(guide.keys.length, "key")} open locks on {name}
                {guide.powerLocks > 0 && `, and ${plural(guide.powerLocks, "lock")} also ${guide.powerLocks === 1 ? "needs" : "need"} power`}
                . Open any key below for its price and the tasks that need it.
              </p>
            </div>
            <ul className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {guide.keys.map((key) => (
                <li key={key.name} className="flex items-baseline justify-between gap-2 border-b border-raised-2 py-1.5 text-sm">
                  {key.normalizedName && isItemSlug(key.normalizedName) ? (
                    <ItemRundownLink item={key} className="truncate text-ink underline-offset-2 hover:text-ink-title hover:underline">
                      {key.name}
                    </ItemRundownLink>
                  ) : (
                    <span className="truncate text-ink">{key.name}</span>
                  )}
                  {key.locks > 1 && <span className="shrink-0 text-xs text-ink-dim">{key.locks} locks</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="map-quests" className="flex flex-col gap-2">
          <h2 id="map-quests" className={heading}>
            {name} quests
          </h2>
          <p className="text-sm text-ink-mid">
            <Link href={mapQuestsPath(config.key)} className="text-accent-hi underline underline-offset-2">
              See every quest on {name}
            </Link>{" "}
            with the keys it needs, or{" "}
            <Link href={briefingStartPath(config.key)} className="text-accent-hi underline underline-offset-2">
              plan a {name} raid around your quests
            </Link>
            : the map with their objectives marked, each quest&apos;s steps, and the keys and items to bring.
          </p>
        </section>

        {faq.length > 0 && (
          <FaqSection id="map-faq" title={`${name} questions`} entries={faq} />
        )}
      </div>
    </section>
  );
}
