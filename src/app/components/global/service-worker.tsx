"use client";

import { useEffect } from "react";
import { watchBuildUpdates } from "@/app/lib/build-update";

export function ServiceWorker() {
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const registration =
      "serviceWorker" in navigator ? navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined) : undefined;
    return watchBuildUpdates({ getRegistration: () => registration });
  }, []);
  return null;
}
