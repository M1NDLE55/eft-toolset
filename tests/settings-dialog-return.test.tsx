import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/game-mode/use-public-pathname", () => ({ usePublicPathname: () => window.location.pathname }));
vi.mock("@/app/components/settings/settings-sections", () => ({
  SettingsNav: () => null,
  SettingsSectionBody: ({ id }: { id: string }) => <p>section {id}</p>,
  sectionTitle: (id: string) => id,
}));

const { SettingsDialog } = await import("@/app/components/settings/settings-dialog");
const { closeSettings, settingsOpen } = await import("@/app/lib/settings/settings-dialog");

describe("the Settings window from the address", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    closeSettings();
  });

  it("opens at the section ?settings= names and drops it, keeping the sign-in notice for the section", () => {
    window.history.replaceState(null, "", "/ammo?sort=pen&settings=account&account=signed-in");
    act(() => root.render(<SettingsDialog />));
    expect(settingsOpen()).toBe(true);
    expect(document.body.textContent).toContain("section account");
    expect(`${window.location.pathname}${window.location.search}`).toBe("/ammo?sort=pen&account=signed-in");
  });

  it("stays closed without it", () => {
    window.history.replaceState(null, "", "/ammo");
    act(() => root.render(<SettingsDialog />));
    expect(settingsOpen()).toBe(false);
  });

  it("opens at the section an old /settings#section address carried through its redirect", () => {
    window.history.replaceState(null, "", "/?settings=account#appearance");
    act(() => root.render(<SettingsDialog />));
    expect(settingsOpen()).toBe(true);
    expect(document.body.textContent).toContain("section appearance");
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/");
  });
});
