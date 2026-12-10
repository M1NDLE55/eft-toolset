import L from "leaflet";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestMarkers, type QuestTicks } from "@/app/components/briefing/quest-markers";
import { clearRaidSpots, MAX_SPOT_BRIEFINGS, RAID_SPOTS_STORE, setSpotDone, spotKey } from "@/app/lib/briefing/spot-store";
import { getMapCRS } from "@/app/lib/maps/coords";
import { getMapConfig } from "@/app/lib/maps/maps-config";
import type { QuestDetail, QuestObjective } from "@/app/lib/quests/types";
import { readStore } from "@/app/lib/storage/versioned-store";

beforeEach(() => window.localStorage.clear());

describe("ticked-off spots", () => {
  it("names a spot by its objective and where it is to the metre, floors apart", () => {
    expect(spotKey("obj1", { x: 12.4, z: -80.6, y: null })).toBe("obj1@12,-81");
    expect(spotKey("obj1", { x: 12.4, z: -80.6, y: 3.2 })).not.toBe(spotKey("obj1", { x: 12.4, z: -80.6, y: 6.9 }));
  });

  it("ticks a spot off and back on, per briefing", () => {
    setSpotDone("raid-draft", "obj1@1,2", true);
    setSpotDone("raid-draft", "obj1@3,4", true);
    setSpotDone("saved", "obj1@1,2", true);
    setSpotDone("raid-draft", "obj1@1,2", false);
    expect(readStore(RAID_SPOTS_STORE)).toEqual({ "raid-draft": ["obj1@3,4"], saved: ["obj1@1,2"] });
  });

  it("forgets a briefing's spots when its raid ends", () => {
    setSpotDone("raid-draft", "obj1@1,2", true);
    setSpotDone("saved", "obj1@1,2", true);
    clearRaidSpots("raid-draft");
    expect(readStore(RAID_SPOTS_STORE)).toEqual({ saved: ["obj1@1,2"] });
  });

  it("keeps the briefings ticked most recently", () => {
    for (let index = 0; index <= MAX_SPOT_BRIEFINGS; index++) setSpotDone(`plan${index}`, "obj@0,0", true);
    const plans = Object.keys(readStore(RAID_SPOTS_STORE));
    expect(plans).toHaveLength(MAX_SPOT_BRIEFINGS);
    expect(plans).not.toContain("plan0");
    expect(plans).toContain(`plan${MAX_SPOT_BRIEFINGS}`);
  });

  it("ignores what isn't a spot", () => {
    setSpotDone("raid-draft", "<script>", true);
    expect(readStore(RAID_SPOTS_STORE)).toEqual({});
  });
});

const objective = (id: string, spots: [number, number][]): QuestObjective => ({
  id,
  type: null,
  description: `Objective ${id}`,
  count: null,
  foundInRaid: false,
  optional: false,
  maps: ["customs"],
  items: [],
  alternatives: 0,
  questItem: null,
  requiredKeys: [],
  conditions: [],
  locations: spots.map(([x, z]) => ({ map: "customs", x, z, y: null, outline: [] })),
});

const detail = (objectives: QuestObjective[]) => ({ quest: { id: "q1", name: "Background Check" }, objectives }) as unknown as QuestDetail;

