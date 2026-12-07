import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountSection } from "@/app/components/settings/account-section";
import { safeReturnPath } from "@/app/lib/sharing/return-path";

async function waitFor(check: () => boolean) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (check()) return;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  throw new Error("Timed out waiting for the account section.");
}

function respondWith(body: unknown, status = 200) {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(body, { status }));
}

describe("settings account section", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.history.replaceState(null, "", "/");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("offers one sign-in, back to the page with Settings open, when signed out", async () => {
    respondWith({ configured: true, user: null });
    act(() => root.render(<AccountSection />));
    await waitFor(() => host.textContent?.includes("not signed in") ?? false);
    const links = [...host.querySelectorAll("a")].map((link) => [link.textContent?.trim(), link.getAttribute("href")]);
    expect(links).toEqual([["Sign in or create account", "/auth/sign-in?return=%2F%3Fsettings%3Daccount&placement=settings"]]);
    expect(host.textContent).toContain("on every device");
    expect(host.textContent).not.toMatch(/lose|clear|delete/i);
  });

  it("from the Settings window, signs in back to the page with the window to open again", async () => {
    window.history.replaceState(null, "", "/ammo/556x45mm?sort=pen&account=error");
    respondWith({ configured: true, user: null });
    act(() => root.render(<AccountSection />));
    await waitFor(() => host.textContent?.includes("not signed in") ?? false);
    const href = host.querySelector("a")?.getAttribute("href") ?? "";
    const back = new URL(href, "https://example.test").searchParams.get("return");
    expect(back).toBe("/ammo/556x45mm?sort=pen&settings=account");
    expect(safeReturnPath(back)).toBe(back);
  });

  it("keeps the sign-in notice for a later mount when the first goes before the account loads", async () => {
    window.history.replaceState(null, "", "/ammo?account=signed-in");
    const user = { email: "player@example.com", name: "Tarkov Player", createdAt: "2026-01-02T03:04:05.000Z" };
    // A fresh response per mount: a body can only be read once.
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ configured: true, user }));
    act(() => root.render(<AccountSection />));
    act(() => root.unmount());
    expect(window.location.search).toBe("");
    root = createRoot(host);
    act(() => root.render(<AccountSection />));
    await waitFor(() => host.textContent?.includes("You're signed in.") ?? false);
    // Shown once: another mount after that has nothing to say.
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<AccountSection />));
    await waitFor(() => host.textContent?.includes("player@example.com") ?? false);
    expect(host.textContent).not.toContain("You're signed in.");
  });

  it("shows the account with sign-out and delete when signed in", async () => {
    respondWith({ configured: true, user: { email: "player@example.com", name: "Tarkov Player", createdAt: "2026-01-02T03:04:05.000Z" } });
    act(() => root.render(<AccountSection />));
    await waitFor(() => host.textContent?.includes("player@example.com") ?? false);
    expect(host.textContent).toContain("Tarkov Player");
    expect(host.textContent).toContain("Member since");
    const buttons = [...host.querySelectorAll("button")].map((button) => button.textContent?.trim());
    expect(buttons).toEqual(["Sign out", "Delete account"]);
  });

  it("says when accounts are off, and shows the notice the sign-in routes leave behind", async () => {
    window.history.replaceState(null, "", "/?account=error#top");
    respondWith({ configured: false, user: null });
    act(() => root.render(<AccountSection />));
    await waitFor(() => host.textContent?.includes("aren't set up") ?? false);
    expect(host.querySelector("[role=alert]")?.textContent).toBe("Sign-in didn't finish. Try again.");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#top");
  });
});
