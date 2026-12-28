"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { useMemo, useState } from "react";
import { CalendarDays, Crosshair, Layers, ListChecks, Map as MapIcon, Radar, ScanSearch, Target } from "lucide-react";
import { appLinks, seasonLink } from "@/app/lib/links";
import { ItemIcon, MarketBoardPanels, Panel, PriceChange, Rows, rowClass } from "@/app/components/item/market-panels";
import { Rubles } from "@/app/lib/currency";
import { bestSell } from "@/app/lib/item-price";
import { itemHref } from "@/app/lib/item-links";
import { useHydrated } from "@/app/lib/storage/use-store";
import { useScoutedItems } from "@/app/lib/scouted-items/store";
import { useItemsInGroup } from "@/app/lib/cache/hooks";
import { usePriceHistories } from "@/app/lib/price-history";
import { sortBuilds, useBuilds, usePriceSources } from "@/app/lib/builds/store";
import { collectItemIds, countParts } from "@/app/lib/builds/tree";
import { computeStats, isDetailed } from "@/app/lib/builds/stats";
import { ammoFits, ammoOptions } from "@/app/lib/builds/ammo";
import { useAmmoItems, useGunItems, useGunList, usePurchaseContext } from "@/app/lib/cache/gunBuilderHooks";
import type { GunBuild } from "@/app/lib/types/gunBuilder";
import { formatRub } from "@/app/components/gun-builder/format";
import { useAccountView } from "@/app/lib/account-sync/account-session";
import { accountPlans } from "@/app/lib/maps/plan-list";
import { usePlans } from "@/app/lib/maps/store";
import { documentKind, documentPath } from "@/app/lib/maps/plan-kind";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { planThumbnail } from "@/app/lib/maps/thumbnail";
import { prefetchMap } from "@/app/lib/maps/prefetch";
import { getPlanDisplayColor, type RaidPlan } from "@/app/lib/maps/types";
import { mapPreview } from "@/app/components/maps/map-card";
import { MODE_LABEL } from "@/components/game-mode/mode";
import { useQuestSummary } from "@/app/lib/quests/summary";
import { useGameMode } from "@/components/game-mode/context";
import { cn } from "@/lib/utils";

const focus = "focus-visible:outline-2 focus-visible:outline-accent";
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const toolIcons = {
  "/item": ScanSearch,
  "/item-groups": Layers,
  "/gun-builder": Crosshair,
  "/ammo": Target,
  "/maps": MapIcon,
  "/briefing": Radar,
  "/quests": ListChecks,
  "/season": CalendarDays,
} as const;

