"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { AmmoRound, Caliber } from "@/app/lib/seo/ammo";
import { Rubles } from "@/app/lib/currency";
import { cn } from "@/lib/utils";
import { ItemIconTile, ItemNameLink, MobileSortBar, SortHeader, nextSort, type SortState } from "./guide-primitives";

export type AmmoSortKey = "penetration" | "damage" | "armorDamage" | "fragmentation" | "speed" | "recoil" | "price" | "name";

export interface AmmoRowItem {
  round: AmmoRound;
  caliberName?: string;
  caliberSlug?: string;
}

export function totalDamage(round: Pick<AmmoRound, "damage" | "projectiles">) {
  return round.damage * round.projectiles;
}

export function formatAmmoDamage(round: Pick<AmmoRound, "damage" | "projectiles">) {
  return round.projectiles > 1 ? `${round.projectiles}×${round.damage}` : String(round.damage);
}

export function penetrationTone(pen: number) {
  if (pen >= 50) return "text-emerald-300";
  if (pen >= 40) return "text-lime-300";
  if (pen >= 30) return "text-ink-title";
  if (pen >= 20) return "text-amber-300";
  return "text-red-300";
}

export function penetrationBarTone(pen: number) {
  if (pen >= 50) return "bg-emerald-400";
  if (pen >= 40) return "bg-lime-400";
  if (pen >= 30) return "bg-accent-hi";
  if (pen >= 20) return "bg-amber-400";
  return "bg-red-400/80";
}

export function ammoSourceText(round: Pick<AmmoRound, "source" | "traderLevel">) {
  if (!round.source) return "Loot only";
  if (round.source === "Flea") return "Flea";
  return round.traderLevel ? `${round.source} LL${round.traderLevel}` : round.source;
}

const ARMOR_CLASSES = [1, 2, 3, 4, 5, 6] as const;

/**
 * 6-class Tarkov armor effectiveness indicator (Classes 1–6).
 * Threshold rule of thumb: pen >= class * 10 penetrates reliably; within 5 points penetrates in a few hits.
 */
export function ArmorEffectiveness({ penetration }: { penetration: number }) {
  const effectiveClass = Math.min(6, Math.floor(penetration / 10));
  return (
    <span
      className="inline-flex items-center gap-0.5"
      title={`Penetration ${penetration}: reliable up to Class ${effectiveClass}`}
      aria-label={`Effective through armor class ${effectiveClass}`}
    >
      {ARMOR_CLASSES.map((tier) => {
        const strong = penetration >= tier * 10;
        const partial = !strong && penetration >= tier * 10 - 5;
        return (
          <span
            key={tier}
            className={cn(
              // Phones get readable 11px digits; the dense desktop table keeps the slim strip.
              "flex h-5 w-4 items-center justify-center border text-2xs font-bold tabular-nums leading-none sm:h-4.5 sm:w-3.5 sm:text-4xs",
              strong
                ? "border-emerald-500/50 bg-emerald-950/70 text-emerald-300"
                : partial
                  ? "border-amber-500/45 bg-amber-950/60 text-amber-300"
                  : "border-line bg-well text-ink-faint"
            )}
          >
            {tier}
          </span>
        );
      })}
    </span>
  );
}

function compareRows(a: AmmoRowItem, b: AmmoRowItem, key: AmmoSortKey, descending: boolean) {
  const dir = descending ? -1 : 1;
  if (key === "name") return a.round.name.localeCompare(b.round.name) * dir;
  const read = (round: AmmoRound): number | null => {
    switch (key) {
      case "penetration":
        return round.penetration;
      case "damage":
        return totalDamage(round);
      case "armorDamage":
        return round.armorDamage;
      case "fragmentation":
        return round.fragmentation;
      case "speed":
        return round.speed;
      case "recoil":
        return round.recoil;
      case "price":
        return round.price;
    }
  };
  const left = read(a.round);
  const right = read(b.round);
  if (left === null) return right === null ? a.round.name.localeCompare(b.round.name) : 1;
  if (right === null) return -1;
  return (left - right) * dir || b.round.penetration - a.round.penetration || a.round.name.localeCompare(b.round.name);
}

