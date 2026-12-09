import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { ArrowLeft } from "lucide-react";
import { CaliberView } from "@/app/components/reference/caliber-view";
import { JsonLd, breadcrumbList, faqPage } from "@/app/components/seo/json-ld";
import { ServerModeNote } from "@/components/game-mode/server-mode-note";
import type { GameMode } from "@/components/game-mode/mode";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import { caliberFaq, type Caliber } from "@/app/lib/seo/ammo";
import { FaqSection } from "@/app/components/seo/faq-section";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";

export interface CaliberPageData {
  gameMode: GameMode;
  caliber: Caliber;
  /** Best-build weapons that fire the calibre. */
  weapons: BestBuildWeapon[];
  /** Other calibres for quick navigation. */
  otherCalibers?: { name: string; slug: string; count: number }[];
  metadata: Metadata;
}

export function CaliberPage({ data: { gameMode, caliber, weapons, otherCalibers = [] } }: { data: CaliberPageData }) {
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
        actions={
          <Button asChild variant="outline">
            <Link href="/ammo">
              <ArrowLeft aria-hidden />
              All calibres
            </Link>
          </Button>
        }
        intro={
          <>
            All {caliber.rounds.length} {caliber.name} rounds in Escape from Tarkov compared by armor penetration,
            damage, velocity, recoil and live prices.{" "}
            <ServerModeNote rendered={gameMode} />
          </>
        }
      />
      <CaliberView gameMode={gameMode} caliber={caliber} weapons={weapons} otherCalibers={otherCalibers} />
      <FaqSection id="caliber-faq" title={`${caliber.name} ammo questions`} entries={faq} />
    </div>
  );
}
