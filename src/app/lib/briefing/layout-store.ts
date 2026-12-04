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
