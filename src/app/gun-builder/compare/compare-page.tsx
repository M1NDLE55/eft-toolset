"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "@/app/lib/navigation/hooks";
import { usePublicPathname } from "@/components/game-mode/use-public-pathname";
import { AlertTriangle, ArrowLeft, ArrowLeftRight, ExternalLink } from "lucide-react";
import type { GunBuild } from "@/app/lib/types/gunBuilder";
import { useHydrated } from "@/app/lib/storage/use-store";
import { findBuild, sortBuilds, useBuilds, usePriceSources, setPriceSources } from "@/app/lib/builds/store";
import { collectItemIds, countParts } from "@/app/lib/builds/tree";
import { computeStats, isDetailed } from "@/app/lib/builds/stats";
import { diffBuildTrees, statDeltas } from "@/app/lib/builds/compare";
import { useAmmoItems, useGunItems, useGunList, usePurchaseContext } from "@/app/lib/cache/gunBuilderHooks";
import { ammoFits, ammoOptions } from "@/app/lib/builds/ammo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatDeltaTable } from "@/app/components/gun-builder/stat-deltas";
import { DiffList } from "@/app/components/gun-builder/diff-list";
import { PriceSourcesControl } from "@/app/components/gun-builder/stats-panel";
import { formatDate, modeLabel } from "@/app/components/gun-builder/format";
import { useDocumentTitle } from "@/app/components/gun-builder/use-document-title";
import { cn } from "@/lib/utils";
import { PAGE_COLUMN, PageHeader, SECTION_HEADING } from "@/app/components/global/page-header";

