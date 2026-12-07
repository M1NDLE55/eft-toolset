/**
 * The query parameter that opens the Settings window at a section when a page loads. Settings has
 * no page of its own: its address is a page with the window open, the home page when there's no
 * other (the old /settings address forwards there).
 */
export const OPEN_SETTINGS_PARAM = "settings";

/** The home page with the Settings window open at `section`, plus any other query (such as `account`). */
export function settingsPath(section = "account", query: Record<string, string> = {}): string {
  return `/?${new URLSearchParams({ [OPEN_SETTINGS_PARAM]: section, ...query })}`;
}
