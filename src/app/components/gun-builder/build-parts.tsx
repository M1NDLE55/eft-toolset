import Link from "@/app/lib/navigation/link";
import { ExternalLink } from "lucide-react";
import type { DescribedBuild } from "@/app/lib/builds/best-builds";
import { Rubles } from "@/app/lib/currency";
import { SECTION_HEADING } from "@/app/components/global/page-header";

const heading = SECTION_HEADING;

function sourceLabel(part: DescribedBuild["parts"][number]) {
  if (part.withWeapon) return "With the preset";
  if (part.source === "flea") return "Flea";
  if (part.source === "trader") return part.traderName ?? "Trader";
  if (part.source === "barter") return "Barter";
  return "Not for sale";
}

/** A build's parts, each with its slot, price and where to buy it, and a link to open it. */
export function BuildPartsSection({
  id,
  title,
  build,
  linkLabel = "Open in gun builder",
}: {
  id: string;
  title: string;
  build: DescribedBuild;
  linkLabel?: string;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id={id} className={heading}>
          {title}
        </h2>
        <a
          href={build.shareHref}
          className="inline-flex items-center gap-1.5 text-2xs font-bold uppercase tracking-widest text-accent-hi underline-offset-2 hover:underline"
        >
          {linkLabel} <ExternalLink aria-hidden className="h-3 w-3" />
        </a>
      </div>
      <table className="w-full table-fixed border border-line bg-panel text-sm">
        <colgroup>
          <col />
          <col className="w-28 sm:w-36" />
        </colgroup>
        <thead className="text-left text-3xs uppercase tracking-widest text-ink-dim">
          <tr>
            <th scope="col" className="px-3 py-1.5 font-bold">Slot and part</th>
            <th scope="col" className="px-3 py-1.5 text-right font-bold">Price</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-raised-2">
          {build.parts.map((part, index) => (
            <tr key={`${part.slot}-${index}`}>
              <td className="break-words px-3 py-1.5">
                <span className="block text-3xs uppercase tracking-wider text-ink-low">{part.slot}</span>
                {part.slug ? (
                  <Link href={`/item/${part.slug}`} className="text-ink underline-offset-2 hover:text-ink-title hover:underline">
                    {part.name}
                  </Link>
                ) : (
                  <span className="text-ink">{part.name}</span>
                )}
              </td>
              <td className="px-3 py-1.5 text-right">
                <span className="block tabular-nums text-ink-strong">
                  {part.withWeapon || part.priceRUB === null ? "—" : Rubles.format(part.priceRUB)}
                </span>
                <span className="block truncate text-3xs text-ink-low">{sourceLabel(part)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
