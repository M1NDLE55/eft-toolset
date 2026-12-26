"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { useMemo, useState } from "react";
import { useParams } from "@/app/lib/navigation/hooks";
import { AlertTriangle, ArrowLeft, Check, ClipboardCopy, Lock, Printer } from "lucide-react";
import type { GunBuild } from "@/app/lib/types/gunBuilder";
import { useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { findBuild, setPriceSources, useBuilds, usePriceSources } from "@/app/lib/builds/store";
import { collectItemIds } from "@/app/lib/builds/tree";
import { buildShoppingList, formatShoppingList } from "@/app/lib/builds/shopping";
import { useAmmoItems, useGunItems, useGunList, usePurchaseContext } from "@/app/lib/cache/gunBuilderHooks";
import { isDetailed } from "@/app/lib/builds/stats";
import { traderLabel } from "@/app/lib/builds/price";
import { copyText } from "@/app/lib/browser/clipboard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MovedOrMissing } from "@/app/components/account/moved-or-missing";
import { PriceSourcesControl } from "@/app/components/gun-builder/stats-panel";
import { formatFlea, formatRub, modeLabel, shownPrice, taskHint } from "@/app/components/gun-builder/format";
import { Rubles } from "@/app/lib/currency";
import { PriceSource } from "@/app/components/gun-builder/price-source";
import { useDocumentTitle } from "@/app/components/gun-builder/use-document-title";
import { cn } from "@/lib/utils";
import { ItemRundownLink } from "@/app/components/item/rundown/rundown-link";

const PRINT_CSS = `
@media print {
  @page { margin: 14mm; }
  html, body { background: #fff !important; color: #000 !important; }
  body > a, body > header, header, footer, [data-print-hide] { display: none !important; }
  [data-print-root], [data-print-root] * {
    color: #000 !important;
    background: transparent !important;
    border-color: #bbb !important;
    box-shadow: none !important;
  }
  [data-print-root] img { filter: grayscale(1); }
}
`;

export function BuildListPage() {
  const params = useParams<{ build: string }>();
  const hydrated = useHydrated();
  const build = findBuild(useBuilds(), params.build);

  if (!hydrated) {
    return (
      <div className="flex w-full max-w-[min(56rem,var(--page-width))] flex-col gap-4" aria-busy="true">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-105 w-full" />
      </div>
    );
  }
  if (!build) {
    return <MovedOrMissing kind="build" id={params.build} suffix="/list" />;
  }
  return <ShoppingList key={build.id} build={build} />;
}

function ShoppingList({ build }: { build: GunBuild }) {
  const ids = useMemo(() => collectItemIds(build.root), [build.root]);
  const { items, loading, error, retry, gameMode } = useGunItems(ids, "full");
  const priceSources = usePriceSources();
  const { byId } = useGunList();
  const [includeWeapon, setIncludeWeapon] = useState(true);
  const ammoIds = useMemo(() => (build.ammoId ? [build.ammoId] : []), [build.ammoId]);
  const { items: ammoItems } = useAmmoItems(ammoIds);
  const ammo = build.ammoId ? ammoItems.get(build.ammoId) : undefined;
  const ammoPrice = ammo ? shownPrice(ammo, priceSources) : null;
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useDocumentTitle(`Shopping list · ${build.name || "Untitled build"}`);

  const weapon = items.get(build.weaponId);
  const pricing = usePurchaseContext(
    build.weaponId,
    (isDetailed(weapon) ? weapon.defaultPresetId : null) ?? byId.get(build.weaponId)?.defaultPresetId,
    items
  );
  const list = buildShoppingList(build.root, items, priceSources, includeWeapon, pricing);
  const weaponName = items.get(build.weaponId)?.name ?? byId.get(build.weaponId)?.name ?? null;
  const noSources = !priceSources.traders && !priceSources.flea;
  const foreignFlea = list.rows.find((row) => row.fleaForeign)?.fleaForeign;

  async function copy() {
    try {
      await copyText(
        formatShoppingList(list, { buildName: build.name, weaponName, modeLabel: modeLabel(gameMode) })
      );
      setNotice({ ok: true, text: "Copied. Paste it into Discord or any chat." });
    } catch (reason) {
      setNotice({ ok: false, text: reason instanceof Error ? reason.message : "Could not copy the list." });
    }
  }

  return (
    <div data-print-root className="flex w-full max-w-[min(56rem,var(--page-width))] flex-col gap-4">
      <style>{PRINT_CSS}</style>
      <Link
        data-print-hide
        href={`/gun-builder/${build.id}`}
        className="inline-flex h-6 w-fit items-center gap-1 text-2xs font-bold uppercase tracking-widest text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to build
      </Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-2xs font-bold uppercase tracking-widest text-accent">Shopping list</p>
          <h1 className="truncate text-xl font-black uppercase tracking-widest text-ink-title sm:text-2xl">
            {build.name || "Untitled build"}
          </h1>
          <p className="truncate text-xs text-ink-muted">
            {weaponName ?? "Loading weapon…"} · {modeLabel(gameMode)} prices
          </p>
        </div>
        <div data-print-hide className="flex gap-2 max-sm:[&>*]:flex-1">
          <Button onClick={() => void copy()} disabled={loading}>
            {notice?.ok ? <Check /> : <ClipboardCopy />} Copy for Discord
          </Button>
          <Button variant="outline" onClick={() => window.print()} disabled={loading}>
            <Printer /> Print
          </Button>
        </div>
      </div>

      <div data-print-hide className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border border-line bg-panel px-3 py-2">
        <PriceSourcesControl priceSources={priceSources} onChange={setPriceSources} />
        <button
          type="button"
          aria-pressed={includeWeapon}
          onClick={() => setIncludeWeapon(!includeWeapon)}
          className="flex h-9 items-center gap-2 px-1 text-2xs font-bold uppercase tracking-widest text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span
            aria-hidden
            className={cn(
              "flex h-4 w-7 items-center border p-0.5 transition-colors",
              includeWeapon ? "justify-end border-accent bg-accent/20" : "justify-start border-line-3"
            )}
          >
            <span className={cn("h-2.5 w-2.5", includeWeapon ? "bg-ink-title" : "bg-ink-faint")} />
          </span>
          Include weapon
        </button>
      </div>

      {notice && (
        <p
          role={notice.ok ? "status" : "alert"}
          data-print-hide
          className={cn(
            "border px-3 py-2 text-sm",
            notice.ok ? "border-accent-line bg-accent-deep text-ink-title" : "border-red-900/60 bg-red-950/30 text-red-200"
          )}
        >
          {notice.text}
        </p>
      )}
      {error && (
        <div role="alert" data-print-hide className="flex items-center justify-between gap-2 border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" /> Some part prices could not be loaded.
          </span>
          <Button size="sm" variant="outline" onClick={retry}>
            Retry
          </Button>
        </div>
      )}

      <div className="border border-line bg-panel">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-3xs font-bold uppercase tracking-widest text-ink-muted">
              <th scope="col" className="px-3 py-2 text-left font-bold">Part</th>
              <th scope="col" className="hidden w-12 px-2 py-2 text-right font-bold sm:table-cell">Qty</th>
              <th scope="col" className="hidden w-32 px-2 py-2 text-right font-bold sm:table-cell">Trader</th>
              <th scope="col" className="hidden w-28 px-2 py-2 text-right font-bold sm:table-cell">Flea</th>
              <th scope="col" className="w-28 px-3 py-2 text-right font-bold">Best</th>
            </tr>
          </thead>
          <tbody>
            {loading && list.rows.every((row) => !row.unitPriceRUB)
              ? Array.from({ length: 6 }, (_, index) => (
                  <tr key={index} className="border-t border-raised-2">
                    <td colSpan={5} className="px-3 py-2.5">
                      <span className="block h-8 w-full animate-shimmer" />
                    </td>
                  </tr>
                ))
              : list.rows.map((row) => {
                  const item = items.get(row.itemId);
                  return (
                    <tr key={row.itemId} className="border-t border-raised-2 align-middle">
                      <td className="px-3 py-2">
                        <span className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-12 shrink-0 items-center justify-center bg-well">
                            {item?.gridImageLink && (
                              <Image src={item.gridImageLink} alt="" width={48} height={36} className="h-full w-full object-contain p-0.5" />
                            )}
                          </span>
                          <span className="min-w-0">
                            {item ? (
                              <ItemRundownLink
                                item={{ name: row.name, normalizedName: row.normalizedName }}
                                prefetch={false}
                                className="line-clamp-2 text-sm font-semibold text-ink-strong hover:text-ink-title hover:underline"
                              >
                                {row.name}
                              </ItemRundownLink>
                            ) : (
                              <span className="text-sm text-ink-muted">{row.name}</span>
                            )}
                            <span className="flex flex-wrap gap-x-3 text-2xs tabular-nums text-ink-low sm:hidden">
                              {row.count > 1 && <span>×{row.count}</span>}
                              {row.withWeapon > 0 && <span>+{row.withWeapon} with weapon</span>}
                              <span className={cn(row.source === "trader" && "text-accent-hi")}>
                                Trader {formatRub(row.traderPriceRUB)}
                                {row.traderName ? ` · ${traderLabel(row.traderName, row.traderLevel)}` : ""}
                              </span>
                              <span className={cn(row.source === "flea" && "text-accent-hi")}>Flea {formatFlea(row)}</span>
                            </span>
                            {row.isWeapon && (
                              <span className="hidden text-3xs font-bold uppercase tracking-widest text-accent sm:block">
                                {row.offer?.preset || (row.source === "flea" && pricing.preset) ? "Weapon · default preset" : "Weapon"}
                              </span>
                            )}
                            {row.withWeapon > 0 && (
                              <span className="hidden text-3xs font-bold uppercase tracking-widest text-accent sm:block">
                                {row.count > 0 ? `${row.withWeapon} comes with the weapon` : "Comes with the weapon"}
                              </span>
                            )}
                          </span>
                        </span>
                      </td>
                      <td className="hidden px-2 py-2 text-right tabular-nums text-ink sm:table-cell">{row.count}</td>
                      <td
                        className={cn(
                          "hidden px-2 py-2 text-right tabular-nums sm:table-cell",
                          row.source === "trader" ? "font-bold text-ink-title" : "text-ink-muted"
                        )}
                      >
                        {formatRub(row.traderPriceRUB)}
                        {row.traderName && (
                          <span className="flex items-center justify-end gap-1 text-3xs font-normal text-accent" title={taskHint(row.traderTask)}>
                            {traderLabel(row.traderName, row.traderLevel)}
                            {row.traderTask && <Lock aria-label={taskHint(row.traderTask)} className="h-2.5 w-2.5 shrink-0" />}
                          </span>
                        )}
                      </td>
                      <td
                        className={cn(
                          "hidden px-2 py-2 text-right tabular-nums sm:table-cell",
                          row.source === "flea" ? "font-bold text-ink-title" : "text-ink-muted"
                        )}
                      >
                        {formatFlea(row)}
                        {row.fleaForeign && row.fleaPriceRUB !== null && (
                          <span className="block text-3xs font-normal text-ink-dim">≈ {formatRub(row.fleaPriceRUB)}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        <span className="block font-black text-ink-title">{formatRub(row.subtotalRUB)}</span>
                        <span className="block text-3xs uppercase tracking-widest text-ink-dim">
                          {row.source ?? (row.count === 0 ? "with weapon" : noSources ? "no source" : "no price")}
                        </span>
                      </td>
                    </tr>
                  );
                })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-2 bg-accent-deep">
              <th scope="row" colSpan={1} className="px-3 py-3 text-left text-2xs font-bold uppercase tracking-widest text-ink-soft">
                Total · {list.itemCount} item{list.itemCount === 1 ? "" : "s"}
                {list.unpricedCount > 0 && (
                  <span className="block text-3xs font-normal normal-case tracking-normal text-accent-hi">
                    {list.unpricedCount} without a price from the selected sources
                  </span>
                )}
              </th>
              <td colSpan={3} className="hidden sm:table-cell" />
              <td className="px-3 py-3 text-right text-base font-black tabular-nums text-ink-title">
                {noSources ? "-" : formatRub(list.totalRUB)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {ammo && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-line bg-panel px-3 py-2 text-sm">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">Ammo</span>
          <ItemRundownLink item={ammo} prefetch={false} className="min-w-0 truncate font-semibold text-ink-strong hover:text-ink-title hover:underline">
            {ammo.name}
          </ItemRundownLink>
          <span className="tabular-nums text-ink">{ammoPrice ? ammoPrice.text : formatRub(null)} per round</span>
          {ammoPrice && <PriceSource shown={ammoPrice} className="text-xs" />}
          <span className="text-xs text-ink-dim">Not included in the total</span>
        </p>
      )}
      <p className="text-xs text-ink-dim">
        Best uses the cheaper of your selected sources. Prices refresh every 15 minutes.
        {foreignFlea &&
          ` Flea prices are in ${foreignFlea.currency === "EUR" ? "euros" : "dollars"}, counted at ${Rubles.format(foreignFlea.rubPerUnit)} each, what this mode's traders sell them for.`}
      </p>
    </div>
  );
}
