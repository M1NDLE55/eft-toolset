import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { Map as MapIcon, Tag } from "lucide-react";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import type { KeyCount } from "@/app/lib/reference/keys";
import { PAGE_COLUMN, PAGE_TEXT, PAGE_TITLE } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { KeysHubClient } from "@/app/components/reference/keys-hub-client";
import { cn } from "@/lib/utils";

const TITLE = "Tarkov Keys by Map: Every Key, Price & Quest Use";
const DESCRIPTION =
  "Every Escape from Tarkov key and keycard by map: which locks it opens, what it costs on the flea market and from traders, what it sells for, and the tasks that need it.";

export const KEYS_HUB_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/keys" },
  openGraph: {
    title: `${TITLE} | EFT Toolset`,
    description: DESCRIPTION,
    url: "/keys",
    images: [{ url: "/home-og-image.png", width: 1200, height: 630 }],
  },
};

/**
 * Every map with keys; key counts per map change with patches, so PVP's are used.
 *
 * The header is PageHeader's, written out so a phone can reorder it with the search (the header and
 * KeysHubClient's root are `contents` there): title, search and its matches, intro, the two links in
 * one row, then the maps. That keeps the search and its results above the keyboard.
 */
export function KeysHub({ counts }: { counts: KeyCount[] }) {
  return (
    <div className={cn(PAGE_COLUMN, "max-sm:gap-4")}>
      <JsonLd data={breadcrumbList([{ name: "EFT Toolset", path: "/" }, { name: "Keys by map", path: "/keys" }])} />
      <header className="flex flex-col gap-3 max-sm:contents">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 max-sm:contents">
          <h1 className={cn(PAGE_TITLE, "max-sm:order-1")}>Tarkov keys by map</h1>
          <div className="flex flex-wrap gap-2 max-sm:order-4 max-sm:grid max-sm:grid-cols-2">
            <Button asChild variant="outline">
              <Link href="/maps">
                <MapIcon aria-hidden />
                Interactive maps
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/item">
                <Tag aria-hidden />
                Item prices
              </Link>
            </Button>
          </div>
        </div>
        <p className={cn(PAGE_TEXT, "max-sm:order-3")}>
          Every key and keycard that opens a lock on each map, with its flea market and trader price, what it sells for,
          and the tasks that need it. Search any key to see which map it belongs to, or pick a map to compare all of its keys.
        </p>
      </header>
      {counts.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted max-sm:order-2">
          Key data is temporarily unavailable. Try again in a moment.
        </p>
      ) : (
        <KeysHubClient counts={counts} />
      )}
    </div>
  );
}
