import type { ReactNode } from "react";
import { ArrowRight, MapPin } from "lucide-react";
import type { DescribedBuild } from "@/app/lib/builds/best-builds";
import { formatMoney, Rubles } from "@/app/lib/currency";
import { ItemNameLink } from "@/app/components/reference/guide-primitives";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { OpenInBuilderLink } from "./open-in-builder-link";

const heading = SECTION_HEADING;

type BuildPart = DescribedBuild["parts"][number];

/** Where a guide (the EFT Wiki's shopping list) says to get a part: "Peacekeeper", "LL2 (Barter) / LL3". */
export interface PartSource {
  soldBy: string;
  loyaltyLevel: string;
  /** Each trader with its loyalty level. */
  offers?: { trader: string; loyaltyLevel: string }[];
}

function liveTraderLabel(part: BuildPart) {
  if (!part.traderName) return "Trader";
  return part.traderLevel ? `${part.traderName} LL${part.traderLevel}` : part.traderName;
}

function sourceBadge(part: BuildPart): { label: string; className: string } {
  if (part.withWeapon) return { label: "With preset", className: "border-line-2 bg-raised text-ink-muted" };
  if (part.source === "flea") return { label: "Flea", className: "border-accent-line bg-accent-wash text-accent-hi" };
  if (part.source === "trader") return { label: liveTraderLabel(part), className: "border-line-2 bg-base text-ink-soft" };
  if (part.source === "barter") return { label: "Barter", className: "border-line-2 bg-base text-ink-soft" };
  return { label: "Not for sale", className: "border-amber-900/50 bg-amber-950/30 text-amber-300" };
}

const LOOT_ONLY = /^loot\s*only$/i;

/** Where flea parts are priced in another currency: the rate the rouble total counts them at. */
function foreignRate(build: DescribedBuild) {
  const foreign = build.parts.find((part) => part.fleaForeign)?.fleaForeign;
  return foreign ? `Flea parts at ${Rubles.format(foreign.rubPerUnit)} per ${foreign.currency === "EUR" ? "euro" : "dollar"}` : null;
}

/** "LL2 (Barter); LL3" reads as "LL2 (Barter), LL3". */
function cleanLevel(level: string) {
  return level.replace(/\s*;\s*/g, ", ").trim();
}

function offerLabel(offer: { trader: string; loyaltyLevel: string }) {
  if (LOOT_ONLY.test(offer.trader)) return "Loot only";
  return [offer.trader, cleanLevel(offer.loyaltyLevel)].filter(Boolean).join(" ");
}

/**
 * What to say about where the guide gets a part, next to its live price: nothing when the live badge
 * already says it ("Peacekeeper LL3" both ways), only what the badge leaves out when it says part of it
 * ("Also: Peacekeeper LL2 (Barter)"), and every offer otherwise.
 */
export function partSourceLine(part: BuildPart, source: PartSource | undefined): { label: string; text: string } | null {
  if (!source || part.withWeapon) return null;
  const offers = source.offers?.length ? source.offers : [{ trader: source.soldBy, loyaltyLevel: source.loyaltyLevel }];
  const named = offers.filter((offer) => offer.trader.trim() || offer.loyaltyLevel.trim());
  if (named.length === 0) return null;
  if (part.source === "trader" && part.traderName && part.traderLevel) {
    const trader = part.traderName.toLowerCase();
    const level = `ll${part.traderLevel}`;
    let repeated = false;
    const rest = named.flatMap((offer) => {
      if (offer.trader.trim().toLowerCase() !== trader) return [offer];
      // "LL2 (Barter); LL3" with the live offer at LL3 leaves "LL2 (Barter)".
      const levels = offer.loyaltyLevel.split(/\s*;\s*/).filter(Boolean);
      const left = levels.filter((entry) => entry.trim().toLowerCase() !== level);
      if (left.length === levels.length) return [offer];
      repeated = true;
      return left.length ? [{ ...offer, loyaltyLevel: left.join("; ") }] : [];
    });
    if (repeated) return rest.length ? { label: "Also", text: rest.map(offerLabel).join(" · ") } : null;
  }
  return { label: "Wiki", text: named.map(offerLabel).join(" · ") };
}

