import { useSyncExternalStore } from "react";

/** The sections of Settings, in the order its navigation lists them. Each id is also its /settings#id address. */
export const SETTINGS_SECTIONS = [
  { id: "account", title: "Account" },
  { id: "appearance", title: "Appearance" },
  { id: "home-screen", title: "Home screen" },
  { id: "ai-assistants", title: "AI assistants" },
  { id: "data", title: "Your data" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "appearance";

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
