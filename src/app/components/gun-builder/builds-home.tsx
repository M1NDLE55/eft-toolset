"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { useRef, useState } from "react";
import { useRouter } from "@/app/lib/navigation/hooks";
import { Award, ChevronRight, Copy, GitCompareArrows, Plus, Search, Trash2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useAccountMode, useLibraryHydrated as useHydrated } from "@/app/lib/account-sync/account-session";
import { MAX_BUILDS } from "@/app/lib/builds/limits";
import { capMessage } from "@/app/lib/storage/caps";
import { LibraryPlaceLine } from "@/app/components/account/nudges";
import { deleteBuild, duplicateBuild, sortBuilds, useBuilds } from "@/app/lib/builds/store";
import { collectItemIds, countParts } from "@/app/lib/builds/tree";
import { prefetchBuildItems } from "@/app/lib/cache/gunBuilder";
import { useGameMode } from "@/components/game-mode/context";
import type { GunBuild } from "@/app/lib/types/gunBuilder";
import { useGunList } from "@/app/lib/cache/gunBuilderHooks";
import { NewBuildDialog } from "@/app/components/gun-builder/weapon-picker";
import { ImportBuildDialog } from "@/app/components/gun-builder/import-build-dialog";
import { formatDate } from "@/app/components/gun-builder/format";
import { PAGE_COLUMN, PageHeader } from "@/app/components/global/page-header";
import { AskKnightLink } from "@/app/components/knight/ask-knight-link";

const FILTER_THRESHOLD = 6;

