import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { AmmoTable } from "@/app/components/reference/ammo-table";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { ServerModeNote } from "@/components/game-mode/server-mode-note";
import type { GameMode } from "@/components/game-mode/mode";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import { caliberFaq, type Caliber } from "@/app/lib/seo/ammo";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";

export interface CaliberPageData {
  gameMode: GameMode;
  caliber: Caliber;
  /** Best-build weapons that fire the calibre. */
  weapons: BestBuildWeapon[];
  metadata: Metadata;
}

export function CaliberPage({ data: { gameMode, caliber, weapons } }: { data: CaliberPageData }) {
  const faq = caliberFaq(caliber);
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Ammo chart", path: "/ammo" },
          { name: `${caliber.name} ammo`, path: `/ammo/${caliber.slug}` },
        ])}
      />
      <JsonLd data={faqPage(faq)} />
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/ammo" className="hover:text-accent-hi hover:underline underline-offset-2">
              Ammo chart
            </Link>
          </nav>
        }
        title={`${caliber.name} ammo`}
        intro={
          <>
            All {caliber.rounds.length} {caliber.name} rounds in Escape from Tarkov, highest penetration first, with
            damage, armor damage, fragmentation chance, speed, recoil and the cheapest place to buy each.{" "}
            <ServerModeNote rendered={gameMode} />
          </>
        }
      />
      <AmmoTable caliber={caliber} />
      <FaqSection id="caliber-faq" title={`${caliber.name} ammo questions`} entries={faq} />
      {weapons.length > 0 && (
        <nav aria-labelledby="caliber-weapons" className="flex flex-col gap-2">
          <h2 id="caliber-weapons" className="text-xs font-bold uppercase tracking-widest text-accent">
            {caliber.name} weapon builds
          </h2>
          <ul className="flex flex-wrap gap-2">
            {weapons.map((weapon) => (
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
      )}
    </div>
  );
}
