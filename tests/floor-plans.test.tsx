import { existsSync } from "node:fs";
import { join } from "node:path";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuestList, QuestSummary } from "@/app/lib/quests/types";

vi.mock("@/app/lib/navigation/link", () => ({
  default: ({ href, prefetch: _prefetch, children, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props} href={String(href)}>
      {children}
    </a>
  ),
}));
vi.mock("@/app/lib/navigation/image", () => ({ default: ({ fill: _fill, alt, ...props }: ComponentProps<"img"> & { fill?: boolean }) => <img alt={alt} {...props} /> }));
vi.mock("@/components/game-mode/context", () => ({ useGameMode: () => ({ gameMode: "regular" }) }));
vi.mock("@/app/lib/maps/prefetch", () => ({ prefetchMap: () => undefined }));
vi.mock("@/components/game-mode/use-server-mode-sync", () => ({ useServerModeSync: () => ({ switching: false, current: "regular" }) }));
vi.mock("@/components/game-mode/server-mode-note", () => ({ ServerQuestModeNote: () => null }));
vi.mock("@/components/game-mode/use-public-pathname", () => ({ usePublicPathname: () => "/" }));

function quest(id: string, maps: string[]): QuestSummary {
  return {
    id,
    name: id,
    slug: id,
    trader: "Prapor",
    minPlayerLevel: 1,
    faction: null,
    kappaRequired: false,
    lightkeeperRequired: false,
    maps,
    requires: [],
    traderLevels: [],
    failedBy: [],
    prestige: null,
    experience: 0,
    needs: [],
    keys: [],
    objectives: [],
    optionalObjectives: [],
    image: null,
  };
}

const list: QuestList = {
  traders: ["Prapor"],
  maps: {
    customs: { key: "customs", name: "Customs", page: "customs" },
    "end-of-the-line": { key: "end-of-the-line", name: "End of the Line", page: null },
  },
  items: {},
  quests: [quest("work-smarter", ["customs", "end-of-the-line"]), quest("customs-only", ["customs"])],
};

describe("End of the Line's floor plan", () => {
  it("is one entry on the undrawn list, with alt text, credit and both sizes", async () => {
    const { floorPlanMaps, getFloorPlanMap, getUndrawnMap } = await import("@/app/lib/maps/undrawn");
    expect(floorPlanMaps.map((map) => map.key)).toEqual(["end-of-the-line"]);
    const plan = getFloorPlanMap("end-of-the-line")?.floorPlan;
    expect(plan).toBe(getUndrawnMap("end-of-the-line")?.floorPlan);
    expect(plan?.alt).toMatch(/floor plan/i);
    expect(plan?.filePage).toBe("https://escapefromtarkov.fandom.com/wiki/File:End_of_the_Line_Ingame_Map.png");
    expect(plan?.preview.width).toBeLessThan(plan?.full.width ?? 0);
    expect(getFloorPlanMap("customs")).toBeUndefined();
  });

  it("is served from our own static files, not the wiki", async () => {
    const { floorPlanMaps } = await import("@/app/lib/maps/undrawn");
    for (const { floorPlan } of floorPlanMaps) {
      for (const { src } of [floorPlan.preview, floorPlan.full]) {
        expect(src).toMatch(/^\/floor-plans\/[\w-]+\.webp$/);
        expect(existsSync(join(process.cwd(), "public", src)), src).toBe(true);
      }
    }
  });

  it("shows the note and credit, and opens full size with a zoom", async () => {
    const { getFloorPlanMap } = await import("@/app/lib/maps/undrawn");
    const { FloorPlanFigure } = await import("@/app/components/maps/floor-plan");
    const plan = getFloorPlanMap("end-of-the-line")!.floorPlan;
    const html = renderToStaticMarkup(<FloorPlanFigure plan={plan} mapName="End of the Line" />);
    expect(html).toContain("Temporary floor plan. This is the in-game picture, not an interactive map, and it may not show the whole map.");
    expect(html).toContain("We&#x27;ll replace it when an interactive map is released.");
    expect(html).toMatch(/Game image by Battlestate Games, via the <a [^>]*href="https:\/\/escapefromtarkov\.fandom\.com\/wiki\/File:End_of_the_Line_Ingame_Map\.png"/);
    expect(html).not.toMatch(/CC BY|licen[cs]e/i);
    // Works without scripts: the picture links to the full-size file.
    expect(html).toMatch(/<a href="\/floor-plans\/end-of-the-line\.webp"/);
    expect(html).toContain('src="/floor-plans/end-of-the-line-1024.webp"');
    expect(html).not.toContain('src="/floor-plans/end-of-the-line.webp"');

    const container = document.createElement("div");
    document.body.append(container);
    const root: Root = createRoot(container);
    await act(async () => root.render(<FloorPlanFigure plan={plan} mapName="End of the Line" />));
    await act(async () => container.querySelector<HTMLAnchorElement>('a[aria-label^="Open"]')!.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("img")?.getAttribute("src")).toBe("/floor-plans/end-of-the-line.webp");
    const zoom = [...dialog.querySelectorAll("button")].find((button) => button.textContent === "Full size")!;
    await act(async () => zoom.click());
    expect(zoom.getAttribute("aria-pressed")).toBe("true");
    expect(zoom.textContent).toBe("Fit to screen");
    await act(async () => root.unmount());
    container.remove();
  });

  it("is offered in Raid Briefing's map picker, after the drawn maps", async () => {
    const { MapPicker } = await import("@/app/components/maps/map-picker");
    const html = renderToStaticMarkup(<MapPicker selected={null} available={new Map([["end-of-the-line", 1]])} onPick={() => undefined} />);
    expect(html).toContain("End of the Line");
    expect(html).toContain("Floor plan only · 1 quest available");
    expect(html.indexOf("End of the Line")).toBeGreaterThan(html.indexOf("Customs"));
  });

  it("counts its available quests for the picker", async () => {
    const { questSummary } = await import("@/app/lib/quests/summary");
    const { byMap } = questSummary(list, { level: null, completed: [], faction: null } as never);
    expect(byMap.get("end-of-the-line")).toBe(1);
    expect(byMap.get("customs")).toBe(2);
  });
});

