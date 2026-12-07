import type { StoreDefinition } from "@/app/lib/storage/versioned-store";

/**
 * The game's modes, as tarkov.dev names them: permanent PVP ("regular"), PVE, and seasonal PVP (a
 * separate PVP character that starts from zero each season, with its own economy and servers).
 */
export const GAME_MODES = ["regular", "pve", "pvp-season"] as const;

export type GameMode = (typeof GAME_MODES)[number];

export const MODE_LABEL: Record<GameMode, string> = { regular: "PVP", pve: "PVE", "pvp-season": "Seasonal" };

export const GAME_MODE_COOKIE = "eft-game-mode";

export function isGameMode(value: unknown): value is GameMode {
  return typeof value === "string" && (GAME_MODES as readonly string[]).includes(value);
}

export const GAME_MODE_STORE: StoreDefinition<GameMode> = {
  key: "eft-toolset:settings:game-mode",
  legacyKeys: ["eft-toolset:game-mode"],
  version: 1,
  defaultValue: () => "regular",
  validate: isGameMode,
};
