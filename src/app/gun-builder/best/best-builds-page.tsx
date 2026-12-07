import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { BestBuildsView } from "@/app/components/gun-builder/best-builds-view";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import type { GameMode } from "@/components/game-mode/mode";
import { bestBuildFaq, BEST_BUILDS_HUB_NAME } from "@/app/lib/seo/builds";
import type { BestBuildWeapon, WeaponBestBuilds } from "@/app/lib/builds/best-builds";
import { caliberSlug } from "@/app/lib/seo/ammo";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN } from "@/app/components/global/page-header";

export interface BestBuildsPageData {
  gameMode: GameMode;
  slug: string;
  result: WeaponBestBuilds;
  /** Other weapons of the calibre, then of the class, for links. */
  sameCaliber: BestBuildWeapon[];
  sameClass: BestBuildWeapon[];
  metadata: Metadata;
}

export function BestBuildsPage({ data: { gameMode, slug, result, sameCaliber, sameClass } }: { data: BestBuildsPageData }) {
  const faq = bestBuildFaq(result);
  const url = `/gun-builder/best/${slug}`;
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: BEST_BUILDS_HUB_NAME, path: "/gun-builder/best" },
          { name: `Best ${result.weapon.shortName} build`, path: url },
        ])}
      />
      <JsonLd data={faqPage(faq)} />
      <BestBuildsView
        result={result}
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/gun-builder/best" className="hover:text-accent-hi hover:underline underline-offset-2">
              {BEST_BUILDS_HUB_NAME}
            </Link>
          </nav>
        }
      />
      {result.weapon.caliber && (
        <p className="-mt-4 text-sm text-ink-mid">
          Choosing a round?{" "}
          <Link href={`/ammo/${caliberSlug(result.weapon.caliber)}`} className="text-accent-hi underline underline-offset-2">
            Compare every {result.weapon.caliber} round
          </Link>{" "}
          by penetration, damage and price.
        </p>
      )}
      <FaqSection id="build-faq" title={`${result.weapon.shortName} build questions`} entries={faq} />
      {[
        { title: `More ${result.weapon.caliber ?? ""} weapon builds`.replace("  ", " "), list: sameCaliber },
        { title: `More ${result.weapon.weaponClass.toLowerCase()}`, list: sameClass },
      ]
        .filter((group) => group.list.length > 0)
        .map((group) => (
          <nav key={group.title} aria-label={group.title} className="flex flex-col gap-2">
            <h2 className="text-xs font-bold uppercase tracking-widest text-accent">{group.title}</h2>
            <ul className="flex flex-wrap gap-2">
              {group.list.map((weapon) => (
                <li key={weapon.id}>
                  <Link
                    href={`/gun-builder/best/${weapon.slug}`}
                    className="inline-block border border-line-2 px-2.5 py-1.5 text-xs text-ink-soft hover:border-accent hover:text-ink-title"
                  >
                    Best {weapon.shortName} build
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
    </div>
  );
}