/** A build's parts, each with its slot, price and where to buy it, and a link to open it. */
export function BuildPartsSection({
  id,
  title,
  build,
  linkLabel = "Open in gun builder",
  partSources,
  badge,
}: {
  id: string;
  title: string;
  build: DescribedBuild;
  linkLabel?: string;
  /** Where a guide says to get each part, by item id: shown under the part with its live price. */
  partSources?: Record<string, PartSource>;
  /** Shown beside the title, such as where the build comes from. */
  badge?: ReactNode;
}) {
  const boughtCount = build.parts.filter((part) => !part.withWeapon).length;
  const presetCount = build.parts.length - boughtCount;

  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 id={id} className={cn(heading, "text-balance")}>
            {title}
          </h2>
          <span className="text-3xs uppercase tracking-widest text-ink-muted">
            {build.parts.length} {build.parts.length === 1 ? "part" : "parts"}
            {presetCount > 0 && ` · ${boughtCount} bought, ${presetCount} with preset`}
          </span>
          {badge}
        </div>
        <Button asChild size="sm" variant="outline">
          <OpenInBuilderLink href={build.shareHref}>
            {linkLabel}
            <ArrowRight aria-hidden className="h-3.5 w-3.5" />
          </OpenInBuilderLink>
        </Button>
      </div>
      <div className="overflow-x-auto border border-line bg-panel">
        <table className="w-full table-fixed text-sm">
          <colgroup>
            <col />
            <col className="w-36 sm:w-44" />
          </colgroup>
          <thead className="border-b border-line bg-raised text-left text-3xs uppercase tracking-widest text-ink-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-bold">Slot &amp; part</th>
              <th scope="col" className="py-2 pr-3 pl-1 text-right font-bold sm:px-3">Price &amp; source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-raised-2">
            {build.parts.map((part, index) => {
              const badge = sourceBadge(part);
              const where = partSourceLine(part, partSources?.[part.itemId]);
              return (
                <tr key={`${part.slot}-${index}`} className="hover:bg-accent-deep">
                  <td className="px-3 py-2 align-top [overflow-wrap:anywhere]">
                    <span className="block text-3xs font-bold uppercase tracking-wider text-ink-muted">{part.slot}</span>
                    <ItemNameLink name={part.name} slug={part.slug} className="text-ink-strong" />
                    {where && (
                      <span className="mt-1 flex items-start gap-1 text-2xs leading-snug text-ink-soft" data-part-source>
                        <MapPin aria-hidden className="mt-px h-3 w-3 shrink-0 text-accent" />
                        <span>
                          <span className="font-bold uppercase tracking-wider text-ink-muted">{where.label}:</span> {where.text}
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 pl-1 text-right align-top sm:px-3">
                    {!part.withWeapon && (
                      <span className="block whitespace-nowrap tabular-nums font-medium text-ink-strong">
                        {part.priceRUB === null
                          ? "-"
                          : part.fleaForeign
                            ? formatMoney(part.fleaForeign.amount, part.fleaForeign.currency)
                            : Rubles.format(part.priceRUB)}
                      </span>
                    )}
                    <span
                      className={cn(
                        "inline-block max-w-full border px-1.5 py-0.5 text-right text-4xs font-bold uppercase leading-tight tracking-wide [overflow-wrap:anywhere] sm:tracking-wider",
                        !part.withWeapon && "mt-0.5",
                        badge.className
                      )}
                    >
                      {badge.label}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {build.costRUB !== null && (
            <tfoot className="border-t border-line bg-raised">
              <tr>
                <th scope="row" className="px-3 py-2 text-left text-3xs font-bold uppercase tracking-widest text-ink-muted">
                  Estimated total <span className="font-normal normal-case tracking-normal">(including weapon)</span>
                </th>
                <td className="py-2 pr-3 pl-1 text-right font-semibold whitespace-nowrap tabular-nums text-ink-title sm:px-3">
                  {Rubles.format(build.costRUB)}
                  {foreignRate(build) && <span className="block text-3xs font-normal text-ink-muted">{foreignRate(build)}</span>}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}
