"use client";

import { useMemo, useState } from "react";
import Image from "@/app/lib/navigation/image";
import { Button } from "@/components/ui/button";
import { PAGE_TEXT, SECTION_HEADING } from "@/app/components/global/page-header";
import { blockersOf, formatPoints, pointsTotal, type PersonalModifier, type SeasonModifier } from "@/app/lib/season/season";
import { cn } from "@/lib/utils";

const UNNAMED = "Unnamed modifier";

const nameOf = (modifier: SeasonModifier | undefined) => modifier?.name ?? UNNAMED;

export function ModifierIcon({ modifier, className }: { modifier: SeasonModifier; className?: string }) {
  return (
    <span className={cn("size-10 shrink-0 bg-well", className)}>
      {modifier.image && <Image src={modifier.image} alt="" width={40} height={40} className="size-10 object-contain" />}
    </span>
  );
}

export function ModifierText({ modifier, points, className }: { modifier: SeasonModifier; points?: React.ReactNode; className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-1 flex-col gap-1", className)}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold text-ink-strong">{nameOf(modifier)}</span>
        {points}
      </span>
      {modifier.description.length > 0 ? (
        modifier.description.map((line, index) => (
          <span key={index} className="text-xs leading-relaxed text-ink-mid">
            {line}
          </span>
        ))
      ) : (
        <span className="text-xs text-ink-muted">No description in English yet.</span>
      )}
    </span>
  );
}

/** Pick personal modifiers and see their points add up; ones a pick rules out can't be picked. */
export function ModifierPicker({ modifiers }: { modifiers: PersonalModifier[] }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const byId = useMemo(() => new Map(modifiers.map((modifier) => [modifier.id, modifier])), [modifiers]);
  const groups = useMemo(() => {
    const sorted = [...modifiers].sort(
      (a, b) => Math.abs(b.points ?? 0) - Math.abs(a.points ?? 0) || nameOf(a).localeCompare(nameOf(b))
    );
    return [
      { id: "negative", title: "Negative: give points", modifiers: sorted.filter((modifier) => (modifier.points ?? 0) > 0) },
      { id: "positive", title: "Positive: cost points", modifiers: sorted.filter((modifier) => (modifier.points ?? 0) <= 0) },
    ].filter((group) => group.modifiers.length > 0);
  }, [modifiers]);

  const total = pointsTotal(modifiers, picked);
  const toggle = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const names = (ids: string[]) => ids.map((id) => nameOf(byId.get(id))).join(", ");

  return (
    <section aria-labelledby="personal-modifiers" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <h2 id="personal-modifiers" className={SECTION_HEADING}>
          Personal modifiers
        </h2>
        <p className={PAGE_TEXT}>
          Optional, and chosen when you create the character. Negative modifiers give points and positive ones cost them; your balance must be
          zero or higher. Tick modifiers to try a combination.
        </p>
      </div>

      <div className="sticky top-0 z-10 flex min-h-14 items-center justify-between gap-3 border border-line-2 bg-raised px-3 py-2">
        <p role="status" className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="text-3xs font-bold uppercase tracking-widest text-ink-low">Balance</span>
          <strong className={cn("text-xl font-black tabular-nums", total < 0 ? "text-red-400" : "text-ink-title")}>{formatPoints(total)}</strong>
          <span className="text-xs text-ink-mid">
            {picked.size === 0 ? "None picked" : `${picked.size} picked`}
            {total < 0 && `, ${-total} more ${total === -1 ? "point" : "points"} needed`}
          </span>
        </p>
        <Button type="button" variant="outline" size="sm" disabled={picked.size === 0} onClick={() => setPicked(new Set())}>
          Clear
        </Button>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {groups.map((group) => (
          <fieldset key={group.id} className="min-w-0">
            <legend className="pb-2 text-2xs font-bold uppercase tracking-widest text-ink-body">{group.title}</legend>
            <ul className="divide-y divide-line border border-line bg-panel">
              {group.modifiers.map((modifier) => {
                const blockers = picked.has(modifier.id) ? [] : blockersOf(modifier, picked);
                const blocked = blockers.length > 0;
                return (
                  <li key={modifier.id}>
                    <label
                      className={cn(
                        "flex gap-3 p-3 transition-colors has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent",
                        blocked ? "cursor-not-allowed" : "cursor-pointer hover:bg-raised",
                        picked.has(modifier.id) && "bg-accent-wash"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={picked.has(modifier.id)}
                        disabled={blocked}
                        onChange={() => toggle(modifier.id)}
                        className="mt-3 size-4 shrink-0 accent-accent outline-none"
                      />
                      <span className="flex min-w-0 flex-1 gap-3">
                        <ModifierIcon modifier={modifier} className={blocked ? "opacity-50" : undefined} />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <ModifierText
                            modifier={modifier}
                            className={blocked ? "opacity-50" : undefined}
                            points={
                              <span className="shrink-0 text-sm font-bold tabular-nums text-ink-title">
                                {modifier.points === null ? "Points unknown" : formatPoints(modifier.points)}
                              </span>
                            }
                          />
                          {blocked ? (
                            <span className="text-xs font-semibold text-ink-strong">Blocked by {names(blockers)}</span>
                          ) : (
                            modifier.excludes.length > 0 && (
                              <span className="text-xs text-ink-muted">Can&apos;t be combined with {names(modifier.excludes)}</span>
                            )
                          )}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
    </section>
  );
}
