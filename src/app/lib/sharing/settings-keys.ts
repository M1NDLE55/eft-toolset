/**
 * Settings that sync between a user's devices, one row per key (§6.1). Preferences take the newest
 * change; quest progress, which is real work, reports a clash when two devices disagree. The browser
 * spreads each game mode's progress over several `quest-progress:<mode>-<bucket>` keys and settles
 * clashes by keeping every tick (account-sync/settings-merge.ts).
 */
export const SYNCED_PREFERENCES = [
  "settings:home-layout",
  "settings:item-views",
  "settings:style",
  "settings:palette",
  "settings:comfort",
  "settings:background",
  "settings:width",
  "gun-builder:price-sources",
  "gun-builder:view",
  "raid-planner:toolbar",
  "raid-planner:layers",
  "scouted-items",
] as const;

/**
 * Keys that used to sync and no longer do. The server still accepts them so a tab still running an
 * older version doesn't fail, but nothing reads them. Content size became Comfort (settings:comfort).
 */
const RETIRED_PREFERENCES = ["settings:content-scale"];

const QUEST_PROGRESS = /^quest-progress:[A-Za-z0-9_-]{1,64}$/;

export function isSettingKey(key: unknown): key is string {
  return typeof key === "string" && ((SYNCED_PREFERENCES as readonly string[]).includes(key) || RETIRED_PREFERENCES.includes(key) || QUEST_PROGRESS.test(key));
}

/** Keys where a clash is reported rather than settled by the newest change. */
export function isConflictingSettingKey(key: string) {
  return QUEST_PROGRESS.test(key);
}
