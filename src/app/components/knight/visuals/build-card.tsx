import { AlertTriangle, Crosshair } from "lucide-react";
import type { KnightVisualBuild, KnightVisualWeapon } from "@/app/lib/knight/api-types";
import { withAutoOpen } from "@/app/components/gun-builder/open-in-builder-link";
import { penetrationTone } from "@/app/components/reference/ammo-table";
import { cn } from "@/lib/utils";
import { OutLink, Pill, SnapshotTag, StatBar, Thumb, VisualCard, cardHref, eyebrowClass, has, headerLinkClass, nameLinkClass, num, rub } from "./shared";

/*
 * Bar scales for a single weapon (there is no field of builds to compare against, as the best-builds
 * page has): roughly the spread of the game's rifles, so a strong build reads as a short recoil bar
 * and a long ergonomics bar.
 */
const SCALE = { vertical: 200, horizontal: 500, ergonomics: 100, weight: 8 };

interface Stats {
  recoilVertical?: number | null;
  recoilHorizontal?: number | null;
  ergonomics?: number | null;
  weightKg?: number | null;
}

const hasStats = (stats: Stats) => [stats.recoilVertical, stats.recoilHorizontal, stats.ergonomics, stats.weightKg].some(has);

function StatBars({ stats }: { stats: Stats }) {
  const rows = [
    has(stats.recoilVertical) && <StatBar key="v" label="Vertical recoil" value={num(stats.recoilVertical)} share={stats.recoilVertical / SCALE.vertical} />,
    has(stats.recoilHorizontal) && (
      <StatBar key="h" label="Horizontal recoil" value={num(stats.recoilHorizontal)} share={stats.recoilHorizontal / SCALE.horizontal} />
    ),
    has(stats.ergonomics) && <StatBar key="e" label="Ergonomics" value={num(stats.ergonomics, 1)} share={stats.ergonomics / SCALE.ergonomics} tone="good" />,
    has(stats.weightKg) && <StatBar key="w" label="Weight" value={`${stats.weightKg.toFixed(2)} kg`} share={stats.weightKg / SCALE.weight} />,
  ].filter(Boolean);
  if (rows.length === 0) return null;
  return <div className="flex flex-col gap-1.5">{rows}</div>;
}

const ctaClass =
  "inline-flex h-8 items-center gap-1.5 border border-accent bg-accent-hi px-3 text-3xs font-bold uppercase tracking-widest text-on-accent transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** A saved or suggested build: cost, stat bars, the loaded round, the main parts, and the way into the builder. */