const DEFAULT_DESC: Record<AmmoSortKey, boolean> = {
  penetration: true,
  damage: true,
  armorDamage: true,
  fragmentation: true,
  speed: true,
  recoil: false,
  price: false,
  name: false,
};

export const AMMO_MOBILE_SORTS: { key: AmmoSortKey; label: string }[] = [
  { key: "penetration", label: "Pen" },
  { key: "damage", label: "Dmg" },
  { key: "price", label: "Price" },
  { key: "recoil", label: "Recoil" },
];

/** Sortable ammo list: stacked zero-scroll cards on mobile, compact full-fit table from sm upward. */
export function AmmoRowsTable({
  rows,
  showCaliber = false,
  highlightedName,
  onHoverRow,
  sort: controlledSort,
  onSortChange,
  mobileSort,
  mobileLimit,
  onShowAll,
}: {
  rows: AmmoRowItem[];
  showCaliber?: boolean;
  highlightedName?: string | null;
  onHoverRow?: (name: string | null) => void;
  sort?: SortState<AmmoSortKey>;
  onSortChange?: (next: SortState<AmmoSortKey>) => void;
  /** A page-level sort for the phone cards: the card list's own sort strip is then left out. */
  mobileSort?: SortState<AmmoSortKey>;
  /** Show only this many phone cards, with a "Show all" button calling `onShowAll`. */
  mobileLimit?: number;
  onShowAll?: () => void;
}) {
  const [localSort, setLocalSort] = useState<SortState<AmmoSortKey>>({ key: "penetration", descending: true });
  const sort = controlledSort ?? localSort;
  const setSort = onSortChange ?? setLocalSort;
  const phoneSort = mobileSort ?? sort;

  const sorted = useMemo(
    () => [...rows].sort((a, b) => compareRows(a, b, sort.key, sort.descending)),
    [rows, sort.key, sort.descending]
  );
  const phoneSorted = useMemo(
    () =>
      phoneSort.key === sort.key && phoneSort.descending === sort.descending
        ? sorted
        : [...rows].sort((a, b) => compareRows(a, b, phoneSort.key, phoneSort.descending)),
    [rows, sorted, sort.key, sort.descending, phoneSort.key, phoneSort.descending]
  );
  const phoneRows = mobileLimit !== undefined ? phoneSorted.slice(0, mobileLimit) : phoneSorted;
  const hiddenOnPhone = phoneSorted.length - phoneRows.length;

  const toggleSort = (key: AmmoSortKey) => setSort(nextSort(sort, key, DEFAULT_DESC));

  return (
    <div className="border border-line bg-panel">
      {/* Mobile sort bar + stacked zero-overflow cards */}
      <div className="sm:hidden">
        {!mobileSort && <MobileSortBar label="Sort ammo" options={AMMO_MOBILE_SORTS} sort={sort} onSort={toggleSort} />}
        <ul className="divide-y divide-raised-2">
          {phoneRows.map(({ round, caliberName, caliberSlug }) => {
            const total = totalDamage(round);
            const recoilPct = Math.round(round.recoil * 100);
            const highlighted = highlightedName === round.name;
            return (
              <li
                key={`${caliberSlug ?? ""}:${round.name}`}
                className={cn("flex flex-col gap-2 px-3 py-2.5", highlighted && "bg-accent-wash")}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <ItemIconTile src={round.gridImageLink} />
                    <div className="min-w-0 flex-1">
                      <ItemNameLink
                        name={round.name}
                        slug={round.slug}
                        className="line-clamp-2 text-sm font-medium leading-snug text-ink-strong"
                        linkClassName="hover:text-ink-title hover:underline"
                      />
                      {showCaliber && caliberName && (
                        <span className="block text-3xs text-ink-muted">
                          {caliberSlug ? (
                            <Link href={`/ammo/${caliberSlug}`} className="hover:text-accent-hi hover:underline">
                              {caliberName}
                            </Link>
                          ) : (
                            caliberName
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <span className="block text-sm font-semibold text-ink-strong">
                      {round.price === null ? "-" : Rubles.format(round.price)}
                    </span>
                    <span className="block text-3xs text-ink-muted">{ammoSourceText(round)}</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    <span>
                      <span className="text-ink-muted">Pen </span>
                      <strong className={cn("font-bold", penetrationTone(round.penetration))}>{round.penetration}</strong>
                    </span>
                    <span>
                      <span className="text-ink-muted">Dmg </span>
                      <strong className="font-semibold text-ink-strong">
                        {formatAmmoDamage(round)}
                        {round.projectiles > 1 ? ` (${total})` : ""}
                      </strong>
                    </span>
                    <span className="text-ink-muted">Arm {round.armorDamage}%</span>
                    {recoilPct !== 0 && (
                      <span className={recoilPct < 0 ? "text-emerald-300" : "text-red-300"}>
                        {recoilPct > 0 ? `+${recoilPct}%` : `${recoilPct}%`}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0">
                    <ArmorEffectiveness penetration={round.penetration} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        {hiddenOnPhone > 0 && onShowAll && (
          <button
            type="button"
            onClick={onShowAll}
            className="flex h-11 w-full items-center justify-center gap-1.5 border-t border-line bg-raised text-xs font-bold uppercase tracking-widest text-accent-hi active:bg-accent-deep"
          >
            Show all {phoneSorted.length} rounds
          </button>
        )}
      </div>

      {/* Tablet & desktop compact table: fits cleanly inside 768px PAGE_COLUMN without horizontal scroll */}
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-raised text-3xs uppercase tracking-widest text-ink-muted">
            <tr>
              <SortHeader label="Round" column="name" align="left" sort={sort} className="pl-3" onSort={toggleSort} />
              {showCaliber && (
                <th scope="col" className="px-2 py-2 text-left font-bold whitespace-nowrap">
                  Calibre
                </th>
              )}
              <SortHeader label="Pen" title="Penetration power" column="penetration" sort={sort} onSort={toggleSort} />
              <th scope="col" className="px-2 py-2 text-center font-bold whitespace-nowrap" title="Estimated penetration vs Armor Classes 1 to 6">
                vs Armor
              </th>
              <SortHeader label="Damage" column="damage" sort={sort} onSort={toggleSort} />
              {!showCaliber && (
                <SortHeader
                  label="Recoil"
                  title="Recoil modifier"
                  column="recoil"
                  sort={sort}
                  className="hidden md:table-cell"
                  onSort={toggleSort}
                />
              )}
              <SortHeader
                label="Price"
                title="Cheapest trader or flea market price per round"
                column="price"
                sort={sort}
                className="pr-3"
                onSort={toggleSort}
              />
            </tr>
          </thead>
          <tbody className="divide-y divide-raised-2">
            {sorted.map(({ round, caliberName, caliberSlug }) => {
              const total = totalDamage(round);
              const highlighted = highlightedName === round.name;
              const recoilPct = Math.round(round.recoil * 100);
              const metaBits = [
                `Armor ${round.armorDamage}%`,
                round.speed !== null ? `${Math.round(round.speed)} m/s` : null,
                round.fragmentation > 0 ? `${round.fragmentation}% frag` : null,
              ].filter(Boolean);
              return (
                <tr
                  key={`${caliberSlug ?? ""}:${round.name}`}
                  onPointerEnter={onHoverRow ? () => onHoverRow(round.name) : undefined}
                  onPointerLeave={onHoverRow ? () => onHoverRow(null) : undefined}
                  className={cn("transition-colors", highlighted ? "bg-accent-wash" : "hover:bg-accent-deep")}
                >
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <span className="flex items-center gap-2.5">
                      <ItemIconTile src={round.gridImageLink} />
                      <span className="min-w-0">
                        <ItemNameLink name={round.name} slug={round.slug} className="block font-medium leading-snug text-ink-strong" />
                        <span className="block text-3xs tabular-nums text-ink-muted">
                          {metaBits.join(" · ")}
                        </span>
                      </span>
                    </span>
                  </th>
                  {showCaliber && (
                    <td className="px-2 py-2 text-left text-xs whitespace-nowrap">
                      {caliberSlug ? (
                        <Link href={`/ammo/${caliberSlug}`} className="text-ink-mid underline-offset-2 hover:text-accent-hi hover:underline">
                          {caliberName}
                        </Link>
                      ) : (
                        <span className="text-ink-mid">{caliberName}</span>
                      )}
                    </td>
                  )}
                  <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap">
                    <span className="inline-flex flex-col items-end gap-0.5">
                      <span className={cn("font-bold", penetrationTone(round.penetration))}>{round.penetration}</span>
                      <span className="h-[3px] w-10 overflow-hidden bg-line" aria-hidden>
                        <span
                          className={cn("block h-full", penetrationBarTone(round.penetration))}
                          style={{ width: `${Math.min(100, (round.penetration / 70) * 100)}%` }}
                        />
                      </span>
                    </span>
                  </td>
                  <td className="px-2 py-2 text-center whitespace-nowrap">
                    <ArmorEffectiveness penetration={round.penetration} />
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap">
                    <span className="block font-medium text-ink-strong">{formatAmmoDamage(round)}</span>
                    {round.projectiles > 1 && <span className="block text-3xs text-ink-muted">{total} total</span>}
                  </td>
                  {!showCaliber && (
                    <td
                      className={cn(
                        "hidden px-2 py-2 text-right tabular-nums whitespace-nowrap md:table-cell",
                        recoilPct < 0 ? "text-emerald-300" : recoilPct > 0 ? "text-red-300" : "text-ink-muted"
                      )}
                    >
                      {recoilPct === 0 ? "0%" : `${recoilPct > 0 ? "+" : ""}${recoilPct}%`}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <span className="block tabular-nums text-ink-strong">
                      {round.price === null ? "-" : Rubles.format(round.price)}
                    </span>
                    <span className={cn("block text-3xs", round.source ? "text-ink-muted" : "text-ink-low")}>
                      {ammoSourceText(round)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One calibre's rounds, with a tactical header bar and sortable table. */
export function AmmoTable({
  caliber,
  headingLevel = 2,
  highlightedName,
  onHoverRow,
  mobileSort,
  mobilePreview,
}: {
  caliber: Caliber;
  headingLevel?: 2 | 3;
  highlightedName?: string | null;
  onHoverRow?: (name: string | null) => void;
  /** The page's one sort for every calibre's phone cards (see AmmoRowsTable). */
  mobileSort?: SortState<AmmoSortKey>;
  /** On phones, show only this many rounds until "Show all" is pressed. */
  mobilePreview?: number;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const id = `caliber-${caliber.slug}`;
  const top = caliber.rounds[0];
  const rows = useMemo(() => caliber.rounds.map((round) => ({ round })), [caliber.rounds]);
  const [expanded, setExpanded] = useState(false);

  return (
    <section aria-labelledby={id} id={`ammo-${caliber.slug}`} className="flex scroll-mt-16 flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <Heading id={id} className="text-xs font-bold uppercase tracking-widest text-accent">
            {headingLevel === 3 ? (
              <Link href={`/ammo/${caliber.slug}`} className="hover:text-accent-hi hover:underline underline-offset-2">
                {caliber.name}
              </Link>
            ) : (
              `${caliber.name} ammo chart`
            )}
          </Heading>
          <span className="text-3xs uppercase tracking-widest text-ink-muted">
            {caliber.rounds.length} {caliber.rounds.length === 1 ? "round" : "rounds"}
            {top && (
              <>
                {" · "}top pen <span className={cn("font-semibold", penetrationTone(top.penetration))}>{top.shortName} ({top.penetration})</span>
              </>
            )}
          </span>
        </div>
        {headingLevel === 3 && (
          <Link
            href={`/ammo/${caliber.slug}`}
            className="inline-flex items-center gap-1 text-3xs font-bold uppercase tracking-widest text-ink-soft hover:text-accent-hi max-sm:hidden"
          >
            Calibre guide &amp; guns <ArrowRight className="h-3 w-3" aria-hidden />
          </Link>
        )}
      </div>
      <AmmoRowsTable
        rows={rows}
        highlightedName={highlightedName}
        onHoverRow={onHoverRow}
        mobileSort={mobileSort}
        mobileLimit={mobilePreview !== undefined && !expanded ? mobilePreview : undefined}
        onShowAll={() => setExpanded(true)}
      />
    </section>
  );
}
