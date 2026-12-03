import type { Metadata } from "@/app/lib/seo/metadata";
import Link from "@/app/lib/navigation/link";
import { KeyRound } from "lucide-react";
import { JsonLd, breadcrumbList } from "@/app/components/seo/json-ld";
import type { KeyCount } from "@/app/lib/reference/keys";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";

const TITLE = "Tarkov Keys by Map: Every Key, Price & Quest Use";
const DESCRIPTION =
  "Every Escape from Tarkov key and keycard by map: which locks it opens, what it costs on the flea market and from traders, what it sells for, and the tasks that need it.";

export const KEYS_HUB_METADATA: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/keys" },
  openGraph: { title: `${TITLE} | EFT Toolset`, description: DESCRIPTION, url: "/keys", images: [{ url: "/home-og-image.png", width: 1200, height: 630 }] },
};

/** Every map with keys; key counts per map change with patches, so PVP's are used. */
export function KeysHub({ counts }: { counts: KeyCount[] }) {
  return (
    <div className={PAGE_COLUMN}>
      <JsonLd data={breadcrumbList([{ name: "EFT Toolset", path: "/" }, { name: "Keys by map", path: "/keys" }])} />
      <PageHeader
        title="Tarkov keys by map"
        intro={
          <>
            Every key and keycard that opens a lock on each map, with its flea market and trader price, what it sells for,
            and the tasks that need it. Pick a map to see its keys, or open the{" "}
            <Link href="/item" className="text-accent-hi underline underline-offset-2">
              item prices
            </Link>{" "}
            page for the most valuable keys overall.
          </>
        }
      />
      {counts.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          Key data is temporarily unavailable. Try again in a moment.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {counts.map((map) => (
            <li key={map.key}>
              <Link
                href={`/keys/${map.key}`}
                className="group flex items-center gap-3 border border-line bg-panel p-3 transition-colors hover:border-accent"
              >
                <KeyRound aria-hidden className="h-4 w-4 shrink-0 text-accent" />
                <span className="flex flex-col">
                  <span className="text-sm font-semibold text-ink-strong group-hover:text-ink-title">{map.name} keys</span>
                  <span className="text-xs text-ink-low">{map.keys} keys</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
