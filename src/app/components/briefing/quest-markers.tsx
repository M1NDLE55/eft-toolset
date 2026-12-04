"use client";

import { useEffect } from "react";
import L from "leaflet";
import type { QuestDetail, QuestObjectiveLocation } from "@/app/lib/quests/types";
import { mapPageKey } from "@/app/lib/quests/maps";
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

/**
 * Draws the quests' objective locations on the map: zones as outlined areas with a numbered pin,
 * single spots (where a quest item can be) as small dots, each in its quest's colour. With a
 * `focus`, that quest stands out and the map moves to it; `focusKey` changes to move there again.
 */
export function QuestMarkers({
  map,
  details,
  mapKey,
  focus,
  focusKey,
}: {
  map: L.Map;
  details: readonly QuestDetail[];
  mapKey: string;
  focus: string | null;
  focusKey: number;
}) {
  useEffect(() => {
    const group = L.layerGroup();
    details.forEach((detail, index) => {
      const color = questColor(index);
      const faded = focus !== null && focus !== detail.quest.id;
      const opacity = faded ? 0.25 : 1;
      detail.objectives.forEach((objective, objectiveIndex) => {
        for (const location of objective.locations) {
          if (mapPageKey(location.map) !== mapKey) continue;
          const label = `${detail.quest.name}: ${objective.description || "Objective"}`;
          const center = gameToLatLng({ x: location.x, z: location.z });
          if (location.outline.length >= 3) {
            const zone = L.polygon(
              location.outline.map(([x, z]) => gameToLatLng({ x, z })),
              { color, weight: 2, opacity, fillOpacity: faded ? 0.04 : 0.18, dashArray: "4 3", interactive: false }
            );
            zone.addTo(group);
            const pin = L.marker(center, { icon: pinIcon(objectiveIndex + 1, color, faded), riseOnHover: true, keyboard: true });
            bindLabel(pin, label);
            pin.addTo(group);
          } else {
            const dot = L.circleMarker(center, { radius: 5, color, weight: 2, opacity, fillColor: color, fillOpacity: faded ? 0.15 : 0.6 });
            bindLabel(dot, label);
            dot.addTo(group);
          }
        }
      });
    });
    group.addTo(map);
    return () => {
      group.remove();
    };
  }, [map, details, mapKey, focus]);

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

  return null;
}

function bindLabel(layer: L.Layer, text: string) {
  const content = document.createElement("span");
  content.textContent = text;
  layer.bindTooltip(content, { direction: "top", offset: [0, -10] });
  makeLayerAccessible(layer, text);
}

function pinIcon(number: number, color: string, faded: boolean) {
  const pin = document.createElement("span");
  pin.className = "rp-quest-pin";
  pin.style.setProperty("--quest", color);
  if (faded) pin.style.opacity = "0.35";
  pin.textContent = String(number);
  return L.divIcon({ className: "rp-quest-pin-wrap", html: pin, iconSize: [22, 22], iconAnchor: [11, 11] });
}