export function BuildsHome() {
  const router = useRouter();
  const hydrated = useHydrated();
  const builds = sortBuilds(useBuilds());
  const { byId, loading: gunsLoading } = useGunList();
  const [filter, setFilter] = useState("");
  const [actionError, setActionError] = useState("");
  const { gameMode } = useGameMode();
  const account = useAccountMode() === "account";
  const intent = useRef<number | undefined>(undefined);
  const atCap = hydrated ? capMessage("builds", builds.length, MAX_BUILDS) : null;

  function prefetch(build: GunBuild, delay: number) {
    window.clearTimeout(intent.current);
    intent.current = window.setTimeout(() => prefetchBuildItems(collectItemIds(build.root), gameMode), delay);
  }

  const phrase = filter.trim().toLowerCase();
  const visible = phrase
    ? builds.filter((build) => {
        const gun = byId.get(build.weaponId);
        return (
          build.name.toLowerCase().includes(phrase) ||
          gun?.name.toLowerCase().includes(phrase) ||
          gun?.shortName.toLowerCase().includes(phrase)
        );
      })
    : builds;

  function run(action: () => void) {
    try {
      action();
      setActionError("");
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "Could not save this change.");
    }
  }

  return (
    <div className={PAGE_COLUMN}>
      <PageHeader
        title="Tarkov gun builder"
        intro="Mod any weapon part by part, compare ergonomics, recoil and cost, and share builds."
        actions={
          <>
            {/* First beside the title, last on a phone so the builder's own buttons stay on top. */}
            <AskKnightLink
              prompt="Build a gun under 250k for my trader level"
              label="Ask Knight for a build"
              className="max-sm:order-last"
            />
            {hydrated && builds.length >= 2 && (
              <Button asChild variant="outline">
                <Link href="/gun-builder/compare">
                  <GitCompareArrows /> Compare
                </Link>
              </Button>
            )}
            <ImportBuildDialog />
            <NewBuildDialog
              trigger={
                <Button>
                  <Plus /> New build
                </Button>
              }
            />
          </>
        }
      >
        {hydrated && <LibraryPlaceLine placement="builds-list" count={builds.length} />}
      </PageHeader>

      <nav aria-label="Weapon build guides" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Link
          href="/gun-builder/best"
          className="group flex items-center gap-3 border border-line bg-panel px-4 py-3 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex size-9 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
            <Award className="h-4 w-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-xs font-bold uppercase tracking-widest text-ink-title group-hover:text-accent-hi">
              Best weapon builds
            </span>
            <span className="text-xs text-ink-muted">
              Lowest recoil &amp; max ergonomics builds for every gun, ready to open and tweak.
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
        </Link>
        <Link
          href="/gun-builder/gunsmith"
          className="group flex items-center gap-3 border border-line bg-panel px-4 py-3 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex size-9 shrink-0 items-center justify-center border border-accent-line bg-accent-wash text-accent-hi">
            <Wrench className="h-4 w-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-xs font-bold uppercase tracking-widest text-ink-title group-hover:text-accent-hi">
              Gunsmith builds
            </span>
            <span className="text-xs text-ink-muted">
              Checked parts lists for every Gunsmith task, with live prices and requirement checks.
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
        </Link>
      </nav>

      {actionError && (
        <p role="alert" className="border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">
          {actionError}
        </p>
      )}
      {atCap && !actionError && (
        <p role="status" className="border border-accent-line bg-accent-deep px-3 py-2 text-sm text-ink">
          {atCap}
        </p>
      )}

      {!hydrated ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-18.5 w-full" />
          ))}
        </div>
      ) : builds.length === 0 ? (
        <div className="flex flex-col items-center gap-3 border border-dashed border-line-2 px-6 py-12 text-center">
          <p className="font-semibold text-ink">No builds yet</p>
          <p className="max-w-sm text-sm text-ink-muted">
            Start from a weapon&apos;s factory preset or a bare receiver, then swap parts to see ergonomics, recoil and cost update live.
          </p>
          <NewBuildDialog
            trigger={
              <Button variant="outline" className="mt-1">
                <Plus /> Create your first build
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {builds.length >= FILTER_THRESHOLD && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-dim" />
              <Input
                className="pl-9"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={`Filter ${builds.length} builds`}
                aria-label="Filter builds"
              />
            </div>
          )}
          <ul className="flex flex-col gap-2">
            {visible.map((build) => {
              const gun = byId.get(build.weaponId);
              const parts = countParts(build.root);
              return (
                <li key={build.id} className="group flex items-stretch border border-line bg-panel transition-colors hover:border-accent focus-within:border-accent">
                  <Link
                    href={`/gun-builder/${build.id}`}
                    onPointerEnter={() => prefetch(build, 80)}
                    onPointerLeave={() => window.clearTimeout(intent.current)}
                    onPointerDown={() => prefetch(build, 0)}
                    onFocus={() => prefetch(build, 0)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 p-2.5 sm:gap-3 sm:p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink-title"
                  >
                    <span className="flex h-9 w-12 shrink-0 items-center justify-center bg-base sm:h-12 sm:w-20">
                      {gun?.gridImageLink ? (
                        <Image src={gun.gridImageLink} alt="" width={80} height={48} className="h-full w-full object-contain p-0.5" />
                      ) : gunsLoading ? (
                        <span className="h-8 w-12 animate-shimmer sm:w-14" />
                      ) : null}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="line-clamp-2 font-semibold leading-snug break-words text-ink-strong group-hover:text-ink-title sm:truncate">
                        {build.name || "Untitled build"}
                      </span>
                      <span className="truncate text-xs text-ink-muted">
                        {gun?.shortName ?? "Weapon"} · {parts} part{parts === 1 ? "" : "s"} · {formatDate(build.updatedAt)}
                      </span>
                    </span>
                    <ChevronRight className="hidden h-4 w-4 shrink-0 text-accent sm:block" />
                  </Link>
                  {/* Stacked on phones, so the build's name keeps the row's width. */}
                  <div className="flex shrink-0 border-l border-line max-sm:flex-col max-sm:divide-y max-sm:divide-line sm:items-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="min-h-10 w-11 max-sm:h-auto max-sm:flex-1 sm:h-full"
                      aria-label={`Duplicate ${build.name}`}
                      onClick={() =>
                        run(() => {
                          const copy = duplicateBuild(build.id);
                          router.push(`/gun-builder/${copy.id}`);
                        })
                      }
                    >
                      <Copy />
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button
                          variant="ghost"
                          size="icon"
                          className="min-h-10 w-11 hover:text-red-300 max-sm:h-auto max-sm:flex-1 sm:h-full"
                          aria-label={`Delete ${build.name}`}
                        >
                          <Trash2 />
                        </Button>
                      }
                      title={`Delete “${build.name}”?`}
                      description={
                        account
                          ? "This deletes the build from your account, on every device you sign in on."
                          : "This permanently removes the build from this browser."
                      }
                      confirmLabel="Delete build"
                      onConfirm={() => run(() => deleteBuild(build.id))}
                    />
                  </div>
                </li>
              );
            })}
            {visible.length === 0 && (
              <li className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
                No builds match “{filter.trim()}”.
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