function CompareSkeleton() {
  return (
    <div className="flex w-full max-w-(--page-width) flex-col gap-4" aria-busy="true">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function ComparePage() {
  return (
    <Suspense fallback={<CompareSkeleton />}>
      <CompareBuilds />
    </Suspense>
  );
}

function CompareBuilds() {
  const hydrated = useHydrated();
  const builds = sortBuilds(useBuilds());
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePublicPathname();
  useDocumentTitle("Compare builds");

  if (!hydrated) return <CompareSkeleton />;

  const requestedA = params.get("a");
  const requestedB = params.get("b");
  const left = (requestedA && findBuild(builds, requestedA)) || builds[0];
  const right =
    (requestedB && requestedB !== left?.id && findBuild(builds, requestedB)) ||
    builds.find((build) => build.id !== left?.id);

  function select(side: "a" | "b", id: string) {
    const next = new URLSearchParams();
    const a = side === "a" ? id : left?.id;
    const b = side === "b" ? id : right?.id;
    if (a) next.set("a", a);
    if (b) next.set("b", b);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  return (
    <div className={PAGE_COLUMN}>
      <PageHeader
        eyebrow={
          <Link href="/gun-builder" className="inline-flex w-fit items-center gap-1 hover:text-accent-hi">
            <ArrowLeft className="h-3.5 w-3.5" /> All builds
          </Link>
        }
        title="Compare builds"
      />

      {!left || !right ? (
        <div className="flex flex-col items-center gap-3 border border-dashed border-line-2 px-6 py-12 text-center">
          <p className="font-semibold text-ink">You need at least two saved builds</p>
          <p className="max-w-sm text-sm text-ink-muted">Duplicate a build and change some parts to see the difference side by side.</p>
          <Button asChild variant="outline" className="mt-1">
            <Link href={left ? `/gun-builder/${left.id}` : "/gun-builder"}>{left ? "Open your build" : "Go to builds"}</Link>
          </Button>
        </div>
      ) : (
        <Comparison
          key={`${left.id}:${right.id}`}
          builds={builds}
          left={left}
          right={right}
          onSelect={select}
          onSwap={() => {
            const next = new URLSearchParams({ a: right.id, b: left.id });
            router.replace(`${pathname}?${next.toString()}`, { scroll: false });
          }}
        />
      )}
    </div>
  );
}

function BuildSelect({
  label,
  value,
  exclude,
  builds,
  onChange,
}: {
  label: string;
  value: string;
  exclude: string;
  builds: GunBuild[];
  onChange: (id: string) => void;
}) {
  const { byId } = useGunList();
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-3xs font-bold uppercase tracking-widest text-ink-muted">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full min-w-0 border border-line-2 bg-panel px-2 text-sm text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      >
        {builds.map((build) => (
          <option key={build.id} value={build.id} disabled={build.id === exclude}>
            {(build.name || "Untitled build").slice(0, 60)} · {byId.get(build.weaponId)?.shortName ?? "Weapon"}
          </option>
        ))}
      </select>
    </label>
  );
}

function Comparison({
  builds,
  left,
  right,
  onSelect,
  onSwap,
}: {
  builds: GunBuild[];
  left: GunBuild;
  right: GunBuild;
  onSelect: (side: "a" | "b", id: string) => void;
  onSwap: () => void;
}) {
  const ids = useMemo(
    () => Array.from(new Set([...collectItemIds(left.root), ...collectItemIds(right.root)])),
    [left.root, right.root]
  );
  const { items, loading, error, retry, gameMode } = useGunItems(ids, "full");
  const priceSources = usePriceSources();
  const { byId } = useGunList();
  const [showSame, setShowSame] = useState(false);

  const ammoIds = useMemo(
    () => [left.ammoId, right.ammoId].filter((id): id is string => Boolean(id)),
    [left.ammoId, right.ammoId]
  );
  const { items: ammoItems } = useAmmoItems(ammoIds);
  const ammoFor = (build: GunBuild) => {
    const ammo = build.ammoId ? ammoItems.get(build.ammoId) : undefined;
    return ammo && ammoFits(ammo.id, ammoOptions(build.root, items)) ? ammo : null;
  };
  const presetOf = (weaponId: string) => {
    const weapon = items.get(weaponId);
    return (isDetailed(weapon) ? weapon.defaultPresetId : null) ?? byId.get(weaponId)?.defaultPresetId;
  };
  const leftPricing = usePurchaseContext(left.weaponId, presetOf(left.weaponId), items);
  const rightPricing = usePurchaseContext(right.weaponId, presetOf(right.weaponId), items);
  const leftStats = computeStats(left.root, items, priceSources, ammoFor(left), leftPricing);
  const rightStats = computeStats(right.root, items, priceSources, ammoFor(right), rightPricing);
  const deltas = statDeltas(leftStats, rightStats);
  const rows = diffBuildTrees(left.root, right.root, items);
  const changed = rows.filter((row) => row.status !== "same");
  const visible = showSame ? rows : changed;
  const statsLoading = loading && (leftStats.base === null || rightStats.base === null);
  const leftLabel = left.name || "Build A";
  const rightLabel = right.name || "Build B";

  return (
    <>
      <div className="flex items-end gap-2">
        <BuildSelect label="Build A" value={left.id} exclude={right.id} builds={builds} onChange={(id) => onSelect("a", id)} />
        <Button variant="outline" size="icon" className="shrink-0" onClick={onSwap} aria-label="Swap builds" title="Swap builds">
          <ArrowLeftRight />
        </Button>
        <BuildSelect label="Build B" value={right.id} exclude={left.id} builds={builds} onChange={(id) => onSelect("b", id)} />
      </div>

      {/* Phones: the selects above and the A/B key over the stats already name both builds. */}
      <div className="grid grid-cols-2 gap-2 max-sm:hidden sm:gap-3">
        {[left, right].map((build, index) => {
          const weapon = items.get(build.weaponId) ?? byId.get(build.weaponId);
          const parts = countParts(build.root);
          return (
            <Link
              key={build.id}
              href={`/gun-builder/${build.id}`}
              className="group flex min-w-0 flex-col gap-2 border border-line bg-panel p-2.5 transition-colors hover:border-accent sm:flex-row sm:items-center sm:gap-3 sm:p-3"
            >
              <span className="flex h-12 w-full shrink-0 items-center justify-center bg-base sm:h-14 sm:w-24">
                {weapon?.gridImageLink ? (
                  <Image src={weapon.gridImageLink} alt="" width={96} height={56} className="h-full w-full object-contain p-0.5" />
                ) : (
                  <span className="h-8 w-14 animate-shimmer" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-3xs font-bold uppercase tracking-widest text-accent">Build {index === 0 ? "A" : "B"}</span>
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-black uppercase tracking-widest text-ink-title group-hover:underline">
                    {build.name || "Untitled build"}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-ink-dim" aria-hidden />
                </span>
                <span className="block truncate text-xs text-ink-muted">
                  {weapon?.shortName ?? "Weapon"} · {parts} part{parts === 1 ? "" : "s"}
                  <span className="max-sm:hidden"> · {formatDate(build.updatedAt)}</span>
                </span>
                {build.ammoId && (
                  <span className="block truncate text-xs text-accent">
                    {ammoItems.get(build.ammoId)?.shortName ?? "Ammo"}
                  </span>
                )}
              </span>
            </Link>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" /> Some part data could not be loaded.
          </span>
          <Button size="sm" variant="outline" onClick={retry}>
            Retry
          </Button>
        </div>
      )}

      <section aria-labelledby="compare-stats" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="compare-stats" className={SECTION_HEADING}>
            Stats <span className="text-ink-faint">· Δ is B minus A · {modeLabel(gameMode)} prices</span>
          </h2>
          <PriceSourcesControl priceSources={priceSources} onChange={setPriceSources} />
        </div>
        {/* Phones: the columns are headed A and B, and this key gives each build's full name. */}
        <ul aria-label="Builds compared" className="flex flex-col border border-line bg-panel sm:hidden">
          {[left, right].map((build, index) => {
            const weapon = items.get(build.weaponId) ?? byId.get(build.weaponId);
            const parts = countParts(build.root);
            return (
              <li key={build.id} className="border-t border-raised-2 first:border-t-0">
                <Link
                  href={`/gun-builder/${build.id}`}
                  className="flex min-h-11 items-center gap-2.5 px-2.5 py-1.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-2xs font-black text-accent-hi">
                    {index === 0 ? "A" : "B"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold leading-snug break-words text-ink-title">{build.name || "Untitled build"}</span>
                    <span className="block truncate text-xs text-ink-muted">
                      {weapon?.shortName ?? "Weapon"} · {parts} part{parts === 1 ? "" : "s"}
                      {build.ammoId && <span className="text-accent"> · {ammoItems.get(build.ammoId)?.shortName ?? "Ammo"}</span>}
                    </span>
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-dim" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
        <StatDeltaTable rows={deltas} leftLabel={leftLabel} rightLabel={rightLabel} leftShort="A" rightShort="B" loading={statsLoading} />
      </section>

      <section aria-labelledby="compare-parts" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2 id="compare-parts" className={SECTION_HEADING}>
            Parts <span className="text-ink-faint">· {changed.length} difference{changed.length === 1 ? "" : "s"}</span>
          </h2>
          <button
            type="button"
            aria-pressed={showSame}
            onClick={() => setShowSame(!showSame)}
            className="flex h-9 items-center gap-2 px-1 text-2xs font-bold uppercase tracking-widest text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span
              aria-hidden
              className={cn(
                "flex h-4 w-7 items-center border p-0.5 transition-colors",
                showSame ? "justify-end border-accent bg-accent/20" : "justify-start border-line-3"
              )}
            >
              <span className={cn("h-2.5 w-2.5", showSame ? "bg-ink-title" : "bg-ink-faint")} />
            </span>
            Show identical
          </button>
        </div>
        {visible.length > 0 ? (
          <DiffList rows={visible} lookup={items} leftLabel={leftLabel} rightLabel={rightLabel} links />
        ) : (
          <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
            {loading ? "Loading parts…" : "These builds use exactly the same parts."}
          </p>
        )}
      </section>
    </>
  );
}
