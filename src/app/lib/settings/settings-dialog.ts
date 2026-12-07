import { useSyncExternalStore } from "react";
import { OPEN_SETTINGS_PARAM } from "@/app/lib/settings/settings-path";

export { OPEN_SETTINGS_PARAM };

/** The sections of Settings, in the order its navigation lists them. Each id is also its ?settings=id address. */
export const SETTINGS_SECTIONS = [
  { id: "account", title: "Account" },
  { id: "appearance", title: "Appearance" },
  { id: "home-screen", title: "Home screen" },
  { id: "data", title: "Your data" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "account";

export function settingsSection(value: string | null | undefined): SettingsSectionId | null {
  return SETTINGS_SECTIONS.find((section) => section.id === value)?.id ?? null;
}

type DialogState = { open: boolean; section: SettingsSectionId };

let state: DialogState = { open: false, section: DEFAULT_SETTINGS_SECTION };
const listeners = new Set<() => void>();
const CLOSED: DialogState = { open: false, section: DEFAULT_SETTINGS_SECTION };

function set(next: DialogState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Opens the Settings window over the page, at a section (or where it was last left). */
export function openSettings(section?: SettingsSectionId) {
  set({ open: true, section: section ?? state.section });
}

/** Whether the Settings window is open now, for code outside React. */
export function settingsOpen() {
  return state.open;
}

/**
 * The current page with the Settings window to open at `section`, as a sign-in return path, so a
 * sign-in started from the window comes back to it.
 */
export function pageWithSettings(section: SettingsSectionId): string {
  if (typeof window === "undefined") return `/?${OPEN_SETTINGS_PARAM}=${section}`;
  const url = new URL(window.location.href);
  url.searchParams.delete("account");
  url.searchParams.set(OPEN_SETTINGS_PARAM, section);
  return `${url.pathname}${url.search}`;
}

export function closeSettings() {
  if (state.open) set({ ...state, open: false });
}

export function showSettingsSection(section: SettingsSectionId) {
  set({ ...state, section });
}

export function useSettingsDialog(): DialogState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => CLOSED
  );
}
