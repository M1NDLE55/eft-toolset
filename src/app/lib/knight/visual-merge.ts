// The cards a turn shows, as they come in. One map per turn: a raid plan's card stands in for a plain
// map card of the same map, so a turn that looked the map up and then planned on it shows the plan
// only. A turn holds MAX_VISUALS_PER_MESSAGE cards: once full, a plan or build card (what the turn
// made) pushes out the oldest lookup card, so it is always shown. Shared by the server (the saved
// message) and the page (cards as they stream in), so both end up with the same cards.
import type { KnightVisual, KnightVisualMap } from "./api-types.ts";

export const MAX_VISUALS_PER_MESSAGE = 3;
export const MAX_VISUALS_BYTES = 12 * 1024;

/** A plan card (a route, a plan page or a plan share link), as opposed to map_details' plain card. */
export const isPlanCard = (visual: KnightVisual): visual is KnightVisualMap =>
  visual.kind === "map" && (!!visual.planKind || !!visual.route?.length || !!visual.shareUrl);

/** A card for something the turn created or saved (a raid plan, a build): never crowded out by lookups. */
export const isPrimaryVisual = (visual: KnightVisual) => isPlanCard(visual) || visual.kind === "build";

const isPlainMap = (visual: KnightVisual): visual is KnightVisualMap => visual.kind === "map" && !isPlanCard(visual);

const sameMap = (left: KnightVisualMap, right: KnightVisualMap) =>
  left.mapKey.toLowerCase() === right.mapKey.toLowerCase() || left.mapName.toLowerCase() === right.mapName.toLowerCase();

const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** Whether `visual` adds nothing to `turn`: a plain map card for a map the turn already has a plan card for. */
export function supersededVisual(turn: readonly KnightVisual[], visual: KnightVisual): boolean {
  return isPlainMap(visual) && turn.some((entry) => isPlanCard(entry) && sameMap(entry, visual));
}

/** The indexes in `turn` of the plain map cards `visual` (a plan card) replaces. */
export function replacedVisuals(turn: readonly KnightVisual[], visual: KnightVisual): number[] {
  if (!isPlanCard(visual)) return [];
  return turn.flatMap((entry, index) => (isPlainMap(entry) && sameMap(entry, visual) ? [index] : []));
}

/**
 * `turn` with `visual` added, or null when it isn't: a plain map card a plan card covers, a repeat,
 * or a lookup card when the turn is full or it wouldn't fit in MAX_VISUALS_BYTES. A plan or build
 * card replaces same-map plain cards, then evicts the oldest lookup cards until it fits; it never
 * evicts another plan or build card.
 */
export function addVisual(turn: readonly KnightVisual[], visual: KnightVisual): KnightVisual[] | null {
  if (supersededVisual(turn, visual)) return null;
  const replaced = new Set(replacedVisuals(turn, visual));
  const next = turn.filter((_, index) => !replaced.has(index));
  const key = JSON.stringify(visual);
  if (next.some((entry) => JSON.stringify(entry) === key)) return null;
  const primary = isPrimaryVisual(visual);
  while (next.length >= MAX_VISUALS_PER_MESSAGE || utf8Bytes([...next, visual]) > MAX_VISUALS_BYTES) {
    const evict = primary ? next.findIndex((entry) => !isPrimaryVisual(entry)) : -1;
    if (evict < 0) return null;
    next.splice(evict, 1);
  }
  return [...next, visual];
}

/** `turn` with `visual` merged in as addVisual does; unchanged when it isn't added. */
export function mergeVisual(turn: readonly KnightVisual[], visual: KnightVisual): KnightVisual[] {
  return addVisual(turn, visual) ?? [...turn];
}
