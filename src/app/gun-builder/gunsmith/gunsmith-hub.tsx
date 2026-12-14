import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { Award, Crosshair } from "lucide-react";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import { GUNSMITH_HUB_DESCRIPTION, GUNSMITH_HUB_NAME, GUNSMITH_HUB_TITLE } from "@/app/lib/seo/gunsmith";
import { SITE_ORIGIN } from "@/app/lib/site";
import type { GunsmithTaskSummary } from "@/app/lib/builds/gunsmith-pages";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { GunsmithHubClient } from "@/app/components/gun-builder/gunsmith-hub-client";

export const GUNSMITH_HUB_METADATA: Metadata = {
  title: GUNSMITH_HUB_TITLE,
  description: GUNSMITH_HUB_DESCRIPTION,
  alternates: { canonical: "/gun-builder/gunsmith" },
  openGraph: {
    title: `${GUNSMITH_HUB_TITLE} | EFT Toolset`,
    description: GUNSMITH_HUB_DESCRIPTION,
    url: "/gun-builder/gunsmith",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
};

export function GunsmithHub({ tasks }: { tasks: GunsmithTaskSummary[] }) {
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd
        data={breadcrumbList([
          { name: "EFT Toolset", path: "/" },
          { name: "Gun builder", path: "/gun-builder" },
          { name: GUNSMITH_HUB_NAME, path: "/gun-builder/gunsmith" },
        ])}
      />
      {tasks.length > 0 && (
        <JsonLd
          data={{
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: GUNSMITH_HUB_NAME,
            itemListElement: tasks.map((task, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: `${task.name} build`,
              url: `${SITE_ORIGIN}/gun-builder/gunsmith/${task.slug}`,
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
        title="Tarkov Gunsmith builds"
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/gun-builder/best">
                <Award aria-hidden />
                Best weapon builds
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
            A ready build for every Gunsmith task, following the EFT Wiki&apos;s tested parts lists, with where to buy each
            part and its live trader or flea price. Where the wiki has no list, or its list no longer passes, the{" "}
            <Link href="/gun-builder" className="text-accent-hi underline underline-offset-2">
              gun builder
            </Link>{" "}
            works one out. Every build is checked against the task&apos;s requirements (ergonomics, recoil, weight,
            magazine, sighting range and required parts) and opens in the gun builder.
          </>
        }
      />
      {tasks.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          The task list is temporarily unavailable. Try again in a moment.
        </p>
      ) : (
        <GunsmithHubClient tasks={tasks} />
      )}
    </div>
  );
}
