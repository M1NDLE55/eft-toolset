"use client";

import { useEffect, useEffectEvent } from "react";
import L from "leaflet";
import type { GamePoint } from "@/app/lib/maps/types";
import { gameToLatLng, latLngToGame } from "@/app/lib/maps/coords";

export interface LiveCursor {
  key: string;
  at: GamePoint;
  name: string;
  color: string;
}

/** Everyone else's pointer on a live plan's map, and reporting this user's own (§11.6). */
export interface LiveCursors {
  subscribe(listener: () => void): () => void;
  list(): LiveCursor[];
  move(at: GamePoint | null): void;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function icon(cursor: LiveCursor) {
  return L.divIcon({
    className: "rp-cursor",
    iconSize: [0, 0],
    html:
      `<svg class="rp-cursor-arrow" width="16" height="18" viewBox="0 0 16 18" aria-hidden="true">` +
      `<path d="M1 1 L1 15 L5 11 L8 17 L10.5 16 L7.5 10 L13 10 Z" fill="${cursor.color}" stroke="#0b0b0b" stroke-width="1.5" stroke-linejoin="round"/></svg>` +
      `<span class="rp-cursor-name" style="background:${cursor.color}">${escape(cursor.name)}</span>`,
  });
}

/**
 * Draws the others' pointers as Leaflet markers (moved in place, so React doesn't re-render as
 * they move) and reports where this user's pointer is while it's over the map.
 */
export function CursorLayer({ map, cursors }: { map: L.Map; cursors: LiveCursors }) {
  const move = useEffectEvent((at: GamePoint | null) => cursors.move(at));

  useEffect(() => {
    const onMove = (event: L.LeafletMouseEvent) => move(latLngToGame(event.latlng));
    const onLeave = () => move(null);
    map.on("mousemove", onMove);
    map.on("mouseout", onLeave);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", onLeave);
      move(null);
    };
  }, [map]);

  useEffect(() => {
    const markers = new Map<string, { marker: L.Marker; look: string }>();
    const draw = () => {
      const seen = new Set<string>();
      for (const cursor of cursors.list()) {
        seen.add(cursor.key);
        const look = `${cursor.name}|${cursor.color}`;
        const existing = markers.get(cursor.key);
        if (existing) {
          existing.marker.setLatLng(gameToLatLng(cursor.at));
          if (existing.look !== look) {
            existing.marker.setIcon(icon(cursor));
            existing.look = look;
          }
        } else {
          const marker = L.marker(gameToLatLng(cursor.at), { icon: icon(cursor), interactive: false, keyboard: false, zIndexOffset: 5000 }).addTo(map);
          markers.set(cursor.key, { marker, look });
        }
      }
      for (const [key, { marker }] of markers) {
        if (seen.has(key)) continue;
        marker.remove();
        markers.delete(key);
      }
    };
    draw();
    const unsubscribe = cursors.subscribe(draw);
    return () => {
      unsubscribe();
      for (const { marker } of markers.values()) marker.remove();
    };
  }, [map, cursors]);

  return null;
}
