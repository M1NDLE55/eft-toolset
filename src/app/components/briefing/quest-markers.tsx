"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type { QuestDetail, QuestObjective } from "@/app/lib/quests/types";
import { mapPageKey } from "@/app/lib/quests/maps";
import { spotKey } from "@/app/lib/briefing/spot-store";
import { placeBoxes } from "@/app/lib/maps/layers";
import { gameToLatLng } from "@/app/lib/maps/coords";
import { makeLayerAccessible } from "@/app/lib/maps/leaflet-accessibility";

/** One colour per quest in a briefing, in its order; distinct from the drawing colours' sand. */
export const QUEST_COLORS = ["#e2a852", "#78b6d2", "#9bc878", "#d46b6b", "#c58ad6", "#5fd1c1"] as const;

export function questColor(index: number) {
  return QUEST_COLORS[index % QUEST_COLORS.length];
}

/** Each click creates a new request, even when showing the same location again. */
export type QuestPulse = { questId: string } | { objectiveId: string };

/** What the map can tick off: whole objectives (the player's progress) and single spots (this raid's). */
export interface QuestTicks {
  /** Objectives done, every objective of a completed quest included. */
  objectives: ReadonlySet<string>;
  /** Spots ticked off this raid, by `spotKey`. */
  spots: ReadonlySet<string>;
  /** False until the player's progress has loaded: the buttons wait for it. */
  ready: boolean;
  /** Quests marked complete: their objectives can't be un-ticked one by one. */
  completedQuests: ReadonlySet<string>;
  setObjective: (objectiveId: string, done: boolean) => void;
  setSpot: (key: string, done: boolean) => void;
}

interface ObjectiveEntry {
  objective: QuestObjective;
  number: number;
  spots: Map<string, number>;
  totalSpots: number;
  zones: L.Polygon[];
}

interface Site {
  center: L.LatLng;
  entries: Map<string, ObjectiveEntry>;
}

/** Group a quest's co-located objectives independently of map zoom. */
export function QuestMarkers({
  map,
  details,
  colorOf,
  mapKey,
  ticks,
  pulse = null,
}: {
  map: L.Map;
  details: readonly QuestDetail[];
  colorOf: (questId: string) => string;
  mapKey: string;
  ticks: QuestTicks;
  pulse?: QuestPulse | null;
}) {
  const drawn = useRef<DrawnPlace[]>([]);

  useEffect(() => {
    const group = L.layerGroup();
    const places: DrawnPlace[] = [];
    drawn.current = places;
    for (const detail of details) {
      const color = colorOf(detail.quest.id);
      const sites: Site[] = [];
      detail.objectives.forEach((objective, objectiveIndex) => {
        const uniqueSpots = new Map<string, number>();
        for (const location of objective.locations) {
          const id = location.map + ":" + spotKey(objective.id, location);
          if (!uniqueSpots.has(id)) uniqueSpots.set(id, uniqueSpots.size + 1);
        }
        objective.locations.forEach((location) => {
          if (mapPageKey(location.map) !== mapKey) return;
          const center = L.latLng(gameToLatLng({ x: location.x, z: location.z }));
          // Game coordinates are metres. Small variations in stash positions share a pin.
          let site = sites.find((other) => Math.hypot(other.center.lng - location.x, other.center.lat - location.z) <= 2);
          if (!site) {
            site = { center, entries: new Map() };
            sites.push(site);
          }
          let entry = site.entries.get(objective.id);
          if (!entry) {
            entry = { objective, number: objectiveIndex + 1, spots: new Map(), totalSpots: uniqueSpots.size, zones: [] };
            site.entries.set(objective.id, entry);
          }
          const key = spotKey(objective.id, location);
          entry.spots.set(key, uniqueSpots.get(location.map + ":" + key)!);
          const done = ticks.objectives.has(objective.id) || ticks.spots.has(key);
          if (location.outline.length >= 3) {
            const zone = L.polygon(
              location.outline.map(([x, z]) => gameToLatLng({ x, z })),
              {
                color,
                weight: 2,
                opacity: done ? 0.45 : 1,
                fillOpacity: done ? 0 : 0.18,
                dashArray: done ? "2 5" : "4 3",
                interactive: false,
              }
            ).addTo(group);
            entry.zones.push(zone);
          }
        });
      });
      for (const { center, entries } of sites) {
        const objectives = [...entries.values()];
        const done = objectives.every(({ objective, spots }) =>
          ticks.objectives.has(objective.id) || [...spots.keys()].every((key) => ticks.spots.has(key))
        );
        const icon = pinIcon(objectives.length > 1 ? null : objectives[0].number, color, done);
        const pin = L.marker(center, { icon, riseOnHover: true, keyboard: true });
        const popup = sitePopup(detail, objectives, ticks);
        const label = objectives.length > 1 ? `${objectives.length} objectives` : description(objectives[0]);
        const state = done ? (objectives.every(({ objective }) => ticks.objectives.has(objective.id)) ? " (done)" : " (ticked off)") : "";
        bindLabel(pin, `${detail.quest.name}: ${label}${state}`, popup);
        pin.addTo(group);
        places.push({ questId: detail.quest.id, entries, center, pin });
      }
    }
    group.addTo(map);
    const leaders = L.layerGroup().addTo(group);
    const layout = () => spacePins(map, places, leaders);
    layout();
    map.on("zoomend", layout);
    return () => {
      map.off("zoomend", layout);
      group.remove();
    };
  }, [map, details, colorOf, mapKey, ticks]);

  useEffect(() => {
    if (!pulse) return;
    const places = drawn.current.filter((place) =>
      "questId" in pulse ? place.questId === pulse.questId : place.entries.has(pulse.objectiveId)
    );
    if (places.length === 0) return;
    const bounds = L.latLngBounds(places.map(({ center }) => center));
    for (const { entries } of places) {
      for (const [id, entry] of entries) {
        if ("objectiveId" in pulse && id !== pulse.objectiveId) continue;
        for (const zone of entry.zones) bounds.extend(zone.getBounds());
      }
    }
    const maxZoom = Math.max(map.getZoom(), map.getMinZoom() + 2);
    let started = false;
    let cleanup = () => {};
    const start = () => {
      if (started) return;
      started = true;
      cleanup = burst(places);
    };
    // Flash once the map has arrived, or straight away when it was already there.
    map.once("moveend", start);
    map.flyToBounds(bounds, { padding: [64, 64], maxZoom, duration: 0.6 });
    const fallback = window.setTimeout(start, 900);
    return () => {
      map.off("moveend", start);
      window.clearTimeout(fallback);
      cleanup();
    };
  }, [map, pulse]);

  return null;
}

