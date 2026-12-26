import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UntarCountdown } from "@/app/components/home/untar-countdown";
import { BACK_BY, BACK_FROM, BANNER_ENDS, INSTALL_STARTED, clockParts, launchStatus } from "@/app/lib/season/untar-control";

describe("launchStatus", () => {
  it("counts down to the earliest the servers can be back, then to the end of the planned maintenance", () => {
    expect(launchStatus(INSTALL_STARTED - 1000)).toMatchObject({ phase: "installing", progress: 0 });
    expect(launchStatus((INSTALL_STARTED + BACK_FROM) / 2)).toMatchObject({ phase: "installing", progress: 0.5 });
    expect(launchStatus(BACK_FROM)).toMatchObject({ phase: "window", remaining: BACK_BY - BACK_FROM });
    expect(launchStatus(BACK_BY).phase).toBe("due");
    expect(launchStatus(BANNER_ENDS).phase).toBe("ended");
  });

  it("splits the time left into hours, minutes and seconds", () => {
    expect(clockParts(2 * 3_600_000 + 5 * 60_000 + 9_000)).toEqual(["02", "05", "09"]);
    expect(clockParts(-1)).toEqual(["00", "00", "00"]);
  });
});

describe("UntarCountdown", () => {
  let host: HTMLDivElement;
  let root: Root | undefined;
  const recoverable = vi.fn();

  /** Renders the HTML at one time and hydrates it at another, as a cached page is. */
  function open(renderedAt: number, openedAt: number) {
    vi.setSystemTime(renderedAt);
    host.innerHTML = renderToString(<UntarCountdown />);
    vi.setSystemTime(openedAt);
    act(() => {
      root = hydrateRoot(host, <UntarCountdown />, { onRecoverableError: recoverable });
    });
  }

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    recoverable.mockClear();
    window.localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    act(() => root?.unmount());
    host.remove();
    vi.useRealTimers();
  });

  const clock = () => [...host.querySelectorAll("[role=timer] .tabular-nums")].map((cell) => cell.textContent).join(":");

  it("ticks, and moves on when the servers can be back", () => {
    open(BACK_FROM - 60_000, BACK_FROM - 2000);
    expect(clock()).toBe("00:00:02");
    act(() => vi.advanceTimersByTime(1000));
    expect(clock()).toBe("00:00:01");
    act(() => vi.advanceTimersByTime(1000));
    expect(clock()).toBe("02:00:00");
    expect(host.textContent).toContain("any minute");
    expect(recoverable).not.toHaveBeenCalled();
  });

  it("has no clock once the planned maintenance is over", () => {
    open(BACK_BY, BACK_BY);
    expect(host.querySelector("[role=timer]")).toBeNull();
    expect(host.textContent).toContain("Planned maintenance is over");
  });

  it("is removed after the end, from HTML cached before it too", () => {
    open(BANNER_ENDS - 1000, BANNER_ENDS);
    expect(host.innerHTML).toBe("");
    expect(recoverable).not.toHaveBeenCalled();
  });

  /** Runs the banner's inline script as the parser would; innerHTML doesn't. */
  function parse(at: number) {
    vi.setSystemTime(at);
    host.innerHTML = renderToString(<UntarCountdown />);
    const inline = host.querySelector("script")!;
    new Function("document", inline.textContent!)({ currentScript: inline });
    return host.querySelector("section")!;
  }

  it("stays dismissed on the next visit, hidden before hydration", () => {
    open(BACK_FROM - 60_000, BACK_FROM - 60_000);
    act(() => host.querySelector<HTMLButtonElement>("button[title=Dismiss]")!.click());
    expect(host.innerHTML).toBe("");
    act(() => root?.unmount());

    expect(parse(BACK_FROM - 30_000).hidden).toBe(true);
    act(() => {
      root = hydrateRoot(host, <UntarCountdown />, { onRecoverableError: recoverable });
    });
    expect(host.innerHTML).toBe("");
    expect(recoverable).not.toHaveBeenCalled();
  });

  it("is hidden before hydration only when dismissed or over", () => {
    expect(parse(BACK_FROM).hidden).toBe(false);
    expect(parse(BANNER_ENDS).hidden).toBe(true);
  });
});
