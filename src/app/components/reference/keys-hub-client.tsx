"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { KeyRound, Map as MapIcon } from "lucide-react";
import Link from "@/app/lib/navigation/link";
import type { KeyCount } from "@/app/lib/reference/keys";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import { MapCardBody, mapCardClass } from "@/app/components/maps/map-card";
import { SECTION_HEADING } from "@/app/components/global/page-header";
import { plural } from "@/app/lib/seo/format";
import { FilterSearchInput, ItemNameLink } from "./guide-primitives";

interface IndexedKey {
  name: string;
  slug: string | null;
  maps: { key: string; name: string; locks: number }[];
}

export function KeysHubClient({ counts }: { counts: KeyCount[] }) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  const totalKeys = useMemo(() => {
    const unique = new Set<string>();
    for (const map of counts) {
      if (map.keyList) {
        for (const key of map.keyList) unique.add(key.name);
      }
    }
    return unique.size || counts.reduce((sum, map) => sum + map.keys, 0);
  }, [counts]);

  const allKeys = useMemo<IndexedKey[]>(() => {
    const byName = new Map<string, IndexedKey>();
    for (const map of counts) {
      for (const entry of map.keyList ?? []) {
        const existing = byName.get(entry.name);
        if (existing) {
          existing.maps.push({ key: map.key, name: map.name, locks: entry.locks });
        } else {
          byName.set(entry.name, {
            name: entry.name,
            slug: entry.slug,
            maps: [{ key: map.key, name: map.name, locks: entry.locks }],
          });
        }
      }
    }
    return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [counts]);

  const phrase = deferredQuery.trim().toLowerCase();

  const matchingKeys = useMemo(() => {
    if (!phrase) return [];
    return allKeys
      .filter(
        (key) =>
          key.name.toLowerCase().includes(phrase) ||
          key.maps.some((map) => map.name.toLowerCase().includes(phrase))
      )
      .slice(0, 40);
  }, [allKeys, phrase]);

  const matchingMaps = useMemo(() => {
    if (!phrase) return counts;
    return counts.filter(
      (map) =>
        map.name.toLowerCase().includes(phrase) ||
        (map.keyList?.some((key) => key.name.toLowerCase().includes(phrase)) ?? false)
    );
  }, [counts, phrase]);

  // On a phone the root is `contents` and the Keys hub (src/app/keys/keys-hub.tsx) orders its parts
  // between its own: the search and its matches straight under the title, the maps after the intro.
  return (
    <div className="flex flex-col gap-6 max-sm:contents">
      {/* Cross-map key finder */}
      <div className="flex flex-col gap-3 border border-line bg-panel p-3 max-sm:order-2 sm:p-4">
        <FilterSearchInput
          size="touch"
          value={query}
          onChange={setQuery}
          label="Search any Tarkov key or map"
          placeholder="Search keys or maps"
        />
        <p className="text-xs text-ink-muted">
          Search {totalKeys} keys and keycards by name or map.
        </p>
      </div>

      {/* Matching keys across all maps */}
      {phrase && (
        <section aria-labelledby="matching-keys" className="flex flex-col gap-2.5 max-sm:order-2">
          <div className="flex items-baseline justify-between gap-2 max-sm:items-center">
            <h2 id="matching-keys" className={SECTION_HEADING}>
              Matching keys · {matchingKeys.length}
              {matchingKeys.length === 40 && "+"}
            </h2>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="text-3xs font-bold uppercase tracking-widest text-accent-hi underline-offset-2 hover:underline max-sm:-my-2 max-sm:min-h-10 max-sm:px-2"
            >
              Clear search
            </button>
          </div>
          {matchingKeys.length === 0 ? (
            <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
              No keys match &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y divide-raised-2 border border-line bg-panel">
              {matchingKeys.map((key) => (
                // On a phone the whole row opens the key (its name's link stretches over it); the map links sit above.
                <li
                  key={key.name}
                  className="relative flex flex-col gap-2 px-3 py-2.5 max-sm:has-[a:active]:bg-raised sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <KeyRound className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                    <ItemNameLink
                      name={key.name}
                      slug={key.slug}
                      className="truncate text-sm font-medium text-ink-strong"
                      linkClassName="underline-offset-2 hover:text-ink-title hover:underline max-sm:after:absolute max-sm:after:inset-0"
                    />
                  </div>
                  <div className="relative z-10 flex flex-wrap items-center gap-1.5 max-sm:self-start">
                    {key.maps.map((map) => (
                      <Link
                        key={map.key}
                        href={`/keys/${map.key}`}
                        className="inline-flex items-center gap-1 border border-line-2 bg-base px-2 py-1 text-2xs font-bold uppercase tracking-wider max-sm:min-h-9 max-sm:px-2.5 text-ink-soft transition-colors hover:border-accent hover:text-ink-title"
                      >
                        <span>{map.name}</span>
                        {map.locks > 1 && <span className="text-ink-low">({map.locks})</span>}
                      </Link>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Maps directory */}
      <section aria-labelledby="keys-by-map" className="flex flex-col gap-3 max-sm:order-5">
        <h2 id="keys-by-map" className={SECTION_HEADING}>
          {phrase ? `Maps with matching keys · ${matchingMaps.length}` : `Pick a map · ${counts.length}`}
        </h2>
        {matchingMaps.length === 0 ? (
          <p className="border border-dashed border-line-2 p-6 text-center text-sm text-ink-muted">
            No maps match &ldquo;{query.trim()}&rdquo;.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {matchingMaps.map((map) => {
              const config = getMapConfig(map.key);
              const details = (
                <>
                  {plural(map.keys, "key")}
                  {map.locks && map.locks > map.keys ? ` · ${map.locks} locks` : ""}
                  {map.powerLocks && map.powerLocks > 0 ? ` · ${map.powerLocks} power` : ""}
                </>
              );
              return (
                <li key={map.key} className="flex flex-col border border-line bg-panel">
                  <Link href={`/keys/${map.key}`} className={mapCardClass}>
                    {config ? <MapCardBody config={config}>{details}</MapCardBody> : <>{map.name} · {details}</>}
                  </Link>
                  <Link
                    href={`/maps/${map.key}`}
                    aria-label={`Open interactive ${map.name} map`}
                    className="flex min-h-10 items-center gap-2 px-3 text-xs text-accent-hi hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <MapIcon className="size-4" aria-hidden /> Open map
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