interface DrawnPlace extends Site {
  questId: string;
  pin: L.Marker;
}

const PIN_SIZE = 26;

/** Space overlapping pins in screen pixels, keeping their true coordinates for locating and zooming. */
function spacePins(map: L.Map, places: DrawnPlace[], leaders: L.LayerGroup) {
  leaders.clearLayers();
  const points = places.map(({ center }) => map.latLngToLayerPoint(center));
  const boxes = points.map(({ x, y }) => ({ left: x, top: y, right: x + PIN_SIZE, bottom: y + PIN_SIZE }));
  placeBoxes(boxes).forEach(({ dx, dy }, index) => {
    const { pin, center } = places[index];
    if (dx === 0 && dy === 0) {
      pin.setLatLng(center);
      return;
    }
    const offset = map.layerPointToLatLng(points[index].add([dx, dy]));
    pin.setLatLng(offset);
    L.polyline([center, offset], { color: "#fff", weight: 2, interactive: false }).addTo(leaders);
  });
}

function burst(places: readonly DrawnPlace[]) {
  const pins = places.map(({ pin }) => pin.getElement());
  for (const pin of pins) pin?.classList.add("rp-quest-burst");
  const end = () => {
    window.clearTimeout(timer);
    for (const pin of pins) pin?.classList.remove("rp-quest-burst");
  };
  const timer = window.setTimeout(end, 1000);
  return end;
}

function description({ objective, spots, totalSpots }: ObjectiveEntry) {
  const where = spots.size === 1 && totalSpots > 1
    ? ` (spot ${spots.values().next().value} of ${totalSpots})`
    : "";
  return (objective.description || "Objective") + where;
}

function sitePopup(detail: QuestDetail, entries: ObjectiveEntry[], ticks: QuestTicks) {
  const popup = document.createElement("div");
  popup.className = "rp-popup rp-quest-popup";
  const title = document.createElement("p");
  title.className = "rp-popup-title";
  title.textContent = detail.quest.name;
  popup.append(title);
  for (const entry of entries) {
    const section = document.createElement("section");
    const text = document.createElement("p");
    text.textContent = (entries.length > 1 ? `${entry.number}. ` : "") + description(entry);
    section.append(text);
    popup.append(section);
    if (!ticks.completedQuests.has(detail.quest.id)) addActions(section, entry, ticks);
  }
  if (ticks.completedQuests.has(detail.quest.id)) {
    const note = document.createElement("p");
    note.className = "rp-quest-popup-note";
    note.textContent = "Done: the quest is marked complete.";
    popup.append(note);
  }
  return popup;
}

function addActions(section: HTMLElement, { objective, spots }: ObjectiveEntry, ticks: QuestTicks) {
  const button = (label: string, pressed: boolean, onClick: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "rp-quest-popup-action";
    element.setAttribute("aria-pressed", String(pressed));
    element.disabled = !ticks.ready;
    element.textContent = label;
    // Leaflet would take the click as one on the map.
    L.DomEvent.disableClickPropagation(element);
    element.addEventListener("click", onClick);
    section.append(element);
  };
  const done = ticks.objectives.has(objective.id);
  if (objective.locations.length > 1 && !done) {
    for (const [key, index] of spots) {
      const checked = ticks.spots.has(key);
      const label = spots.size > 1 ? `spot ${index}` : "this spot";
      button(`${checked ? "Un-tick" : "Tick off"} ${label}`, checked, () => ticks.setSpot(key, !checked));
    }
  }
  button(done ? "Objective done: un-mark" : "Mark the objective done", done, () => ticks.setObjective(objective.id, !done));
}

function bindLabel(layer: L.Layer, text: string, popup: HTMLElement) {
  const content = document.createElement("span");
  content.textContent = text;
  layer.bindTooltip(content, { direction: "top", offset: [0, -14] });
  layer.bindPopup(popup, { closeButton: false, offset: [0, -6] });
  // The tooltip would sit on top of the popup it opened.
  layer.on("popupopen", () => (layer as L.Marker).closeTooltip());
  makeLayerAccessible(layer, text);
}

function pinIcon(number: number | null, color: string, done: boolean) {
  const pin = document.createElement("span");
  pin.className = done ? "rp-quest-pin rp-quest-pin-done" : "rp-quest-pin";
  pin.style.setProperty("--quest", color);
  if (number === null && !done) {
    pin.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg>';
  } else {
    pin.textContent = done ? "✓" : String(number);
  }
  return L.divIcon({ className: "rp-quest-pin-wrap", html: pin, iconSize: [PIN_SIZE, PIN_SIZE] });
}