export function BuildCard({ visual, snapshot }: { visual: KnightVisualBuild; snapshot?: string | null }) {
  const parts = visual.parts ?? [];
  const shownParts = parts.slice(0, 6);
  const builder = visual.shareUrl ? cardHref(visual.shareUrl) : null;
  const notices = [...(visual.problems ?? []), ...(visual.requiredTasks ?? []).map((task) => `Unlock: ${task}`)];
  return (
    <VisualCard
      kind="build"
      leading={<Thumb src={visual.weaponImage} className="h-11 w-20" imgClassName="p-0.5" fallback={<Crosshair className="size-5 text-ink-faint" aria-hidden />} />}
      eyebrow={`Build · ${visual.weaponName}${visual.caliber ? ` · ${visual.caliber}` : ""}`}
      title={
        visual.weaponUrl ? (
          <OutLink href={visual.weaponUrl} className={nameLinkClass} arrow={false}>
            {visual.name}
          </OutLink>
        ) : (
          visual.name
        )
      }
      subtitle={
        has(visual.costRUB) ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <span>
              <strong className="font-semibold tabular-nums text-ink-strong">{rub(visual.costRUB)}</strong> total cost
            </span>
            {has(visual.budgetLeftRUB) && (
              <Pill tone={visual.budgetLeftRUB >= 0 ? "good" : "bad"}>
                {visual.budgetLeftRUB >= 0 ? `${rub(visual.budgetLeftRUB)} left` : `${rub(-visual.budgetLeftRUB)} over`}
              </Pill>
            )}
          </span>
        ) : undefined
      }
      actions={<SnapshotTag date={snapshot} />}
      footer={
        builder ? (
          <a href={withAutoOpen(builder)} target="_blank" rel="noopener noreferrer" className={cn(ctaClass, "ml-auto")}>
            Open in Gun Builder →
          </a>
        ) : undefined
      }
    >
      <StatBars stats={visual} />
      {visual.ammo && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={eyebrowClass}>Loaded</span>
          <span className="inline-flex items-center gap-1.5 border border-line-2 bg-base/40 px-2 py-0.5" data-knight-ammo>
            <span className="font-semibold text-ink-title">{visual.ammo.name}</span>
            {(has(visual.ammo.damage) || has(visual.ammo.penetration)) && (
              <span className="tabular-nums text-ink-muted">
                · {has(visual.ammo.damage) ? visual.ammo.damage : "—"}/
                <span className={has(visual.ammo.penetration) ? penetrationTone(visual.ammo.penetration) : undefined}>
                  {has(visual.ammo.penetration) ? visual.ammo.penetration : "—"}
                </span>
              </span>
            )}
          </span>
          {has(visual.ammo.priceRUB) && (
            <span className="tabular-nums text-ink-muted">
              {rub(visual.ammo.priceRUB)}
              {visual.ammo.source ? ` · ${visual.ammo.source}` : ""}
            </span>
          )}
        </div>
      )}
      {shownParts.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className={eyebrowClass}>
            Parts · {parts.length}
          </span>
          <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {shownParts.map((part, index) => (
              <li key={`${part.slot}-${index}`} className="flex min-w-0 items-center gap-2 border border-line/50 bg-base/30 px-1.5 py-1 transition-colors hover:border-line-2">
                <Thumb src={part.image} className="size-7" />
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate text-ink-strong" title={part.name}>
                    {part.name}
                  </span>
                  <span className="truncate text-3xs text-ink-faint">{part.slot}</span>
                </span>
                {(has(part.priceRUB) || part.source) && (
                  <span className="flex shrink-0 flex-col items-end leading-tight tabular-nums">
                    {has(part.priceRUB) && <span className="text-ink-soft">{rub(part.priceRUB)}</span>}
                    {part.source && <span className="text-3xs text-ink-faint">{part.source}</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {parts.length > shownParts.length && <span className="text-3xs text-ink-faint">+{parts.length - shownParts.length} more in the builder</span>}
        </div>
      )}
      {notices.length > 0 && (
        <ul className="flex flex-col gap-1 border border-amber-900/50 bg-amber-950/20 px-2.5 py-1.5 text-amber-200" aria-label="Build notes">
          {notices.slice(0, 4).map((notice) => (
            <li key={notice} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 size-3 shrink-0 text-amber-400" aria-hidden />
              <span>{notice}</span>
            </li>
          ))}
        </ul>
      )}
    </VisualCard>
  );
}

/** A weapon's base numbers, with ways to its page and its calibre's ammo chart. */
export function WeaponCard({ visual, snapshot }: { visual: KnightVisualWeapon; snapshot?: string | null }) {
  return (
    <VisualCard
      kind="weapon"
      leading={<Thumb src={visual.image} className="h-11 w-20" imgClassName="p-0.5" fallback={<Crosshair className="size-5 text-ink-faint" aria-hidden />} />}
      eyebrow={visual.shortName && visual.shortName !== visual.name ? `Weapon · ${visual.shortName}` : "Weapon"}
      title={
        <OutLink href={visual.url} className={nameLinkClass} arrow={false}>
          {visual.name}
        </OutLink>
      }
      subtitle={
        <span className="flex flex-wrap items-center gap-1.5">
          {visual.caliber && <Pill>{visual.caliber}</Pill>}
          {has(visual.fireRate) && <Pill>{visual.fireRate} RPM</Pill>}
          {has(visual.priceRUB) && <span className="tabular-nums text-ink-soft">{rub(visual.priceRUB)}</span>}
        </span>
      }
      actions={<SnapshotTag date={snapshot} />}
      footer={
        <>
          {visual.url && (
            <OutLink href={visual.url} className={headerLinkClass} arrow={false}>
              Weapon →
            </OutLink>
          )}
          {visual.ammoPageUrl && (
            <OutLink href={visual.ammoPageUrl} className={headerLinkClass} arrow={false}>
              {visual.caliber ? `${visual.caliber} ammo →` : "Ammo →"}
            </OutLink>
          )}
        </>
      }
    >
      {hasStats(visual) ? <StatBars stats={visual} /> : null}
    </VisualCard>
  );
}
