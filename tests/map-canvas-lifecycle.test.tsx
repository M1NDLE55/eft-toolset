import type L from "leaflet";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapCanvas } from "@/app/components/maps/map-canvas";
import { QuestMarkers, type QuestTicks } from "@/app/components/briefing/quest-markers";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import type { MapConfig } from "@/app/lib/maps/types";
import type { QuestDetail } from "@/app/lib/quests/types";

const ticks: QuestTicks = {
  objectives: new Set(),
  spots: new Set(),
  ready: true,
  completedQuests: new Set(),
  setObjective: () => undefined,
  setSpot: () => undefined,
};

// One quest with a place on each of two maps, as a briefing's quest list can have.
const details = [
  {
    quest: { id: "q1", name: "Background Check" },
    objectives: [
      {
        id: "o1",
        description: "Find the stash",
        locations: [
          { map: "customs", x: 0, z: 0, y: null, outline: [] },
          { map: "woods", x: 10, z: 10, y: null, outline: [] },
        ],
      },
    ],
  },
] as unknown as QuestDetail[];

const colorOf = () => "#e2a852";

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe("map canvas lifecycle", () => {
  let host: HTMLDivElement;
  let root: Root;
  let errors: unknown[];
  /** For each render of the overlays, whether the map they were handed was still in use. */
  let handed: boolean[];

  beforeEach(() => {
    // The base map's image never arrives: only the map's own lifecycle is under test.
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
    host = document.createElement("div");
    document.body.append(host);
    errors = [];
    handed = [];
    root = createRoot(host, {
      onUncaughtError: (error) => errors.push(error),
      onCaughtError: (error) => errors.push(error),
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  // A map Leaflet has removed has no panes left: anything added to it throws.
  const live = (map: L.Map) => map.getPane("markerPane") !== undefined;

  const draw = (config: MapConfig) =>
    act(() =>
      root.render(
        <MapCanvas config={config} activeFloor={null} details={null} enabledLayers={[]}>
          {(map) => {
            handed.push(live(map));
            return <QuestMarkers map={map} details={details} colorOf={colorOf} mapKey={config.key} ticks={ticks} />;
          }}
        </MapCanvas>
      )
    );

  it("never hands its overlays a map it has removed when the page switches maps", () => {
    draw(getMapConfig("customs")!);
    expect(host.querySelectorAll(".rp-quest-pin-wrap")).toHaveLength(1);

    // The same page now shows another map: a raid started on another map in another tab, or a
    // link from one map's page to another's, without the page remounting.
    draw(getMapConfig("woods")!);

    expect(errors).toEqual([]);
    expect(handed.length).toBeGreaterThan(1);
    expect(handed.every(Boolean)).toBe(true);
    expect(host.querySelectorAll(".rp-quest-pin-wrap")).toHaveLength(1);
  });
});
