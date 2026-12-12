"use client";

import { useState, type ReactNode } from "react";
import { ArrowRight, Target } from "lucide-react";
import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import type { BestBuild, BestBuildKind, WeaponBestBuilds } from "@/app/lib/builds/best-builds";
import { recoilReduction } from "@/app/lib/seo/builds";
import { caliberSlug } from "@/app/lib/seo/ammo";
import { useServerModeSync } from "@/components/game-mode/use-server-mode-sync";
import { Rubles } from "@/app/lib/currency";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BuildPartsSection } from "./build-parts";
import { OpenInBuilderLink } from "./open-in-builder-link";
import { PageHeader, PageMedia, SECTION_HEADING } from "@/app/components/global/page-header";
import { liveModeNote } from "@/app/components/reference/guide-primitives";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";

const KIND_TITLE: Record<BestBuildKind, string> = {
  preset: "Factory preset",
  recoil: "Lowest recoil",
  ergonomics: "Max ergonomics",
};

const KIND_ORDER: Record<BestBuildKind, number> = {
  recoil: 0,
  ergonomics: 1,
  preset: 2,
};

function formatNumber(value: number | null, digits = 0) {
  return value === null ? "—" : value.toFixed(digits).replace(/\.0+$/, "");
}

function StatBar({
  label,
  value,
  share,
  highlight = false,
}: {
  label: string;
  value: string;
  share: number;
  highlight?: boolean;
}) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-20 shrink-0 text-ink-muted">{label}</span>
      <span className="h-[4px] flex-1 overflow-hidden bg-line" aria-hidden>
        <span
          className={cn("block h-full", highlight ? "bg-emerald-400" : "bg-accent")}
          style={{ width: `${Math.max(0.04, Math.min(1, share)) * 100}%` }}
        />
      </span>
      <span className={cn("w-12 shrink-0 text-right font-semibold tabular-nums", highlight ? "text-emerald-300" : "text-ink-strong")}>
        {value}
      </span>
    </div>
  );
}

function deltaBadge(build: BestBuild, preset: BestBuild | null) {
  if (!preset || build.kind === "preset") return null;
  if (build.kind === "recoil") {
    const reduction = recoilReduction(build, preset);
    return reduction ? `−${reduction}% recoil vs preset` : null;
  }
  if (build.kind === "ergonomics" && build.ergonomics !== null && preset.ergonomics !== null) {
    const diff = Math.round(build.ergonomics - preset.ergonomics);
    return diff > 0 ? `+${diff} ergo vs preset` : null;
  }
  return null;
}

