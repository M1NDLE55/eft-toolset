"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type { QuestDetail, QuestObjectiveLocation } from "@/app/lib/quests/types";
import { mapPageKey } from "@/app/lib/quests/maps";
import { spotKey } from "@/app/lib/briefing/spot-store";
import { gameToLatLng } from "@/app/lib/maps/coords";
import { makeLayerAccessible } from "@/app/lib/maps/leaflet-accessibility";

/** One colour per quest in a briefing, in its order; distinct from the drawing colours' sand. */
export const QUEST_COLORS = ["#e2a852", "#78b6d2", "#9bc878", "#d46b6b", "#c58ad6", "#5fd1c1"] as const;

export function questColor(index: number) {
  return QUEST_COLORS[index % QUEST_COLORS.length];
}

export interface QuestPlace {
  questId: string;
  questName: string;
  objective: string;
  location: QuestObjectiveLocation;
}

/** Where a briefing's quests point on this map: every objective location, with its quest. */
export function questPlaces(details: readonly QuestDetail[], mapKey: string): QuestPlace[] {
  return details.flatMap((detail) =>
    detail.objectives.flatMap((objective) =>
      objective.locations
        .filter((location) => mapPageKey(location.map) === mapKey)
        .map((location) => ({ questId: detail.quest.id, questName: detail.quest.name, objective: objective.description, location }))
    )
  );
}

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

/**
 * Draws the quests' objective locations on the map: zones as outlined areas with a pin numbered
 * after the objective, single spots (where a quest item can be) as small dots, each in its quest's
 * colour. Clicking one (or Enter on it) opens a popup to tick the objective off, or, when the
 * objective points at several places, just that spot; what's ticked off stays on the map, faded
 * with a tick, so it can be un-ticked. With a `focus`, that quest stands out and the map moves to
 * it; `focusKey` changes to move there again. A `pulse` (an objective's map button) moves the map
 * to that objective's places and flashes them for a moment, so they're easy to spot.
 */
