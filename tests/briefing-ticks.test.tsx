import L from "leaflet";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestMarkers, type QuestPulse, type QuestTicks } from "@/app/components/briefing/quest-markers";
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
    vi.useRealTimers();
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

  const colorOf = () => "#e2a852";
  const draw = (details: QuestDetail[], value: QuestTicks, pulse?: QuestPulse) =>
    act(() => root.render(<QuestMarkers map={map} details={details} colorOf={colorOf} mapKey="customs" ticks={value} pulse={pulse} />));

  const markers = () => Array.from(container.querySelectorAll<HTMLElement>(".rp-quest-pin-wrap"));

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

  it("checks a ticked-off spot and says so, and offers to un-tick it", () => {
    draw([detail([objective("o1", [[0, 0], [300, 300]])])], ticks({ spots: new Set([spotKey("o1", { x: 0, z: 0, y: null })]) }));
    expect(markers()[0].getAttribute("aria-label")).toBe("Background Check: Objective o1 (spot 1 of 2) (ticked off)");
    expect(markers()[0].textContent).toBe("✓");
    expect(markers()[1].textContent).toBe("1");
    expect(buttons(openPopup(0))).toEqual(["Un-tick this spot", "Mark the objective done"]);
  });

  it("shows every objective of a completed quest done, with nothing to un-tick one by one", () => {
    draw([detail([objective("o1", [[0, 0]])])], ticks({ objectives: new Set(["o1"]), completedQuests: new Set(["q1"]) }));
    expect(markers()[0].getAttribute("aria-label")).toBe("Background Check: Objective o1 (done)");
    const popup = openPopup(0);
    expect(buttons(popup)).toEqual([]);
    expect(popup.textContent).toContain("Done: the quest is marked complete.");
  });

  it("groups repeated locations and lets each objective be ticked independently", () => {
    const details = [detail([objective("o1", [[0, 0], [0, 0]]), objective("o2", [[0, 0], [0, 0]])])];
    const value = ticks();
    draw(details, value, { objectiveId: "o2" });
    map.fire("moveend");
    expect(markers()).toHaveLength(1);
    expect(markers()[0].classList.contains("rp-quest-burst")).toBe(true);
    expect(markers()[0].getAttribute("aria-label")).toBe("Background Check: 2 objectives");
    const popup = openPopup(0);
    const sections = popup.querySelectorAll("section");
    expect(Array.from(sections, (section) => section.querySelector("p")!.textContent)).toEqual(["1. Objective o1", "2. Objective o2"]);
    act(() => sections[1].querySelectorAll("button")[1].click());
    expect(value.setObjective).toHaveBeenCalledWith("o2", true);
    draw(details, ticks({ objectives: new Set(["o1"]) }));
    expect(markers()[0].textContent).not.toBe("✓");
    draw(details, ticks({ objectives: new Set(["o1", "o2"]) }));
    expect(markers()[0].textContent).toBe("✓");
  });

  it("separates nearby but distinct spots and keeps their objective numbers", () => {
    draw([detail([objective("o1", [[0, 0]]), objective("o2", [[5, 0]])])], ticks());
    expect(markers().map((marker) => marker.textContent)).toEqual(["1", "2"]);
    const positions = markers().map((marker) => L.DomUtil.getPosition(marker));
    expect(positions[0].distanceTo(positions[1])).toBeGreaterThanOrEqual(26);
    map.fire("zoomend");
    expect(markers().map((marker) => L.DomUtil.getPosition(marker))).toEqual(positions);
  });

  it("pulses only the requested objective or quest, then clears the pulse without dimming other pins", () => {
    vi.useFakeTimers();
    vi.spyOn(map, "flyToBounds").mockReturnValue(map);
    const other = detail([objective("o3", [[900, 900]])]);
    other.quest.id = "q2";
    const details = [detail([objective("o1", [[0, 0], [300, 300]]), objective("o2", [[600, 0]])]), other];
    const value = ticks();
    const pulsing = () => markers().map((marker) => marker.classList.contains("rp-quest-burst"));
    draw(details, value, { objectiveId: "o1" });
    expect(pulsing()).toEqual([false, false, false, false]);
    map.fire("moveend");
    expect(pulsing()).toEqual([true, true, false, false]);
    draw(details, value, { questId: "q1" });
    map.fire("moveend");
    expect(pulsing()).toEqual([true, true, true, false]);
    expect(markers()[3].querySelector<HTMLElement>(".rp-quest-pin")!.style.opacity).toBe("");
    vi.advanceTimersByTime(1000);
    expect(pulsing()).toEqual([false, false, false, false]);
  });

  it("waits for the player's progress before ticking anything", () => {
    draw([detail([objective("o1", [[0, 0]])])], ticks({ ready: false }));
    expect(openPopup(0).querySelector("button")!.disabled).toBe(true);
  });
});
