import { readStore, writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { useStore } from "@/app/lib/storage/use-store";

/**
 * How the raid workspace lays out on a wide screen: the map beside the open tab ("split"), or one
 * tab at a time ("tabs"). Narrow screens always show one tab at a time.
 */
export type RaidLayout = "split" | "tabs";

export const RAID_LAYOUT_STORE: StoreDefinition<RaidLayout> = {
  key: "eft-toolset:raid-layout",
  version: 1,
  defaultValue: () => "split",
  validate: (value): value is RaidLayout => value === "split" || value === "tabs",
};

export function useRaidLayout(): RaidLayout {
  return useStore(RAID_LAYOUT_STORE);
}

export function writeRaidLayout(layout: RaidLayout) {
  if (readStore(RAID_LAYOUT_STORE) !== layout) writeStore(RAID_LAYOUT_STORE, layout);
}

/**
 * The quest panel's width in split view, in CSS pixels, as the viewer last dragged it; null for
 * the default. The page keeps the map at least a usable width whatever is stored here.
 */
export const RAID_PANEL_WIDTH_STORE: StoreDefinition<number | null> = {
  key: "eft-toolset:raid-panel-width",
  version: 1,
  defaultValue: () => null,
  validate: (value): value is number | null => value === null || (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 10000),
};

export function useRaidPanelWidth(): number | null {
  return useStore(RAID_PANEL_WIDTH_STORE);
}

export function writeRaidPanelWidth(width: number | null) {
  const next = width === null ? null : Math.round(width);
  if (readStore(RAID_PANEL_WIDTH_STORE) !== next) writeStore(RAID_PANEL_WIDTH_STORE, next);
}
