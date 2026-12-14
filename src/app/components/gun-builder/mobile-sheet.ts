import { useSyncExternalStore } from "react";

/**
 * Classes that turn a centred dialog into a tall bottom sheet on phones (below sm): full width,
 * anchored to the bottom, near full height and sliding up, so a long list inside gets most of the
 * screen. From sm up the dialog keeps its centred layout.
 */
export const MOBILE_SHEET =
  "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:h-[94dvh] max-sm:max-h-[94dvh] max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:data-[state=open]:slide-in-from-left-0 max-sm:data-[state=open]:slide-in-from-bottom-[25%] max-sm:data-[state=closed]:slide-out-to-left-0 max-sm:data-[state=closed]:slide-out-to-bottom-[25%]";

const COARSE_QUERY = "(pointer: coarse)";

/** True on a touch-first device, where focusing a search box opens the on-screen keyboard over the list. */
export function isCoarsePointer() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(COARSE_QUERY).matches);
}

function subscribeCoarse(listener: () => void) {
  const media = window.matchMedia?.(COARSE_QUERY);
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
}

export function useCoarsePointer() {
  return useSyncExternalStore(subscribeCoarse, isCoarsePointer, () => false);
}

/**
 * For a dialog's onOpenAutoFocus: on touch devices keep focus off the search box, so the keyboard
 * does not cover the list the moment the sheet opens. Mouse and keyboard users still land in it.
 */
export function skipAutoFocusOnTouch(event: Event) {
  if (isCoarsePointer()) event.preventDefault();
}
