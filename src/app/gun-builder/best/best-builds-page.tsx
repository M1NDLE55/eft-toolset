import type { Metadata } from "@/app/lib/seo/metadata";
import { ChevronRight, Target } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { BestBuildsView } from "@/app/components/gun-builder/best-builds-view";
import { ItemIconTile } from "@/app/components/reference/guide-primitives";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import type { GameMode } from "@/components/game-mode/mode";
import { bestBuildFaq, BEST_BUILDS_HUB_NAME } from "@/app/lib/seo/builds";
import type { BestBuildWeapon, WeaponBestBuilds } from "@/app/lib/builds/best-builds";
import { caliberSlug } from "@/app/lib/seo/ammo";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, SECTION_HEADING } from "@/app/components/global/page-header";

export interface BestBuildsPageData {
  gameMode: GameMode;
  slug: string;
  result: WeaponBestBuilds;
  /** Other weapons of the calibre, then of the class, for links. */
  sameCaliber: BestBuildWeapon[];
  sameClass: BestBuildWeapon[];
  metadata: Metadata;
}

function RelatedWeaponGrid({
  title,
  weapons,
  limit = 12,
  allHref,
}: {
  title: string;
  weapons: BestBuildWeapon[];
  limit?: number;
  allHref?: string;
}) {
  if (weapons.length === 0) return null;
  const shown = weapons.slice(0, limit);
  const shortNameCounts = new Map<string, number>();
  for (const weapon of shown) shortNameCounts.set(weapon.shortName, (shortNameCounts.get(weapon.shortName) ?? 0) + 1);
  return (
    <nav aria-label={title} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={SECTION_HEADING}>{title}</h2>
        {allHref && weapons.length > limit && (
          <Link
            href={allHref}
            className="text-3xs font-bold uppercase tracking-widest text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-10 max-sm:items-center"
          >
            Browse all weapons →
          </Link>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {shown.map((weapon) => {
          const displayName = (shortNameCounts.get(weapon.shortName) ?? 0) > 1 ? weapon.name : weapon.shortName;
          return (
          <li key={weapon.id}>
            <Link
              href={`/gun-builder/best/${weapon.slug}`}
              className="group flex items-center gap-3 border border-line bg-panel p-2.5 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ItemIconTile
                src={weapon.gridImageLink}
                width={64}
                height={36}
                className="h-9 w-16"
                imageClassName="max-h-8 p-0.5"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="relative truncate text-sm font-medium text-ink-strong group-hover:text-ink-title">
                  <span className="sr-only">Best </span>
                  {displayName}
                  <span className="sr-only"> build</span>
                </span>
                {weapon.caliber && <span className="truncate text-xs text-ink-muted">{weapon.caliber}</span>}
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint group-hover:text-accent" aria-hidden />
            </Link>
          </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function BestBuildsPage({ data: { slug, result, sameCaliber, sameClass } }: { data: BestBuildsPageData }) {
  const faq = bestBuildFaq(result);
  const url = `/gun-builder/best/${slug}`;
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Gun builder", path: "/gun-builder" },
          { name: BEST_BUILDS_HUB_NAME, path: "/gun-builder/best" },
          { name: `Best ${result.weapon.shortName} build`, path: url },
        ])}
      />
      <JsonLd data={faqPage(faq)} />
      <BestBuildsView
        result={result}
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/gun-builder" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-9 max-sm:items-center">
              Gun builder
            </Link>
            {" / "}
            <Link href="/gun-builder/best" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-9 max-sm:items-center">
              {BEST_BUILDS_HUB_NAME}
            </Link>
          </nav>
        }
      />
      {result.weapon.caliber && (
        <Link
          href={`/ammo/${caliberSlug(result.weapon.caliber)}`}
          className="group flex items-center gap-3 border border-accent-line bg-accent-deep px-4 py-3 transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex size-9 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
            <Target className="h-4 w-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-xs font-bold uppercase tracking-widest text-ink-title group-hover:text-accent-hi">
              Compare every {result.weapon.caliber} round
            </span>
            <span className="text-xs text-ink-mid">
              See armor class penetration, flesh damage, recoil modifiers and live prices for the {result.weapon.shortName}.
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-accent transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      )}
      <FaqSection id="build-faq" title={`${result.weapon.shortName} build questions`} entries={faq} />
      <RelatedWeaponGrid
        title={`More ${result.weapon.caliber ?? ""} weapon builds`.replace("  ", " ")}
        weapons={sameCaliber}
        limit={12}
        allHref="/gun-builder/best"
      />
      <RelatedWeaponGrid
        title={`More ${result.weapon.weaponClass.toLowerCase()}`}
        weapons={sameClass}
        limit={12}
        allHref="/gun-builder/best"
      />
    </div>
  );
}
