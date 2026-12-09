import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { Map as MapIcon, Tag } from "lucide-react";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import type { KeyCount } from "@/app/lib/reference/keys";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { Button } from "@/components/ui/button";
import { KeysHubClient } from "@/app/components/reference/keys-hub-client";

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

/** Every map with keys; key counts per map change with patches, so PVP's are used. */
export function KeysHub({ counts }: { counts: KeyCount[] }) {
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd data={breadcrumbList([{ name: "EFT Toolset", path: "/" }, { name: "Keys by map", path: "/keys" }])} />
      <PageHeader
        title="Tarkov keys by map"
        actions={
          <>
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
          </>
        }
        intro={
          <>
            Every key and keycard that opens a lock on each map, with its flea market and trader price, what it sells for,
            and the tasks that need it. Search any key to see which map it belongs to, or pick a map to compare all of its keys.
          </>
        }
      />
      {counts.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          Key data is temporarily unavailable. Try again in a moment.
        </p>
      ) : (
        <KeysHubClient counts={counts} />
      )}
    </div>
  );
}