export function BestBuildsView({ result, eyebrow }: { result: WeaponBestBuilds; eyebrow?: ReactNode }) {
  const { switching, current } = useServerModeSync(result.gameMode);
  const { weapon } = result;
  const orderedBuilds = [...result.builds].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const preset = orderedBuilds.find((build) => build.kind === "preset") ?? null;
  const primaryBuild = orderedBuilds[0] ?? null;

  const [activeTab, setActiveTab] = useState<BestBuildKind | "all">(primaryBuild?.kind ?? "recoil");

  const minVert = Math.min(...orderedBuilds.map((b) => b.recoilVertical ?? Infinity));
  const minHoriz = Math.min(...orderedBuilds.map((b) => b.recoilHorizontal ?? Infinity));
  const maxErgo = Math.max(...orderedBuilds.map((b) => b.ergonomics ?? -Infinity));
  const maxVertScale = Math.max(100, ...orderedBuilds.map((b) => b.recoilVertical ?? 0));
  const maxHorizScale = Math.max(250, ...orderedBuilds.map((b) => b.recoilHorizontal ?? 0));

  return (
    <div className={cn("flex flex-col gap-5 transition-opacity sm:gap-7", switching && "opacity-50")} aria-busy={switching}>
      <PageHeader
        eyebrow={eyebrow}
        title={`Best ${weapon.shortName} builds`}
        media={
          weapon.gridImageLink && (
            <PageMedia className="border border-line bg-well">
              <Image src={weapon.gridImageLink} alt="" width={112} height={64} className="max-h-14 w-auto object-contain p-1" />
            </PageMedia>
          )
        }
        actions={
          <>
            <AskKnightLink
              prompt={`Build a ${weapon.name} for my trader level`}
              send
              label="Custom build with Knight"
              className="max-sm:order-last"
            />
            {weapon.caliber && (
              <Button asChild variant="outline">
                <Link href={`/ammo/${caliberSlug(weapon.caliber)}`}>
                  <Target aria-hidden />
                  {weapon.caliber} ammo
                </Link>
              </Button>
            )}
            {primaryBuild && (
              <Button asChild>
                <OpenInBuilderLink href={primaryBuild.shareHref}>
                  Open lowest recoil build
                  <ArrowRight aria-hidden />
                </OpenInBuilderLink>
              </Button>
            )}
          </>
        }
        meta={
          <p>
            {weapon.name}
            {weapon.caliber && ` · ${weapon.caliber}`} · {weapon.weaponClass.replace(/s$/, "")}
          </p>
        }
        intro={
          <>
            The lowest recoil and highest ergonomics {weapon.shortName} builds the gun builder&apos;s optimiser finds with
            parts sold by traders and on the flea market, compared against the factory preset.{" "}
            {liveModeNote(switching, current, result.gameMode)}
            {!switching && "."}
          </>
        }
      />

      {/* Side-by-side build comparison cards */}
      <section aria-labelledby="compare-builds" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="compare-builds" className={SECTION_HEADING}>
            Compare {weapon.shortName} builds
          </h2>
          {orderedBuilds.length > 1 && (
            <span className="text-3xs uppercase tracking-widest text-ink-dim sm:hidden">Swipe for more →</span>
          )}
        </div>
        {/* Phones: one swipeable row of cards, so the parts list starts on the first screens. */}
        <div
          className={cn(
            "gap-3 max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1 max-sm:scrollbar-none sm:grid sm:grid-cols-1",
            orderedBuilds.length >= 3 ? "lg:grid-cols-3" : "sm:grid-cols-2"
          )}
        >
          {orderedBuilds.map((build) => {
            const selected = activeTab === build.kind;
            const badge = deltaBadge(build, preset);
            return (
              <div
                key={build.kind}
                className={cn(
                  "flex flex-col justify-between gap-3 border p-3 transition-colors max-sm:w-[82%] max-sm:shrink-0 max-sm:snap-start sm:gap-4 sm:p-4",
                  selected ? "border-accent bg-accent-deep" : "border-line bg-panel"
                )}
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold uppercase tracking-widest text-ink-title">
                        {KIND_TITLE[build.kind]}
                      </h3>
                      <p className="mt-0.5 text-lg font-semibold tabular-nums text-ink-bright">
                        {build.costRUB === null ? "—" : Rubles.format(build.costRUB)}
                      </p>
                    </div>
                    {badge && (
                      <span className="border border-emerald-900/60 bg-emerald-950/40 px-2 py-0.5 text-3xs font-bold uppercase tracking-wider text-emerald-300">
                        {badge}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 border-t border-line pt-2.5 sm:pt-3">
                    <StatBar
                      label="Vert recoil"
                      value={formatNumber(build.recoilVertical)}
                      share={(build.recoilVertical ?? 0) / maxVertScale}
                      highlight={build.recoilVertical !== null && build.recoilVertical === minVert}
                    />
                    <StatBar
                      label="Horiz recoil"
                      value={formatNumber(build.recoilHorizontal)}
                      share={(build.recoilHorizontal ?? 0) / maxHorizScale}
                      highlight={build.recoilHorizontal !== null && build.recoilHorizontal === minHoriz}
                    />
                    <StatBar
                      label="Ergonomics"
                      value={formatNumber(build.ergonomics, 1)}
                      share={(build.ergonomics ?? 0) / 100}
                      highlight={build.ergonomics !== null && build.ergonomics === maxErgo}
                    />
                    <div className="mt-1 flex items-center justify-between text-xs text-ink-muted">
                      <span>Weight <strong className="font-medium tabular-nums text-ink-soft">{build.weight.toFixed(2)} kg</strong></span>
                      <span className="tabular-nums text-ink-muted">{build.parts.length} parts</span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-line pt-2.5 sm:pt-3">
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActiveTab(build.kind)}
                    className={cn(
                      "h-10 truncate border px-2 text-3xs sm:h-8 font-bold uppercase tracking-widest transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                      selected
                        ? "border-accent bg-accent-hi text-on-accent"
                        : "border-line-2 bg-base text-ink-soft hover:border-accent hover:text-ink-title"
                    )}
                  >
                    {selected ? "Viewing" : "Parts"}
                  </button>
                  <Button asChild size="sm" variant="outline" className="h-10 px-2.5 sm:h-8">
                    <OpenInBuilderLink href={build.shareHref} title={`Open ${KIND_TITLE[build.kind]} in Gun Builder`}>
                      Open
                      <ArrowRight aria-hidden className="h-3 w-3" />
                    </OpenInBuilderLink>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Parts switcher tabs + SEO-safe sections (all rendered in DOM, inactive hidden unless "All" selected) */}
      <div className="flex flex-col gap-4">
        <div role="tablist" aria-label="Build parts lists" className="flex flex-wrap border border-line bg-panel">
          {orderedBuilds.map((build) => {
            const active = activeTab === build.kind;
            return (
              <button
                key={build.kind}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(build.kind)}
                className={cn(
                  "h-9 grow whitespace-nowrap px-3 text-3xs font-bold uppercase tracking-widest transition-colors sm:grow-0",
                  active ? "bg-accent-hi text-on-accent" : "text-ink-muted hover:bg-raised hover:text-ink"
                )}
              >
                {KIND_TITLE[build.kind]}
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "all"}
            onClick={() => setActiveTab("all")}
            className={cn(
              "h-9 grow whitespace-nowrap px-3 text-3xs font-bold uppercase tracking-widest transition-colors sm:grow-0",
              activeTab === "all" ? "bg-accent-hi text-on-accent" : "text-ink-muted hover:bg-raised hover:text-ink"
            )}
          >
            All builds
          </button>
        </div>

        <div className="flex flex-col gap-8">
          {orderedBuilds.map((build) => {
            const visible = activeTab === "all" || activeTab === build.kind;
            return (
              <div key={build.kind} className={visible ? undefined : "hidden"}>
                <BuildPartsSection
                  id={`${build.kind}-build`}
                  title={
                    build.kind === "preset"
                      ? `${weapon.shortName} factory preset`
                      : `${KIND_TITLE[build.kind]} ${weapon.shortName} build`
                  }
                  build={build}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
