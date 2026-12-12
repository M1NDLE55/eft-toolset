import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { Crosshair, Wrench } from "lucide-react";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { BEST_BUILDS_HUB_DESCRIPTION, BEST_BUILDS_HUB_NAME, BEST_BUILDS_HUB_TITLE } from "@/app/lib/seo/builds";
import { SITE_ORIGIN } from "@/app/lib/site";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { BestBuildsHubClient } from "@/app/components/gun-builder/best-builds-hub-client";

export const BEST_BUILDS_HUB_METADATA: Metadata = {
  title: BEST_BUILDS_HUB_TITLE,
  description: BEST_BUILDS_HUB_DESCRIPTION,
  alternates: { canonical: "/gun-builder/best" },
  openGraph: {
    title: `${BEST_BUILDS_HUB_TITLE} | EFT Toolset`,
    description: BEST_BUILDS_HUB_DESCRIPTION,
    url: "/gun-builder/best",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
};

export function BestBuildsHub({ weapons }: { weapons: BestBuildWeapon[] }) {
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Gun builder", path: "/gun-builder" },
          { name: BEST_BUILDS_HUB_NAME, path: "/gun-builder/best" },
        ])}
      />
      {weapons.length > 0 && (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: BEST_BUILDS_HUB_NAME,
            itemListElement: weapons.map((weapon, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: `Best ${weapon.shortName} build`,
              url: `${SITE_ORIGIN}/gun-builder/best/${weapon.slug}`,
            })),
          }}
        />
      )}
      <PageHeader
        eyebrow={
          <nav aria-label="Breadcrumb">
            <Link href="/gun-builder" className="hover:text-accent-hi hover:underline underline-offset-2 max-sm:inline-flex max-sm:min-h-9 max-sm:items-center">
              Gun builder
            </Link>
          </nav>
        }
        title="Best Tarkov weapon builds"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/gun-builder/gunsmith">
                <Wrench aria-hidden />
                Gunsmith builds
              </Link>
            </Button>
            <Button asChild>
              <Link href="/gun-builder">
                <Crosshair aria-hidden />
                Gun builder
              </Link>
            </Button>
          </>
        }
        intro={
          <>
            The lowest recoil and highest ergonomics build for every Escape from Tarkov weapon, worked out by the{" "}
            <Link href="/gun-builder" className="text-accent-hi underline underline-offset-2">
              gun builder
            </Link>
            &apos;s optimiser from parts sold by traders and on the flea market, with live prices. Search or filter by
            class and calibre, then open any build to tweak it.
          </>
        }
      />
      {weapons.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          The weapon list is temporarily unavailable. Try again in a moment.
        </p>
      ) : (
        <BestBuildsHubClient weapons={weapons} />
      )}
    </div>
  );
}