function ago(timestamp: number, now: number) {
  const minutes = Math.round((timestamp - now) / 60_000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function RecentItemsPanel() {
  const hydrated = useHydrated();
  const scouted = useScoutedItems();
  const { gameMode } = useGameMode();
  const [now] = useState(() => Date.now());
  const shown = useMemo(() => scouted.slice(0, 5), [scouted]);
  const names = useMemo(() => shown.map((item) => item.name), [shown]);
  const { items } = useItemsInGroup(names);
  const history = usePriceHistories(gameMode, names, hydrated);
  const byName = new Map(items.map((item) => [item.name, item]));

  if (!hydrated) return <Rows count={3} />;
  if (shown.length === 0) return <MarketBoardPanels highlights />;

  return (
    <Panel title="Recent items" href="/item" hint={items.some((item) => item.foreignFlea) ? "Trader sell price" : "Best sell price"}>
      <ul className="flex flex-col">
        {shown.map((item) => {
          const data = byName.get(item.name);
          const best = data ? bestSell(data) : null;
          return (
            <li key={item.name}>
              <Link href={itemHref(item)} className={rowClass}>
                <ItemIcon src={item.gridImageLink} />
                <span className="min-w-0 flex-1 truncate text-sm text-ink-body group-hover:text-ink-title">{item.name}</span>
                <PriceChange
                  points={history(item.name)}
                  price={best?.price ?? null}
                  percent48h={data?.changeLast48hPercent}
                  now={now}
                />
                <span className="shrink-0 text-sm tabular-nums text-ink-strong">{best ? Rubles.format(best.price) : "-"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function StatBar({ label, value, share }: { label: string; value: string; share: number }) {
  return (
    <div className="flex items-center gap-2 text-2xs text-ink-muted">
      <span className="w-10 shrink-0">{label}</span>
      <span className="h-[3px] flex-1 bg-line" aria-hidden>
        <span className="block h-full bg-accent" style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} />
      </span>
      <span className="w-8 shrink-0 text-right tabular-nums text-ink">{value}</span>
    </div>
  );
}

function LatestBuild({ build }: { build: GunBuild }) {
  const ids = useMemo(() => collectItemIds(build.root), [build.root]);
  const { items, loading } = useGunItems(ids, "full");
  const priceSources = usePriceSources();
  const { byId } = useGunList();
  const ammoIds = useMemo(() => (build.ammoId ? [build.ammoId] : []), [build.ammoId]);
  const { items: ammoItems } = useAmmoItems(ammoIds);

  const gun = byId.get(build.weaponId);
  const weaponData = items.get(build.weaponId);
  const weapon = isDetailed(weaponData) ? weaponData : null;
  const ammoData = build.ammoId ? ammoItems.get(build.ammoId) : undefined;
  const ammo = ammoData && ammoFits(build.ammoId, ammoOptions(build.root, items)) ? ammoData : null;
  const pricing = usePurchaseContext(build.weaponId, weapon?.defaultPresetId ?? gun?.defaultPresetId, items);
  const stats = computeStats(build.root, items, priceSources, ammo, pricing);
  const image = weaponData?.gridImageLink ?? gun?.gridImageLink ?? null;
  const ready = !loading && weapon !== null;

  return (
    <Link href={`/gun-builder/${build.id}`} className={cn("group flex min-w-0 items-center gap-4", focus)}>
      <span className="flex h-14 w-24 shrink-0 items-center justify-center bg-base">
        {image && <Image src={image} alt="" width={96} height={56} className="h-full w-full object-contain p-1" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-semibold text-ink-strong group-hover:text-ink-title">
          {build.name || "Untitled build"}
        </span>
        {ready ? (
          <>
            <span className="text-sm tabular-nums text-ink">
              {formatRub(stats.costRUB)}
              {stats.costMissingCount > 0 && <span className="text-ink-muted"> + {plural(stats.costMissingCount, "unpriced part")}</span>}
            </span>
            {stats.ergonomics !== null && (
              <StatBar label="Ergo" value={String(Math.round(stats.ergonomics))} share={stats.ergonomics / 100} />
            )}
            {stats.recoilVertical !== null && (
              <StatBar label="Recoil" value={String(Math.round(stats.recoilVertical))} share={stats.recoilVertical / 200} />
            )}
          </>
        ) : (
          <span className="text-xs text-ink-muted">
            {gun?.shortName ?? "Weapon"} · {plural(countParts(build.root), "part")}
          </span>
        )}
      </span>
    </Link>
  );
}

export function BuildsPanel() {
  const builds = useBuilds();
  if (!builds.length) return null;
  return <SavedBuilds builds={sortBuilds(builds)} />;
}

function SavedBuilds({ builds }: { builds: GunBuild[] }) {
  const { byId } = useGunList();
  const [latest, ...others] = builds;
  return (
    <Panel title="Gun builder" href="/gun-builder" hint="Latest build">
      <LatestBuild key={latest.id} build={latest} />
      {others.length > 0 && (
        <ul className="flex flex-col border-t border-raised-2 pt-2">
          {others.slice(0, 2).map((build) => (
            <li key={build.id}>
              <Link href={`/gun-builder/${build.id}`} className={rowClass}>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-soft group-hover:text-ink-title">
                  {build.name || "Untitled build"}
                </span>
                <span className="shrink-0 text-xs text-ink-low">{byId.get(build.weaponId)?.shortName}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function PlanThumbnail({ plan, className }: { plan: RaidPlan; className?: string }) {
  const config = getMapConfig(plan.mapKey);
  const thumbnail = config ? planThumbnail(plan, config, 320, 180) : null;
  const patternId = `grid-${plan.id}`;
  const last = thumbnail?.waypoints.at(-1);
  return (
    <svg viewBox="0 0 320 180" className={cn("block w-full border border-line bg-base", className)} aria-hidden>
      <defs>
        <pattern id={patternId} width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" stroke="var(--color-raised-2)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="320" height="180" fill={`url(#${patternId})`} />
      {thumbnail ? (
        <>
          {thumbnail.drawings.map((drawing, index) => (
            <polyline
              key={index}
              points={drawing.points}
              fill="none"
              stroke={getPlanDisplayColor(drawing.color)}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.8"
            />
          ))}
          {thumbnail.route && (
            <polyline
              points={thumbnail.route}
              fill="none"
              stroke="var(--color-accent-hi)"
              strokeWidth="2.5"
              strokeDasharray="7 4"
              strokeLinejoin="round"
            />
          )}
          {thumbnail.waypoints.slice(1, -1).map((point, index) => (
            <circle key={index} cx={point.x} cy={point.y} r="3" fill="var(--color-base)" stroke="var(--color-accent-hi)" strokeWidth="1.5" />
          ))}
          {thumbnail.notes.map((note, index) => (
            <rect
              key={index}
              x={note.x - 4}
              y={note.y - 4}
              width="8"
              height="8"
              fill={getPlanDisplayColor(note.color)}
              transform={`rotate(45 ${note.x} ${note.y})`}
            />
          ))}
          {thumbnail.waypoints[0] && <circle cx={thumbnail.waypoints[0].x} cy={thumbnail.waypoints[0].y} r="5" fill="var(--color-accent-hi)" />}
          {last && thumbnail.waypoints.length > 1 && <rect x={last.x - 5} y={last.y - 5} width="10" height="10" fill="#34d399" />}
        </>
      ) : (
        <text x="160" y="94" textAnchor="middle" fill="var(--color-ink-faint)" fontSize="11" letterSpacing="2">
          NOTHING DRAWN YET
        </text>
      )}
    </svg>
  );
}

export function useHomePlans() {
  const account = useAccountView();
  const local = usePlans();
  return useMemo(() => account
    ? accountPlans(account).map((plan) => ({
        name: plan.name, mapKey: plan.mapKey, updatedAt: plan.updatedAt,
        href: documentPath(plan.documentKind ?? "sketch", plan.planId, true),
        drawing: null,
      }))
    : local.map((plan) => ({
        name: plan.name, mapKey: plan.mapKey, updatedAt: plan.updatedAt,
        href: documentPath(documentKind(plan), plan.id, false),
        drawing: plan.route.length || plan.notes.length || plan.drawings.length ? plan : null,
      })), [account, local]);
}

export function PlansPanel({ plans }: { plans: ReturnType<typeof useHomePlans> }) {
  const { gameMode } = useGameMode();
  const [now] = useState(() => Date.now());
  const [latest, ...others] = plans;
  const warm = (plan: { mapKey: string }) => {
    const config = getMapConfig(plan.mapKey);
    if (config) prefetchMap(config, gameMode);
  };

  if (!latest) return null;
  const config = getMapConfig(latest.mapKey);
  const image = config && mapPreview(config);
  return (
    <Panel title="Sketches and briefings" href="/maps" hint="Continue">
      <Link
        href={latest.href}
        onPointerEnter={() => warm(latest)}
        onFocus={() => warm(latest)}
        className={cn("group flex min-w-0 items-center gap-3", focus)}
      >
        {latest.drawing ? (
          <PlanThumbnail plan={latest.drawing} className="w-1/3 max-w-44 shrink-0 transition-colors group-hover:border-accent" />
        ) : image && (
          <Image src={image} alt="" width={176} height={99} className="aspect-video w-1/3 max-w-44 shrink-0 object-cover" />
        )}
        <span className="flex min-w-0 flex-[1_1_12em] flex-col gap-0.5">
          <span className="truncate text-sm font-semibold text-ink-strong group-hover:text-ink-title">
            {latest.name || "Untitled"}
          </span>
          <span className="text-xs text-ink-muted">
            {config?.name ?? "Unknown map"} · edited {ago(latest.updatedAt, now)}
          </span>
        </span>
      </Link>
      {others.length > 0 && (
        <ul className="flex flex-col border-t border-raised-2 pt-2">
          {others.slice(0, 3).map((plan) => (
            <li key={plan.href}>
              <Link href={plan.href} onPointerEnter={() => warm(plan)} onFocus={() => warm(plan)} className={rowClass}>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-soft group-hover:text-ink-title">
                  {plan.name || "Untitled"}
                </span>
                <span className="shrink-0 text-xs text-ink-low">{getMapConfig(plan.mapKey)?.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function QuestPanel() {
  const { summary, gameMode, progress, error, retry } = useQuestSummary();
  const profile = [MODE_LABEL[gameMode], progress.faction, progress.level ? `Lvl ${progress.level}` : "All levels"].filter(Boolean).join(" · ");
  return (
    <Panel title="Quest tracker" href="/quests" hint={profile}>
      {error ? (
        <button type="button" onClick={retry} className="text-left text-sm text-accent-hi">Retry loading quests</button>
      ) : !summary ? (
        <Rows count={2} />
      ) : (
        <div className="grid flex-1 grid-cols-2 items-center gap-3">
          <Link href="/quests?view=available" className={cn("flex flex-col text-sm text-ink-mid hover:text-ink-title", focus)}>
            <strong className="text-3xl tabular-nums text-accent-hi">{summary.available}</strong>
            Available
          </Link>
          <Link href="/quests?view=progress" className={cn("flex flex-col border-l border-line-2 pl-4 text-sm text-ink-mid hover:text-ink-title", focus)}>
            <strong className="text-3xl tabular-nums text-ink-title">{summary.completed}</strong>
            Completed
          </Link>
        </div>
      )}
      <Link href={progress.level ? "/quests?view=items&scope=available" : "/quests"} className={cn("border-t border-line pt-3 text-xs text-ink-soft hover:text-accent-hi", focus)}>
        {progress.level ? "See items to keep for available quests" : "Set your level to filter available quests"} →
      </Link>
    </Panel>
  );
}

export function ToolLinks() {
  return (
    <nav aria-label="Tools" className="grid w-full grid-cols-2 gap-x-4 border-t border-line pt-2 sm:grid-cols-4">
      {[...appLinks.filter((link) => link.href !== "/knight"), seasonLink].map((link) => {
        const Icon = toolIcons[link.href as keyof typeof toolIcons];
        return (
          <Link key={link.href} href={link.href} title={link.description}
            className={cn("flex min-h-11 items-center gap-2 text-sm text-ink-soft hover:text-ink-title", focus)}>
            {Icon && <Icon className="size-4 shrink-0 text-accent" aria-hidden />}
            {link.text}
          </Link>
        );
      })}
    </nav>
  );
}
