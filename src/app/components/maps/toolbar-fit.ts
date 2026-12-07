"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";

const GAP = 12;
const SM_QUERY = "(min-width: 640px)";

/**
 * Whether the map's tools fit as a row across the top centre, clear of what's in the top corners
 * (the title box or the zoom buttons on the left, Layers on the right). Measured, not a fixed
 * width, since those change with the page, its buttons and the Comfort settings. The row's width
 * is kept from the last time it showed as a row, to tell when it fits again. Phones always put
 * the tools along the bottom, so there it's false.
 */
export function useToolbarRow({
  stage,
  toolbar,
  left,
  right,
  enabled,
}: {
  stage: RefObject<HTMLElement | null>;
  /** The toolbar's element, with `data-row` set while it shows as a row. */
  toolbar: RefObject<HTMLElement | null>;
  /** What sits in the top left corner, if anything. */
  left: RefObject<HTMLElement | null>;
  /** What sits in the top right corner. */
  right: RefObject<HTMLElement | null>;
  enabled: boolean;
}) {
  const [row, setRow] = useState(true);
  const rowWidth = useRef(0);

  useLayoutEffect(() => {
    const area = stage.current;
    const tools = toolbar.current;
    if (!enabled || !area || !tools) return;
    const wide = window.matchMedia(SM_QUERY);
    const fit = () => {
      if (!wide.matches) {
        setRow(false);
        return;
      }
      // The toolbar's element says how it's laid out now (data-row), so a row's width can be kept.
      if (tools.dataset.row === "true") rowWidth.current = tools.offsetWidth;
      // Not measured as a row yet: show it as one to measure it.
      if (!rowWidth.current) {
        setRow(true);
        return;
      }
      const box = area.getBoundingClientRect();
      const leftEdge = left.current ? left.current.getBoundingClientRect().right - box.left : 0;
      const rightEdge = right.current ? right.current.getBoundingClientRect().left - box.left : box.width;
      const start = (box.width - rowWidth.current) / 2;
      setRow(start >= leftEdge + GAP && start + rowWidth.current <= rightEdge - GAP);
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const element of [area, tools, left.current, right.current]) if (element) observer.observe(element);
    wide.addEventListener("change", fit);
    return () => {
      observer.disconnect();
      wide.removeEventListener("change", fit);
    };
  }, [stage, toolbar, left, right, enabled]);

  return enabled && row;
}
