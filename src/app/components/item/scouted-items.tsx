"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { itemHref } from "@/app/lib/item-links";
import { useHydrated } from "@/app/lib/storage/use-store";
import {
  clearScoutedItems,
  setScoutedCollapsed,
  useScoutedCollapsed,
  useScoutedItems,
  type ScoutedItem,
} from "@/app/lib/scouted-items/store";

function ScoutedLink({ item, compact = false }: { item: ScoutedItem; compact?: boolean }) {
  return (
    <Link
      href={itemHref(item)}
      className={
        compact
          ? "flex min-w-0 items-center gap-2 border border-line bg-panel p-2 transition-colors hover:border-accent"
          : "group flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-raised"
      }
    >
      {item.gridImageLink ? (
        <Image src={item.gridImageLink} alt="" width={28} height={28} className="h-7 w-7 shrink-0 object-contain" />
      ) : (
        <span className="h-7 w-7 shrink-0 bg-raised-2" />
      )}
      <span className="truncate text-xs text-ink-soft transition-colors group-hover:text-ink-strong">{item.name}</span>
    </Link>
  );
}

export function RecentItems() {
  const items = useScoutedItems();
  const hydrated = useHydrated();
  if (!hydrated || items.length === 0) return null;
  return (
    <section aria-labelledby="recent-items" className="flex flex-col gap-2 lg:hidden">
      <h2 id="recent-items" className="text-3xs font-bold uppercase tracking-widest text-accent">
        Recently viewed
      </h2>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.slice(0, 8).map((item) => (
          <ScoutedLink key={item.name} item={item} compact />
        ))}
      </div>
    </section>
  );
}

export default function ScoutedSidebar() {
  const items = useScoutedItems();
  const collapsed = useScoutedCollapsed();
  const hydrated = useHydrated();
  const [storageError, setStorageError] = useState("");

  const toggleCollapsed = () => {
    try {
      setScoutedCollapsed(!collapsed);
      setStorageError("");
    } catch (reason) {
      setStorageError(reason instanceof Error ? reason.message : "Could not save sidebar settings.");
    }
  };

  if (!hydrated) return <div className="w-56 shrink-0 self-stretch border-r border-line bg-base" />;

  if (collapsed) {
    return (
      <aside aria-label="Recently viewed items" className="shrink-0 self-stretch border-r border-line bg-base">
        <div className="sticky top-0 p-2">
          <button
            type="button"
            onClick={toggleCollapsed}
            className="flex h-9 w-9 items-center justify-center text-ink-low transition-colors hover:text-ink"
            aria-label="Expand recently viewed items"
            title="Expand sidebar"
          >
            <PanelLeftOpen className="recents-toggle-icon h-4 w-4" />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside aria-label="Recently viewed items" className="w-56 shrink-0 self-stretch border-r border-line bg-base">
      <div className="sticky top-0 flex flex-col">
        <div className="flex items-center justify-between border-b border-line px-3 py-2">
          <h2 className="text-3xs font-semibold uppercase tracking-widest text-accent">Recently viewed</h2>
          <div className="flex items-center">
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => clearScoutedItems()}
                className="px-2 py-2 text-3xs uppercase tracking-widest text-ink-low hover:text-ink"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={toggleCollapsed}
              className="flex h-9 w-9 items-center justify-center text-ink-low transition-colors hover:text-ink"
              aria-label="Collapse recently viewed items"
              title="Collapse sidebar"
            >
              <PanelLeftClose className="recents-toggle-icon h-4 w-4" />
            </button>
          </div>
        </div>
        {storageError && <p role="alert" className="px-3 pt-2 text-3xs text-red-300">{storageError}</p>}
        <div className="flex max-h-[calc(100dvh-8rem)] flex-col overflow-y-auto py-1">
          {items.length === 0 ? (
            <p className="px-3 py-4 text-2xs text-ink-muted">Items you open will appear here.</p>
          ) : (
            items.map((item) => <ScoutedLink key={item.name} item={item} />)
          )}
        </div>
      </div>
    </aside>
  );
}
