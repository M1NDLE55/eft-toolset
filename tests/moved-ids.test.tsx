import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MOVED_IDS, MOVED_IDS_KEY, movedPath, readMovedIds, recordMoves, withMoves } from "@/app/lib/account-sync/moved-ids";

const replace = vi.fn();
let mode: "account" | "signed-out" = "account";

vi.mock("@/app/lib/navigation/hooks", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/app/lib/navigation/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/app/lib/account-sync/account-session", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAccountMode: () => mode,
}));

const { MovedOrMissing } = await import("@/app/components/account/moved-or-missing");

describe("the moved-id map", () => {
  beforeEach(() => localStorage.clear());

  it("maps old browser ids to account pages", () => {
    recordMoves([
      { kind: "build", from: "local-build", to: "rec_build" },
      { kind: "plan", from: "local-plan", to: "plan_123" },
    ]);
    const ids = readMovedIds();
    expect(movedPath(ids, "build", "local-build")).toBe("/gun-builder/rec_build");
    expect(movedPath(ids, "plan", "local-plan")).toBe("/raid-planner/p/plan_123");
    expect(movedPath(ids, "plan", "local-build")).toBeNull();
    expect(movedPath(ids, "build", "constructor")).toBeNull();
  });

  it("keeps the newest moves only", () => {
    const moves = Array.from({ length: MAX_MOVED_IDS + 5 }, (_, index) => ({ kind: "build" as const, from: `b${index}`, to: `r${index}` }));
    const ids = withMoves({ build: {}, plan: {} }, moves);
    expect(Object.keys(ids.build)).toHaveLength(MAX_MOVED_IDS);
    expect(ids.build.b0).toBeUndefined();
    expect(ids.build[`b${MAX_MOVED_IDS + 4}`]).toBe(`r${MAX_MOVED_IDS + 4}`);
  });

  it("reads nothing from storage that doesn't look right, and never throws", () => {
    localStorage.setItem(MOVED_IDS_KEY, "{bad");
    expect(readMovedIds()).toEqual({ build: {}, plan: {} });
    localStorage.setItem(MOVED_IDS_KEY, JSON.stringify({ build: { a: 1 }, plan: {} }));
    expect(readMovedIds()).toEqual({ build: {}, plan: {} });
    const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    expect(() => recordMoves([{ kind: "plan", from: "a", to: "b" }], full)).not.toThrow();
  });
});

describe("an old build or plan page", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    replace.mockReset();
    mode = "account";
    host = document.createElement("div");
    root = createRoot(host);
  });

  afterEach(() => act(() => root.unmount()));

  it("goes on to the account's copy once the move recorded it", () => {
    act(() => root.render(<MovedOrMissing kind="plan" id="local-plan" />));
    expect(host.textContent).toContain("Plan not found");
    expect(replace).not.toHaveBeenCalled();
    // The move finishes while the page is open.
    act(() => recordMoves([{ kind: "plan", from: "local-plan", to: "plan_123" }]));
    expect(replace).toHaveBeenCalledWith("/raid-planner/p/plan_123");
  });

  it("keeps a build's sub-page", () => {
    recordMoves([{ kind: "build", from: "local-build", to: "rec_build" }]);
    act(() => root.render(<MovedOrMissing kind="build" id="local-build" suffix="/list" />));
    expect(replace).toHaveBeenCalledWith("/gun-builder/rec_build/list");
  });

  it("doesn't redirect while signed out", () => {
    mode = "signed-out";
    recordMoves([{ kind: "build", from: "local-build", to: "rec_build" }]);
    act(() => root.render(<MovedOrMissing kind="build" id="local-build" />));
    expect(replace).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Build not found");
  });

  it("offers the move for a build still in this browser", () => {
    localStorage.setItem(
      "eft-toolset:gun-builds",
      JSON.stringify({ version: 2, data: [{ id: "local-build", name: "Mine", weaponId: "5447a9cd4bdc2dbd208b4567", root: { itemId: "5447a9cd4bdc2dbd208b4567", slots: {} }, createdAt: 1, updatedAt: 1 }] })
    );
    act(() => root.render(<MovedOrMissing kind="build" id="local-build" />));
    expect(host.textContent).toContain("not in your account yet");
    expect(host.textContent).toContain("Move to your account");
  });
});
