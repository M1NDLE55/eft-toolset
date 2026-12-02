"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether this server has accounts, from /api/account's `configured`, asked once per tab session
 * (remembered in sessionStorage) and only by a page that wants to show a sign-in nudge. Null until
 * known, and when the answer couldn't be had: a nudge never shows on a guess.
 */
const SESSION_KEY = "eft-toolset:accounts-configured";

let known: boolean | null = null;
let started = false;
const listeners = new Set<() => void>();

function remembered(): boolean | null {
  try {
    const value = window.sessionStorage.getItem(SESSION_KEY);
    return value === "1" ? true : value === "0" ? false : null;
  } catch {
    return null;
  }
}

function settle(value: boolean) {
  known = value;
  try {
    window.sessionStorage.setItem(SESSION_KEY, value ? "1" : "0");
  } catch {
    // Asked again next session.
  }
  for (const listener of listeners) listener();
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  known = remembered();
  if (known !== null) return;
  void fetch("/api/account", { cache: "no-store", credentials: "same-origin" })
    .then(async (response) => {
      if (!response.ok) return;
      const body = (await response.json()) as { configured?: unknown };
      if (typeof body.configured === "boolean") settle(body.configured);
    })
    .catch(() => undefined);
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAccountsConfigured(): boolean | null {
  return useSyncExternalStore(
    subscribe,
    () => known,
    () => null
  );
}