export function QuestMarkers({
  map,
  details,
  colorOf,
  mapKey,
  focus,
  focusKey,
  ticks,
  pulse = null,
}: {
  map: L.Map;
  details: readonly QuestDetail[];
  colorOf: (questId: string) => string;
  mapKey: string;
  focus: string | null;
  focusKey: number;
  ticks: QuestTicks;
  /** The objective to show; `key` changes to show it again. */
  pulse?: { objectiveId: string; key: number } | null;
}) {
  // Each objective's places as drawn, for a pulse to find.
  const drawn = useRef(new Map<string, DrawnPlace[]>());

  useEffect(() => {
    const group = L.layerGroup();
    const places = new Map<string, DrawnPlace[]>();
    drawn.current = places;
    const remember = (objectiveId: string, place: DrawnPlace) => places.set(objectiveId, [...(places.get(objectiveId) ?? []), place]);
    for (const detail of details) {
      const color = colorOf(detail.quest.id);
      const faded = focus !== null && focus !== detail.quest.id;
      const questDone = ticks.completedQuests.has(detail.quest.id);
      detail.objectives.forEach((objective, objectiveIndex) => {
        const objectiveDone = ticks.objectives.has(objective.id);
        const several = objective.locations.length > 1;
        objective.locations.forEach((location, locationIndex) => {
          if (mapPageKey(location.map) !== mapKey) return;
          const key = spotKey(objective.id, location);
          const spotDone = several && ticks.spots.has(key);
          const done = objectiveDone || spotDone;
          const where = several ? ` (spot ${locationIndex + 1} of ${objective.locations.length})` : "";
          const state = objectiveDone ? " (done)" : spotDone ? " (ticked off)" : "";
          const label = `${detail.quest.name}: ${objective.description || "Objective"}${where}${state}`;
          const popup = spotPopup({
            questName: detail.quest.name,
            objective: objective.description || "Objective",
            where,
            several,
            objectiveDone,
            spotDone,
            questDone,
            ready: ticks.ready,
            onObjective: () => ticks.setObjective(objective.id, !objectiveDone),
            onSpot: () => ticks.setSpot(key, !spotDone),
          });
          const center = L.latLng(gameToLatLng({ x: location.x, z: location.z }));
          const opacity = done ? 0.45 : faded ? 0.25 : 1;
          if (location.outline.length >= 3) {
            const zone = L.polygon(
              location.outline.map(([x, z]) => gameToLatLng({ x, z })),
              {
                color,
                weight: 2,
                opacity,
                fillOpacity: done ? 0 : faded ? 0.04 : 0.18,
                dashArray: done ? "2 5" : "4 3",
                interactive: false,
              }
            );
            zone.addTo(group);
            const pin = L.marker(center, { icon: pinIcon(objectiveIndex + 1, color, faded, done), riseOnHover: true, keyboard: true });
            bindLabel(pin, label, popup);
            pin.addTo(group);
            remember(objective.id, { center, color, bounds: zone.getBounds(), path: zone, pin });
          } else {
            const dot = L.circleMarker(center, {
              radius: done ? 4 : 5,
              color,
              weight: 2,
              opacity,
              fillColor: color,
              fillOpacity: done ? 0 : faded ? 0.15 : 0.6,
              dashArray: done ? "2 3" : undefined,
            });
            bindLabel(dot, label, popup);
            dot.addTo(group);
            remember(objective.id, { center, color, bounds: L.latLngBounds([center, center]), path: dot, pin: null });
          }
        });
      });
    }
    group.addTo(map);
    return () => {
      group.remove();
    };
  }, [map, details, colorOf, mapKey, focus, ticks]);

  useEffect(() => {
    if (!focus || focusKey === 0) return;
    const places = questPlaces(details, mapKey).filter((place) => place.questId === focus);
    if (places.length === 0) return;
    const points = places.flatMap(({ location }) =>
      location.outline.length >= 3 ? location.outline.map(([x, z]) => gameToLatLng({ x, z })) : [gameToLatLng({ x: location.x, z: location.z })]
    );
    map.flyToBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: Math.max(map.getZoom(), map.getMinZoom() + 2), duration: 0.6 });
    // Moves only when asked (focusKey), not every time the details refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  useEffect(() => {
    if (!pulse) return;
    const places = drawn.current.get(pulse.objectiveId) ?? [];
    if (places.length === 0) return;
    const bounds = places.reduce((all, place) => all.extend(place.bounds), L.latLngBounds(places[0].bounds.getSouthWest(), places[0].bounds.getNorthEast()));
    const maxZoom = Math.max(map.getZoom(), map.getMinZoom() + 2);
    let started = false;
    let cleanup = () => {};
    const start = () => {
      if (started) return;
      started = true;
      cleanup = burst(map, places);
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
    // Shows only when asked (the key), not when the places are drawn again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulse?.key]);

  return null;
}

/** One objective place as drawn: where it is, its outline or dot, and its numbered pin if any. */
interface DrawnPlace {
  center: L.LatLng;
  color: string;
  bounds: L.LatLngBounds;
  path: L.Path;
  pin: L.Marker | null;
}

const BURST_MS = 1400;

/**
 * Flashes an objective's places: a ring bursts out from each, its pin swells and its zone or dot
 * brightens, then everything settles back. Returns a function that ends it early.
 */
function burst(map: L.Map, places: readonly DrawnPlace[]) {
  const rings = L.layerGroup();
  const restore: (() => void)[] = [];
  for (const place of places) {
    const ring = document.createElement("span");
    ring.className = "rp-quest-burst";
    ring.style.setProperty("--quest", place.color);
    L.marker(place.center, {
      icon: L.divIcon({ className: "rp-quest-burst-wrap", html: ring, iconSize: [0, 0] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 1000,
    }).addTo(rings);
    const { opacity, fillOpacity, weight } = place.path.options;
    place.path.setStyle({ opacity: 1, fillOpacity: Math.max(fillOpacity ?? 0, 0.45), weight: (weight ?? 2) + 2 });
    const pin = place.pin?.getElement()?.firstElementChild as HTMLElement | null | undefined;
    // Full strength while it flashes, even when faded for another quest or ticked off.
    const pinOpacity = pin?.style.opacity ?? "";
    pin?.classList.add("rp-quest-pin-burst");
    if (pin) pin.style.opacity = "1";
    restore.push(() => {
      place.path.setStyle({ opacity, fillOpacity, weight });
      pin?.classList.remove("rp-quest-pin-burst");
      if (pin) pin.style.opacity = pinOpacity;
    });
  }
  rings.addTo(map);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    window.clearTimeout(timer);
    rings.remove();
    for (const undo of restore) undo();
  };
  const timer = window.setTimeout(end, BURST_MS);
  return end;
}

/**
 * The popup a marker opens: the quest and objective, then a button to tick the objective off and,
 * for an objective with several places, one to tick off just this one. A completed quest's
 * objectives are all done, so they say so instead.
 */
function spotPopup(spot: {
  questName: string;
  objective: string;
  where: string;
  several: boolean;
  objectiveDone: boolean;
  spotDone: boolean;
  questDone: boolean;
  ready: boolean;
  onObjective: () => void;
  onSpot: () => void;
}) {
  const popup = document.createElement("div");
  popup.className = "rp-popup rp-quest-popup";
  const title = document.createElement("p");
  title.className = "rp-popup-title";
  title.textContent = spot.questName;
  const text = document.createElement("p");
  text.textContent = spot.objective + spot.where;
  popup.append(title, text);
  const button = (label: string, pressed: boolean, onClick: () => void, disabled = false) => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "rp-quest-popup-action";
    element.setAttribute("aria-pressed", String(pressed));
    element.disabled = disabled || !spot.ready;
    element.textContent = label;
    // Leaflet would take the click as one on the map.
    L.DomEvent.disableClickPropagation(element);
    element.addEventListener("click", onClick);
    popup.append(element);
  };
  if (spot.questDone) {
    const note = document.createElement("p");
    note.className = "rp-quest-popup-note";
    note.textContent = "Done: the quest is marked complete.";
    popup.append(note);
    return popup;
  }
  if (spot.several && !spot.objectiveDone) {
    button(spot.spotDone ? "Un-tick this spot" : "Tick off this spot", spot.spotDone, spot.onSpot);
  }
  button(spot.objectiveDone ? "Objective done: un-mark" : "Mark the objective done", spot.objectiveDone, spot.onObjective);
  return popup;
}

function bindLabel(layer: L.Layer, text: string, popup: HTMLElement) {
  const content = document.createElement("span");
  content.textContent = text;
  layer.bindTooltip(content, { direction: "top", offset: [0, -10] });
  layer.bindPopup(popup, { closeButton: false, offset: [0, -6] });
  // The tooltip would sit on top of the popup it opened.
  layer.on("popupopen", () => (layer as L.Marker).closeTooltip());
  makeLayerAccessible(layer, text);
}

function pinIcon(number: number, color: string, faded: boolean, done: boolean) {
  const pin = document.createElement("span");
  pin.className = done ? "rp-quest-pin rp-quest-pin-done" : "rp-quest-pin";
  pin.style.setProperty("--quest", color);
  // Done pins are faded already (rp-quest-pin-done): fading them again would lose them.
  if (faded && !done) pin.style.opacity = "0.35";
  pin.textContent = done ? "✓" : String(number);
  return L.divIcon({ className: "rp-quest-pin-wrap", html: pin, iconSize: [22, 22], iconAnchor: [11, 11] });
}