describe("its quest page", () => {
  afterEach(() => vi.doUnmock("@/app/quests/load"));

  async function load(mapKey: string) {
    vi.doMock("@/app/quests/load", () => ({ loadQuestList: async () => ({ gameMode: "regular", list, renderedAt: 0 }) }));
    vi.doMock("@/app/lib/reference/keys", () => ({ getKeyCounts: async () => [{ key: "customs" }] }));
    const { loadMapQuestsPage } = await import("@/app/briefing/map-quests.server");
    return loadMapQuestsPage("regular", mapKey);
  }

  it("shows the floor plan and its quests, with no way into a briefing", async () => {
    const data = await load("end-of-the-line");
    expect(data.floorPlan?.full.src).toBe("/floor-plans/end-of-the-line.webp");
    expect(data.quests.map((entry) => entry.id)).toEqual(["work-smarter"]);
    expect(data.metadata.description).toContain("in-game floor plan");
    const { MapQuestsPage } = await import("@/app/briefing/map-quests-page");
    const html = renderToStaticMarkup(<MapQuestsPage data={data} />);
    expect(html).toContain("Temporary floor plan.");
    expect(html).toContain("End of the Line has no drawn map yet, so a raid can&#x27;t be started on it here");
    expect(html).toContain("work-smarter");
    expect(html).not.toMatch(/href="\/briefing\?/);
    expect(html).not.toContain("Plan raid");
    expect(html).toContain("Can I brief a raid on End of the Line?");
  });

  it("leaves other maps' pages as they were", async () => {
    const data = await load("customs");
    expect("floorPlan" in data).toBe(false);
    expect(data.metadata.description).toContain("Pick yours and plan the raid");
    const { MapQuestsPage } = await import("@/app/briefing/map-quests-page");
    const html = renderToStaticMarkup(<MapQuestsPage data={data} />);
    expect(html).not.toMatch(/floor plan/i);
    expect(html).toContain("Plan a Customs raid");
    expect(html).toMatch(/href="\/briefing\?map=customs&amp;quest=work-smarter"/);
    expect(html).toContain("How do I plan a Customs raid around my quests?");
  });

  it("is a 404 for a map that's neither drawn nor has a floor plan", async () => {
    await expect(load("nowhere")).rejects.toBeTruthy();
  });
});

describe("once tarkov.dev draws the map", () => {
  afterEach(() => {
    vi.doUnmock("@/app/lib/maps/maps-config");
    vi.resetModules();
  });

  it("drops the floor plan everywhere by itself", async () => {
    vi.resetModules();
    vi.doMock("@/app/lib/maps/maps-config", async (importOriginal) => {
      const original = await importOriginal<typeof import("@/app/lib/maps/maps-config")>();
      const drawn = { ...original.mapConfigs[0], key: "end-of-the-line", name: "End of the Line" };
      return {
        ...original,
        mapConfigs: [...original.mapConfigs, drawn],
        getMapConfig: (key: string) => (key === "end-of-the-line" ? drawn : original.getMapConfig(key)),
      };
    });
    const { floorPlanMaps, getFloorPlanMap, getUndrawnMap } = await import("@/app/lib/maps/undrawn");
    expect(floorPlanMaps).toEqual([]);
    expect(getFloorPlanMap("end-of-the-line")).toBeUndefined();
    expect(getUndrawnMap("end-of-the-line")).toBeUndefined();
    const { MapPicker } = await import("@/app/components/maps/map-picker");
    const html = renderToStaticMarkup(<MapPicker selected={null} onPick={() => undefined} />);
    expect(html).not.toContain("Floor plan only");
    const { CreditsPage } = await import("@/app/credits/credits-page");
    expect(renderToStaticMarkup(<CreditsPage />)).not.toContain("floor plan");
  });
});
