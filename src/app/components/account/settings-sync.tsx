"use client";

import { useEffect } from "react";
import { activeLibrary, useAccountView } from "@/app/lib/account-sync/account-session";
import { followAccountLibrary, startSettingsSync } from "@/app/lib/account-sync/settings-sync";

/** Keeps quest progress and preferences in step with the signed-in account (settings-sync.ts). */
export function SettingsSync() {
  const library = useAccountView() ? activeLibrary() : null;
  useEffect(() => {
    startSettingsSync();
    followAccountLibrary();
  }, [library]);
  return null;
}