describe("quest markers", () => {
  const customs = getMapConfig("customs")!;
  let container: HTMLDivElement;
  let root: Root;
  let map: L.Map;

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
    container = document.createElement("div");
    document.body.append(container);
    map = L.map(container, { crs: getMapCRS(customs), minZoom: customs.minZoom, zoomAnimation: false }).setView([0, 0], customs.minZoom);
    root = createRoot(document.createElement("div"));
  });

  afterEach(() => {
    act(() => root.unmount());
    map.remove();
    container.remove();
    vi.unstubAllGlobals();
  });

  const ticks = (overrides: Partial<QuestTicks> = {}): QuestTicks => ({
    objectives: new Set(),
    spots: new Set(),
    ready: true,
    completedQuests: new Set(),
    setObjective: vi.fn(),
    setSpot: vi.fn(),
    ...overrides,
  });

  const draw = (details: QuestDetail[], value: QuestTicks) =>
    act(() =>
      root.render(<QuestMarkers map={map} details={details} colorOf={() => "#e2a852"} mapKey="customs" focus={null} focusKey={0} ticks={value} />)
    );

  const markers = () => Array.from(container.querySelectorAll<SVGPathElement>("path.leaflet-interactive"));

  function openPopup(index: number) {
    act(() => markers()[index].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return container.querySelector<HTMLElement>(".rp-quest-popup")!;
  }

  const buttons = (popup: HTMLElement) => Array.from(popup.querySelectorAll("button")).map((button) => button.textContent);

  it("offers to tick off one spot of an objective that has several, or the whole objective", () => {
    const value = ticks();
    draw([detail([objective("o1", [[0, 0], [300, 300]])])], value);
    expect(markers()).toHaveLength(2);
    expect(markers()[1].getAttribute("aria-label")).toBe("Background Check: Objective o1 (spot 2 of 2)");
    const popup = openPopup(1);
    expect(buttons(popup)).toEqual(["Tick off this spot", "Mark the objective done"]);
    act(() => popup.querySelector("button")!.click());
    expect(value.setSpot).toHaveBeenCalledWith(spotKey("o1", { x: 300, z: 300, y: null }), true);
  });

  it("only offers the whole objective when it has one place", () => {
    const value = ticks();
    draw([detail([objective("o1", [[0, 0]])])], value);
    const popup = openPopup(0);
    expect(buttons(popup)).toEqual(["Mark the objective done"]);
    act(() => popup.querySelector("button")!.click());
    expect(value.setObjective).toHaveBeenCalledWith("o1", true);
  });

  it("fades a ticked-off spot and says so, and offers to un-tick it", () => {
    draw([detail([objective("o1", [[0, 0], [300, 300]])])], ticks({ spots: new Set([spotKey("o1", { x: 0, z: 0, y: null })]) }));
    expect(markers()[0].getAttribute("aria-label")).toBe("Background Check: Objective o1 (spot 1 of 2) (ticked off)");
    expect(markers()[0].getAttribute("fill-opacity")).toBe("0");
    expect(markers()[1].getAttribute("fill-opacity")).toBe("0.6");
    expect(buttons(openPopup(0))).toEqual(["Un-tick this spot", "Mark the objective done"]);
  });

  it("shows every objective of a completed quest done, with nothing to un-tick one by one", () => {
    draw([detail([objective("o1", [[0, 0]])])], ticks({ objectives: new Set(["o1"]), completedQuests: new Set(["q1"]) }));
    expect(markers()[0].getAttribute("aria-label")).toBe("Background Check: Objective o1 (done)");
    const popup = openPopup(0);
    expect(buttons(popup)).toEqual([]);
    expect(popup.textContent).toContain("Done: the quest is marked complete.");
  });

  it("flashes every place of the objective its map button asked for, then settles back", async () => {
    const details = [detail([objective("o1", [[0, 0], [300, 300], [600, 0]]), objective("o2", [[900, 900]])])];
    const value = ticks();
    draw(details, value);
    act(() =>
      root.render(
        <QuestMarkers map={map} details={details} colorOf={() => "#e2a852"} mapKey="customs" focus={null} focusKey={0} ticks={value} pulse={{ objectiveId: "o1", key: 1 }} />
      )
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 1000)));
    expect(container.querySelectorAll(".rp-quest-burst")).toHaveLength(3);
    expect(markers().filter((marker) => marker.getAttribute("stroke-width") === "4")).toHaveLength(3);
    await act(() => new Promise((resolve) => setTimeout(resolve, 1500)));
    expect(container.querySelectorAll(".rp-quest-burst")).toHaveLength(0);
    expect(markers().filter((marker) => marker.getAttribute("stroke-width") === "4")).toHaveLength(0);
  });

  it("waits for the player's progress before ticking anything", () => {
    draw([detail([objective("o1", [[0, 0]])])], ticks({ ready: false }));
    expect(openPopup(0).querySelector("button")!.disabled).toBe(true);
  });
});
