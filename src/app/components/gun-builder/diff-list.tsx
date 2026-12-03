import Image from "@/app/lib/navigation/image";
import { ArrowRight, Equal, Minus, Plus, Repeat2 } from "lucide-react";
import type { DiffStatus, SlotDiffRow } from "@/app/lib/builds/compare";
import type { ItemLookup } from "@/app/lib/builds/stats";
import { cn } from "@/lib/utils";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";

const STATUS: Record<DiffStatus, { label: string; icon: typeof Plus; className: string }> = {
  added: { label: "Added", icon: Plus, className: "border-emerald-800/70 text-emerald-300" },
  removed: { label: "Removed", icon: Minus, className: "border-red-900/70 text-red-300" },
  changed: { label: "Changed", icon: Repeat2, className: "border-accent-dim text-ink-title" },
  same: { label: "Same", icon: Equal, className: "border-line-2 text-ink-dim" },
};

function ItemCell({
  itemId,
  lookup,
  link,
  muted,
  side,
}: {
  itemId: string | null;
  lookup: ItemLookup;
  link: boolean;
  muted: boolean;
  side: string;
}) {
  if (!itemId) {
    return <span className="text-xs uppercase tracking-widest text-ink-faint">Empty</span>;
  }
  const item = lookup.get(itemId);
  const label = item?.shortName ?? "Unknown item";
  const content = (
    <>
      <span className="flex h-7 w-9 shrink-0 items-center justify-center bg-well">
        {item?.gridImageLink && (
          <Image src={item.gridImageLink} alt="" width={36} height={28} className="h-full w-full object-contain p-0.5" />
        )}
      </span>
      <span className={cn("min-w-0 truncate text-sm", muted ? "text-ink-low" : "text-ink-strong")}>{label}</span>
    </>
  );
  if (link && item) {
    return (
      <ItemRundownLink
        item={item}
        prefetch={false}
        title={`${side}: ${item.name}. View item`}
        className="flex min-w-0 items-center gap-2 hover:[&>span:last-child]:text-ink-title hover:[&>span:last-child]:underline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {content}
      </ItemRundownLink>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2" title={item?.name}>
      {content}
    </span>
  );
}

export function DiffList({
  rows,
  lookup,
  leftLabel,
  rightLabel,
  links = false,
}: {
  rows: SlotDiffRow[];
  lookup: ItemLookup;
  leftLabel: string;
  rightLabel: string;
  links?: boolean;
}) {
  return (
    <ul className="border border-line bg-panel">
      <li
        aria-hidden
        className="hidden grid-cols-[minmax(0,--spacing(52))_minmax(0,1fr)_--spacing(6)_minmax(0,1fr)] gap-3 px-3 py-2 text-3xs font-bold uppercase tracking-widest text-ink-muted sm:grid"
      >
        <span>Slot</span>
        <span className="truncate">{leftLabel}</span>
        <span />
        <span className="truncate">{rightLabel}</span>
      </li>
      {rows.map((row) => {
        const status = STATUS[row.status];
        const Icon = status.icon;
        const same = row.status === "same";
        return (
          <li
            key={row.key}
            className="grid grid-cols-[minmax(0,1fr)_--spacing(5)_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 border-t border-raised-2 px-3 py-2 sm:grid-cols-[minmax(0,--spacing(52))_minmax(0,1fr)_--spacing(6)_minmax(0,1fr)] sm:gap-x-3"
          >
            <span className="col-span-3 flex min-w-0 items-center gap-2 sm:col-span-1">
              <span
                className={cn("flex h-5 w-5 shrink-0 items-center justify-center border", status.className)}
                title={status.label}
              >
                <Icon className="h-3 w-3" aria-hidden />
                <span className="sr-only">{status.label}</span>
              </span>
              <span className="min-w-0" style={{ paddingLeft: Math.min(row.depth, 5) * 8 }}>
                {row.context.length > 0 && (
                  <span className="block truncate text-4xs font-bold uppercase tracking-widest text-ink-faint">
                    {row.context.join(" / ")}
                  </span>
                )}
                <span className={cn("block truncate text-2xs font-bold uppercase tracking-widest", same ? "text-ink-dim" : "text-ink-soft")}>
                  {row.label}
                </span>
              </span>
            </span>
            <ItemCell itemId={row.left} lookup={lookup} link={links} muted={same || row.status === "changed"} side={leftLabel} />
            <ArrowRight className={cn("h-3.5 w-3.5 justify-self-center", same ? "text-line-3" : "text-accent")} aria-hidden />
            <ItemCell itemId={row.right} lookup={lookup} link={links} muted={same} side={rightLabel} />
          </li>
        );
      })}
    </ul>
  );
}
