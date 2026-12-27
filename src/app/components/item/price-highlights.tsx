"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { ArrowRight, KeyRound } from "lucide-react";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import type { PriceHighlight, PriceHighlights } from "@/app/lib/api/tarkov-server";
import type { GameMode } from "@/components/game-mode/mode";
import { MODE_LABEL, useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import { FilterSearchInput, liveModeNote } from "@/app/components/reference/guide-primitives";
import { Rubles } from "@/app/lib/currency";
import { cn } from "@/lib/utils";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { SEASON_FLEA_PENDING } from "@/app/lib/prices/seasonal-market";
import { CURRENCY_NAME } from "@/app/lib/item-price";

type TableTab = "all" | "perSlot" | "price" | "keys";

/** Rows each table shows on a phone until "Show all" is pressed; from sm every row shows. */
const PHONE_ROWS = 10;

function HighlightTable({
  id,
  title,
  description,
  rows,
  primary,
  aside,
  hidden = false,
  filtered,
  traderOnly,
}: {
  id: string;
  title: string;
  description: string;
  rows: PriceHighlight[];
  primary: "perSlot" | "price";
  aside?: React.ReactNode;
  hidden?: boolean;
  /** Whether the visitor's filter is narrowing the rows. */
  filtered: boolean;
  /** The mode's flea trades in another currency, so the rows are trader prices only. */
  traderOnly: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const clipped = !expanded && rows.length > PHONE_ROWS;
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-2.5", hidden && "hidden")}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={id} className={SECTION_HEADING}>
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">{description}</p>
        </div>
        {aside}
      </div>
      {rows.length === 0 ? (
        <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
          {filtered ? "No items in this table match your filter." : "No prices to show yet."}
        </p>
      ) : (
        <div className="overflow-x-auto border border-line bg-panel">
          <table className="w-full table-fixed text-sm">
            <colgroup>
              <col />
              <col className="w-28 sm:w-36" />
              <col className="w-0 sm:w-44" />
            </colgroup>
            <thead className="border-b border-line bg-raised text-3xs uppercase tracking-widest text-ink-muted">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-bold">
                  Item
                </th>
                <th scope="col" className="px-2 py-2 text-right font-bold">
                  {primary === "perSlot" ? "Per slot" : traderOnly ? "Trader sell" : "Best sell"}
                </th>
                <th scope="col" className="hidden px-3 py-2 text-right font-bold sm:table-cell">
                  {primary === "perSlot" ? "Total & size" : traderOnly ? "Trader" : "Where to sell"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-raised-2">
              {rows.map((row, index) => (
                // Past the first rows, hidden on phones only (CSS, so the server-rendered table is the same everywhere).
                <tr key={row.normalizedName} className={cn("hover:bg-accent-deep", clipped && index >= PHONE_ROWS && "max-sm:hidden")}>
                  <td className="py-2 pl-2.5 pr-1">
                    <ItemRundownLink item={row} className="group flex min-w-0 items-center gap-2.5 text-ink hover:text-ink-title">
                      <span
                        className={cn(
                          // The rank gives its width to the name on phones.
                          "hidden w-5 shrink-0 text-right text-3xs tabular-nums sm:block",
                          index < 3 ? "font-bold text-accent-hi" : "text-ink-faint"
                        )}
                      >
                        {index + 1}
                      </span>
                      <span className="flex size-8 shrink-0 items-center justify-center border border-line bg-well">
                        {row.gridImageLink && (
                          <Image src={row.gridImageLink} alt="" width={32} height={32} className="max-h-7.5 w-auto object-contain" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-medium leading-snug text-ink-strong group-hover:text-ink-title sm:truncate">{row.name}</span>
                        <span className="block truncate text-3xs text-ink-muted sm:hidden">
                          {primary === "perSlot"
                            ? `${Rubles.format(row.price)} · ${row.slots} slot${row.slots === 1 ? "" : "s"}`
                            : row.flea
                              ? "Flea, after fee"
                              : row.vendor}
                        </span>
                      </span>
                    </ItemRundownLink>
                  </td>
                  <td className="px-2 py-2 text-right font-semibold tabular-nums text-ink-title">
                    {Rubles.format(primary === "perSlot" ? row.perSlot : row.price)}
                  </td>
                  <td className="hidden px-3 py-2 text-right text-xs text-ink-muted sm:table-cell">
                    {primary === "perSlot" ? (
                      <span className="tabular-nums">
                        {Rubles.format(row.price)} · {row.slots} slot{row.slots === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          "inline-block border px-1.5 py-0.5 text-4xs font-bold uppercase tracking-wider",
                          row.flea
                            ? "border-accent-line bg-accent-wash text-accent-hi"
                            : "border-line-2 bg-base text-ink-soft"
                        )}
                      >
                        {row.flea ? "Flea (net)" : row.vendor}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {clipped && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="flex min-h-11 w-full items-center justify-center border-t border-line text-3xs font-bold uppercase tracking-widest text-accent-hi hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:hidden"
            >
              Show all {rows.length}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Seasonal PVP's flea market starts empty each season: until tarkov.dev scans it, the tables hold
 * trader prices only and say so, rather than claim live flea prices (seasonal-market.ts).
 */
function fleaPending(gameMode: GameMode, highlights: PriceHighlights) {
  return gameMode === "pvp-season" && highlights.fleaPriced === false;
}

/** What the tables say when they hold trader prices only: before the season's first scan, or with a flea in another currency. */
function tableNotice(gameMode: GameMode, highlights: PriceHighlights) {
  if (fleaPending(gameMode, highlights)) return `${SEASON_FLEA_PENDING} Until then, these tables show trader prices.`;
  const currency = highlights.fleaCurrency;
  if (currency && currency !== "RUB") {
    return `${MODE_LABEL[gameMode]} flea prices are in ${CURRENCY_NAME[currency]}, which aren't compared with trader prices in roubles, so these tables rank what traders pay. Each item's page has its flea price.`;
  }
  return undefined;
}

/** Server-rendered price tables for the cookie's game mode, refreshed when the visitor switches mode. */
export function PriceHighlightTables({ gameMode, highlights }: { gameMode: GameMode; highlights: PriceHighlights }) {
  const { switching, current } = useServerModeSync(gameMode);
  const pending = fleaPending(gameMode, highlights);
  const notice = tableNotice(gameMode, highlights);
  return (
    <Tables
      highlights={highlights}
      busy={switching}
      note={liveModeNote(switching, current, gameMode, pending ? { noun: "trader prices", live: false } : notice ? { noun: "trader prices" } : {})}
      notice={notice}
    />
  );
}

/** Price tables for one game mode, whatever mode the visitor has selected. */
export function FixedModePriceTables({ gameMode, highlights }: { gameMode: GameMode; highlights: PriceHighlights }) {
  const pending = fleaPending(gameMode, highlights);
  const notice = tableNotice(gameMode, highlights);
  return (
    <Tables
      highlights={highlights}
      busy={false}
      note={pending ? `${MODE_LABEL[gameMode]} trader prices` : `Live ${MODE_LABEL[gameMode]} ${notice ? "trader prices" : "prices"}`}
      notice={notice}
    />
  );
}

const TABS: { id: TableTab; label: string }[] = [
  { id: "all", label: "All tables" },
  { id: "perSlot", label: "Best per slot" },
  { id: "price", label: "Most expensive" },
  { id: "keys", label: "Valuable keys" },
];

function Tables({ highlights, busy, note, notice }: { highlights: PriceHighlights; busy: boolean; note: string; notice?: string }) {
  const [tab, setTab] = useState<TableTab>("all");
  const traderOnly = highlights.fleaCurrency !== undefined && highlights.fleaCurrency !== "RUB";
  const [filter, setFilter] = useState("");
  const deferredFilter = useDeferredValue(filter);
  const phrase = deferredFilter.trim().toLowerCase();

  const matches = useMemo(() => {
    const pick = (rows: PriceHighlight[]) =>
      phrase ? rows.filter((row) => row.name.toLowerCase().includes(phrase) || row.vendor.toLowerCase().includes(phrase)) : rows;
    return {
      byPerSlot: pick(highlights.byPerSlot),
      byPrice: pick(highlights.byPrice),
      keys: pick(highlights.keys),
    };
  }, [highlights, phrase]);

  return (
    <div className={cn("flex flex-col gap-6 transition-opacity", busy && "opacity-50")} aria-busy={busy}>
      <div className="flex flex-col gap-2.5 border border-line bg-panel p-3">
        <div role="tablist" aria-label="Price highlight tables" className="grid grid-cols-2 border border-line-2 sm:grid-cols-4">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              onClick={() => setTab(entry.id)}
              className={cn(
                "h-10 whitespace-nowrap px-2.5 text-3xs sm:h-8 font-bold uppercase tracking-widest transition-colors",
                tab === entry.id ? "bg-accent-hi text-on-accent" : "text-ink-muted hover:bg-raised hover:text-ink"
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FilterSearchInput
            value={filter}
            onChange={setFilter}
            label="Filter highlighted items"
            placeholder="Filter tables…"
            clearLabel="Clear filter"
            size="sm"
            className="block min-w-44 flex-1 sm:max-w-xs"
            // 16px on phones so iOS doesn't zoom into it.
            inputClassName="h-10 text-md sm:h-8 sm:text-xs"
          />
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">{note}</span>
        </div>
        {notice && <p className="text-xs text-ink-muted">{notice}</p>}
      </div>

      <HighlightTable
        id="best-per-slot"
        title="Most valuable loot per slot"
        description={`What to fill your backpack with: the best ${traderOnly ? "trader " : ""}sell price divided by the inventory slots the item takes.`}
        rows={matches.byPerSlot}
        primary="perSlot"
        filtered={phrase !== ""}
        traderOnly={traderOnly}
        hidden={tab !== "all" && tab !== "perSlot"}
      />
      <HighlightTable
        id="most-expensive"
        title="Most expensive items"
        description={traderOnly ? "The items traders pay most for right now." : "The highest-priced items on the flea market and at traders right now."}
        rows={matches.byPrice}
        primary="price"
        filtered={phrase !== ""}
        traderOnly={traderOnly}
        hidden={tab !== "all" && tab !== "price"}
      />
      <HighlightTable
        id="most-valuable-keys"
        title="Most valuable keys and keycards"
        description="Keys ranked by what they sell for. Open any key to see its price and what quests need it."
        rows={matches.keys}
        primary="price"
        filtered={phrase !== ""}
        traderOnly={traderOnly}
        hidden={tab !== "all" && tab !== "keys"}
        aside={
          <Link
            href="/keys"
            className="inline-flex shrink-0 items-center gap-1.5 text-3xs font-bold uppercase tracking-widest text-accent-hi hover:underline underline-offset-2 max-sm:min-h-10"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden />
            Browse keys by map
            <ArrowRight className="h-3 w-3" aria-hidden />
          </Link>
        }
      />
    </div>
  );
}
