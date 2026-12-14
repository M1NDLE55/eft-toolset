"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import { WEAPON_CLASSES, type WeaponClass } from "@/app/lib/builds/weapon-classes";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { plural } from "@/app/lib/seo/format";
import {
  FilterEmptyState,
  FilterPill,
  FilterResetButton,
  FilterSearchInput,
  ItemIconTile,
} from "@/app/components/reference/guide-primitives";

export function BestBuildsHubClient({ weapons }: { weapons: BestBuildWeapon[] }) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [selectedClass, setSelectedClass] = useState<WeaponClass | "">("");
  const [selectedCaliber, setSelectedCaliber] = useState("");

  const calibers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const weapon of weapons) {
      if (weapon.caliber) counts.set(weapon.caliber, (counts.get(weapon.caliber) ?? 0) + 1);
    }
    return Array.from(counts, ([name, count]) => ({ name, count })).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name)
    );
  }, [weapons]);

  const classCounts = useMemo(() => {
    const counts = new Map<WeaponClass, number>();
    for (const weapon of weapons) {
      counts.set(weapon.weaponClass, (counts.get(weapon.weaponClass) ?? 0) + 1);
    }
    return WEAPON_CLASSES.map((entry) => ({ name: entry.name, count: counts.get(entry.name) ?? 0 })).filter(
      (entry) => entry.count > 0
    );
  }, [weapons]);

  const phrase = deferredQuery.trim().toLowerCase();
  const hasFilters = Boolean(phrase || selectedClass || selectedCaliber);

  const filtered = useMemo(() => {
    return weapons.filter((weapon) => {
      if (selectedClass && weapon.weaponClass !== selectedClass) return false;
      if (selectedCaliber && weapon.caliber !== selectedCaliber) return false;
      if (!phrase) return true;
      return (
        weapon.shortName.toLowerCase().includes(phrase) ||
        weapon.name.toLowerCase().includes(phrase) ||
        (weapon.caliber?.toLowerCase().includes(phrase) ?? false) ||
        weapon.weaponClass.toLowerCase().includes(phrase)
      );
    });
  }, [weapons, selectedClass, selectedCaliber, phrase]);

  const groups = useMemo(
    () =>
      WEAPON_CLASSES.map((entry) => ({
        name: entry.name,
        weapons: filtered
          .filter((weapon) => weapon.weaponClass === entry.name)
          .sort((a, b) => a.shortName.localeCompare(b.shortName)),
      })).filter((group) => group.weapons.length > 0),
    [filtered]
  );

  function clearFilters() {
    setQuery("");
    setSelectedClass("");
    setSelectedCaliber("");
  }

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      {/* Search & filter bar: on phones it sticks to the top, edge to edge, while the weapons scroll under it */}
      <div className="flex flex-col gap-2.5 border border-line bg-panel p-3 max-sm:sticky max-sm:top-0 max-sm:z-20 max-sm:-mx-4 max-sm:border-x-0 max-sm:border-t-0 max-sm:bg-panel/95 max-sm:px-4 max-sm:py-2.5 max-sm:backdrop-blur sm:gap-3 sm:p-4">
        <div className="flex gap-2 sm:items-center">
          <FilterSearchInput
            value={query}
            onChange={setQuery}
            label="Search weapons by name or calibre"
            placeholder="Search weapons…"
            className="block min-w-0 flex-1"
          />
          <select
            aria-label="Filter by calibre"
            value={selectedCaliber}
            onChange={(event) => setSelectedCaliber(event.target.value)}
            className="h-10 w-30 shrink-0 border border-line-2 bg-base px-2 text-sm max-sm:text-xs text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent sm:w-56 sm:px-2.5"
          >
            <option value="">All calibres ({calibers.length})</option>
            {calibers.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.name} ({entry.count})
              </option>
            ))}
          </select>
        </div>

        {/* Weapon class filter pills: horizontal scroll on mobile (fading at the right edge so the cut reads as
            "more this way"), wrapped on sm+ */}
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto scrollbar-none max-sm:-mr-4 max-sm:pr-10 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] sm:flex-wrap sm:overflow-visible">
          <FilterPill active={selectedClass === ""} onClick={() => setSelectedClass("")} className="whitespace-nowrap max-sm:h-9">
            All · {weapons.length}
          </FilterPill>
          {classCounts.map((entry) => {
            const active = selectedClass === entry.name;
            return (
              <FilterPill
                key={entry.name}
                active={active}
                onClick={() => setSelectedClass(active ? "" : entry.name)}
                className="whitespace-nowrap max-sm:h-9"
              >
                {entry.name} <span className="text-ink-muted">· {entry.count}</span>
              </FilterPill>
            );
          })}
          {hasFilters && <FilterResetButton onClick={clearFilters} className="ml-auto shrink-0 whitespace-nowrap" />}
        </div>
      </div>

      {/* Count readout */}
      {hasFilters && (
        <p className="text-xs text-ink-muted">
          Showing <strong className="font-semibold text-ink-strong">{plural(filtered.length, "weapon")}</strong>
          {selectedClass && ` in ${selectedClass}`}
          {selectedCaliber && ` chambered in ${selectedCaliber}`}
        </p>
      )}

      {/* Results */}
      {groups.length === 0 ? (
        <FilterEmptyState message="No weapons match these filters." onClear={clearFilters} />
      ) : (
        groups.map((group) => (
          <section key={group.name} aria-labelledby={`class-${group.name}`} className="flex scroll-mt-32 flex-col gap-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id={`class-${group.name}`} className={SECTION_HEADING}>
                {group.name} <span className="text-ink-dim">· {group.weapons.length}</span>
              </h2>
            </div>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {group.weapons.map((weapon) => (
                <li key={weapon.id}>
                  <Link
                    href={`/gun-builder/best/${weapon.slug}`}
                    className="group flex items-center gap-3 border border-line bg-panel p-2.5 transition-colors hover:border-accent hover:bg-accent-deep focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <ItemIconTile
                      src={weapon.gridImageLink}
                      width={80}
                      height={44}
                      className="h-11 w-20"
                      imageClassName="max-h-10 p-0.5"
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-semibold text-ink-strong group-hover:text-ink-title">
                        {weapon.shortName}
                      </span>
                      <span className="truncate text-xs text-ink-low">
                        {weapon.caliber ?? weapon.name}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
