import type { Metadata } from "@/app/lib/seo/metadata";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { WEAPON_CLASSES } from "@/app/lib/builds/weapon-classes";
import { BEST_BUILDS_HUB_DESCRIPTION, BEST_BUILDS_HUB_NAME, BEST_BUILDS_HUB_TITLE } from "@/app/lib/seo/builds";
import { SITE_ORIGIN } from "@/app/lib/site";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";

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
  const groups = WEAPON_CLASSES.map((entry) => ({
    name: entry.name,
    weapons: weapons.filter((weapon) => weapon.weaponClass === entry.name).sort((a, b) => a.shortName.localeCompare(b.shortName)),
  })).filter((group) => group.weapons.length > 0);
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
        title="Best Tarkov weapon builds"
        intro={
          <>
            The lowest recoil and highest ergonomics build for every Escape from Tarkov weapon, worked out by the{" "}
            <Link href="/gun-builder" className="text-accent-hi underline underline-offset-2">
              gun builder
            </Link>
            &apos;s optimiser from parts you can buy from traders and the flea market, with live prices. Pick a weapon to see
            every part, its stats next to the factory preset, and open the build to change it.
          </>
        }
      />
      {groups.length === 0 && (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          The weapon list is temporarily unavailable. Try again in a moment.
        </p>
      )}
      {groups.map((group) => (
        <section key={group.name} aria-labelledby={`class-${group.name}`} className="flex flex-col gap-3">
          <h2 id={`class-${group.name}`} className="text-xs font-bold uppercase tracking-widest text-accent">
            {group.name}
          </h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {group.weapons.map((weapon) => (
              <li key={weapon.id}>
                <Link
                  href={`/gun-builder/best/${weapon.slug}`}
                  className="group flex items-center gap-3 border border-line bg-panel p-2 transition-colors hover:border-accent"
                >
                  <span className="flex h-10 w-16 shrink-0 items-center justify-center bg-base">
                    {weapon.gridImageLink && (
                      <Image src={weapon.gridImageLink} alt="" width={64} height={40} className="max-h-10 w-auto object-contain" />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-semibold text-ink-strong group-hover:text-ink-title">
                      Best {weapon.shortName} build
                    </span>
                    <span className="truncate text-xs text-ink-low">{weapon.caliber ?? weapon.name}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
