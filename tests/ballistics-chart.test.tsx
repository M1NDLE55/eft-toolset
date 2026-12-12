import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BallisticsChart, type BallisticsRound } from "@/app/components/reference/ballistics-chart";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A dense 5.56 cluster: M855 and MK 318 plot a few pixels apart, as do M995 and SSA AP.
const ROUNDS: BallisticsRound[] = [
  { name: "5.56x45mm SSA AP", shortName: "SSA AP", damage: 38, projectiles: 1, penetration: 57, price: null },
  { name: "5.56x45mm M995", shortName: "M995", damage: 42, projectiles: 1, penetration: 53, price: null },
  { name: "5.56x45mm M855A1", shortName: "M855A1", damage: 49, projectiles: 1, penetration: 44, price: 1200 },
  { name: "5.56x45mm MK 318 Mod 0 (SOST)", shortName: "MK 318", damage: 53, projectiles: 1, penetration: 33, price: 400 },
  { name: "5.56x45mm M855", shortName: "M855", damage: 54, projectiles: 1, penetration: 31, price: 300 },
];

let host: HTMLDivElement;
let root: Root;
let active: string | null = null;

function Harness() {
  const [name, setName] = useState<string | null>(null);
  return (
    <BallisticsChart
      rounds={ROUNDS}
      activeName={name}
      onHover={(next) => {
        active = next;
        setName(next);
      }}
    />
  );
}

/** Where a round sits on screen: the desktop viewBox drawn 1:1 at the top-left of the page. */
function pointOf(round: BallisticsRound) {
  const circle = [...host.querySelectorAll('g[role="button"]')]
    .find((point) => point.getAttribute("aria-label")?.startsWith(`${round.name}:`))!
    .querySelectorAll("circle");
  const dot = circle[circle.length - 1];
  return { x: Number(dot.getAttribute("cx")), y: Number(dot.getAttribute("cy")) };
}

function tap(x: number, y: number, pointerType = "touch") {
  const svg = host.querySelector("svg")!;
  act(() => {
    const down = new MouseEvent("pointerdown", { bubbles: true, clientX: x, clientY: y });
    Object.defineProperty(down, "pointerType", { value: pointerType });
    svg.dispatchEvent(down);
    svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y, detail: 1 }));
  });
}

describe("BallisticsChart taps", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    active = null;
    act(() => root.render(<Harness />));
    const svg = host.querySelector("svg")!;
    const [, , width, height] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("selects the tapped round on touch, and a second tap clears it", () => {
    const m855a1 = pointOf(ROUNDS[2]);
    tap(m855a1.x, m855a1.y);
    expect(active).toBe("5.56x45mm M855A1");
    tap(m855a1.x, m855a1.y);
    expect(active).toBeNull();
  });

  it("picks the nearest round in a tight cluster, not whichever target is on top", () => {
    const mk318 = pointOf(ROUNDS[3]);
    const m855 = pointOf(ROUNDS[4]);
    tap(mk318.x - 1, mk318.y);
    expect(active).toBe("5.56x45mm MK 318 Mod 0 (SOST)");
    tap(m855.x + 1, m855.y + 1);
    expect(active).toBe("5.56x45mm M855");
    const ssa = pointOf(ROUNDS[0]);
    tap(ssa.x - 2, ssa.y - 2);
    expect(active).toBe("5.56x45mm SSA AP");
  });

  it("clears the selection on a tap in empty plot space", () => {
    const m995 = pointOf(ROUNDS[1]);
    tap(m995.x, m995.y);
    expect(active).toBe("5.56x45mm M995");
    tap(m995.x + 200, m995.y + 150);
    expect(active).toBeNull();
  });

  it("keeps a hovered round selected when the mouse clicks it", () => {
    const m855a1 = pointOf(ROUNDS[2]);
    tap(m855a1.x, m855a1.y, "mouse");
    tap(m855a1.x, m855a1.y, "mouse");
    expect(active).toBe("5.56x45mm M855A1");
  });
});
