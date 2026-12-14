"use client";

import { useMemo, useState } from "react";
import type { KnightVisualAmmoChart, KnightVisualAmmoRound } from "@/app/lib/knight/api-types";
import { BallisticsChart, type BallisticsRound } from "@/app/components/reference/ballistics-chart";
import { ArmorEffectiveness, formatAmmoDamage, penetrationTone } from "@/app/components/reference/ammo-table";
import { cn } from "@/lib/utils";
import { OutLink, Pill, SnapshotTag, VisualCard, headerLinkClass, rub } from "./shared";

type ChartRound = BallisticsRound & { round: KnightVisualAmmoRound };

/** One round in a line: name, damage, penetration, the class 1–6 strip, and what it costs where. */
function RoundReadout({ round, label }: { round: KnightVisualAmmoRound; label: string }) {
  const projectiles = Math.max(1, round.projectiles || 1);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border border-line/60 bg-base/40 px-2.5 py-1.5" data-knight-round={round.name}>
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="text-4xs font-bold uppercase tracking-widest text-ink-faint">{label}</span>
        <strong className="truncate font-semibold text-ink-title">{round.name}</strong>
      </span>
      <span className="flex items-center gap-3 tabular-nums">
        <span className="text-ink-muted">
          Dmg <span className="font-semibold text-ink-strong">{formatAmmoDamage({ damage: round.damage, projectiles })}</span>
        </span>
        <span className="text-ink-muted">
          Pen <span className={cn("font-semibold", penetrationTone(round.penetration))}>{round.penetration}</span>
        </span>
        {typeof round.armorDamagePercent === "number" && (
          <span className="hidden text-ink-muted sm:inline">
            AD <span className="font-semibold text-ink-strong">{round.armorDamagePercent}%</span>
          </span>
        )}
      </span>
      {/* The shared strip's class digits, a size up on a phone: readable and easier to tell apart. */}
      <span className="contents max-sm:[&>span>span]:h-5 max-sm:[&>span>span]:min-w-5 max-sm:[&>span>span]:px-1 max-sm:[&>span>span]:text-xs">
        <ArmorEffectiveness penetration={round.penetration} />
      </span>
      <span className="ml-auto flex items-center gap-1.5 tabular-nums">
        {round.fleaBanned && <Pill tone="bad">Flea banned</Pill>}
        {typeof round.priceRUB === "number" ? (
          <span className="text-ink-soft">
            <span className="font-semibold text-ink-strong">{rub(round.priceRUB)}</span>
            {round.source ? <span className="text-ink-muted"> · {round.source}</span> : null}
          </span>
        ) : (
          <span className="text-ink-muted">Loot only</span>
        )}
      </span>
    </div>
  );
}

/** A calibre's rounds on the real penetration-vs-damage chart, with a readout of the round in focus. */
export function AmmoChartCard({ visual, snapshot }: { visual: KnightVisualAmmoChart; snapshot?: string | null }) {
  const [active, setActive] = useState<string | null>(null);
  const rounds = useMemo<ChartRound[]>(
    () =>
      [...visual.rounds]
        .filter((round) => Number.isFinite(round.damage) && Number.isFinite(round.penetration))
        .sort((a, b) => b.penetration - a.penetration || b.damage - a.damage)
        .map((round) => ({
          name: round.name,
          shortName: round.shortName || round.name,
          damage: round.damage,
          projectiles: Math.max(1, round.projectiles || 1),
          penetration: round.penetration,
          price: typeof round.priceRUB === "number" ? round.priceRUB : null,
          round,
        })),
    [visual.rounds]
  );
  const focus = (active && rounds.find((entry) => entry.name === active)) || null;
  const shown = focus ?? rounds[0];

  return (
    <VisualCard
      kind="ammo_chart"
      eyebrow={`Ballistics · ${rounds.length} round${rounds.length === 1 ? "" : "s"}`}
      title={`${visual.caliber} Ballistics`}
      subtitle={visual.weaponName ? `For the ${visual.weaponName}` : undefined}
      actions={
        <>
          <SnapshotTag date={snapshot} />
          {visual.url && (
            <OutLink href={visual.url} className={headerLinkClass} arrow={false}>
              Ammo chart →
            </OutLink>
          )}
        </>
      }
    >
      {rounds.length > 0 ? (
        <>
          <div className="-mx-1">
            <BallisticsChart rounds={rounds} activeName={active} onHover={setActive} compact />
          </div>
          {shown && <RoundReadout round={shown.round} label={focus ? "Round" : "Top pen"} />}
        </>
      ) : (
        <p className="text-ink-muted">No rounds to chart.</p>
      )}
    </VisualCard>
  );
}
