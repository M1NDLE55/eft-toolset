/**
 * When Season 2, UNTAR Control, opens. Battlestate gave no opening time, only the installation of
 * update 1.4.0.0, which starts the season: from 07:00 UTC, taking 7 to 9 hours, longer if needed
 * (https://t.me/escapefromtarkovEN/7081). If they extend it, move BACK_FROM and BACK_BY.
 */
export const INSTALL_STARTED = Date.UTC(2026, 11, 26, 7);
export const BACK_FROM = Date.UTC(2026, 11, 26, 14);
export const BACK_BY = Date.UTC(2026, 11, 26, 16);
/** The banner is gone from here on, and its code can be deleted. */
export const BANNER_ENDS = Date.UTC(2026, 11, 27, 8);

export type LaunchStatus =
  /** Counting down to the earliest the servers can be back. */
  | { phase: "installing"; remaining: number; progress: number }
  /** They can be back at any time; counting down to the end of the planned maintenance. */
  | { phase: "window"; remaining: number; progress: 1 }
  /** The planned maintenance is over. Nothing here knows whether it was extended. */
  | { phase: "due"; remaining: 0; progress: 1 }
  | { phase: "ended"; remaining: 0; progress: 1 };

export function launchStatus(now: number): LaunchStatus {
  if (now >= BANNER_ENDS) return { phase: "ended", remaining: 0, progress: 1 };
  if (now >= BACK_BY) return { phase: "due", remaining: 0, progress: 1 };
  if (now >= BACK_FROM) return { phase: "window", remaining: BACK_BY - now, progress: 1 };
  const progress = Math.max(0, (now - INSTALL_STARTED) / (BACK_FROM - INSTALL_STARTED));
  return { phase: "installing", remaining: BACK_FROM - now, progress };
}

/** Hours, minutes and seconds as two digits each. */
export function clockParts(remaining: number): [string, string, string] {
  const seconds = Math.max(0, Math.ceil(remaining / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  return [pad(Math.floor(seconds / 3600)), pad(Math.floor(seconds / 60) % 60), pad(seconds % 60)];
}
