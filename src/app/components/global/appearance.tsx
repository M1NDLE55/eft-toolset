"use client";

import { useEffect } from "react";
import { applyBackground, applyComfort, applyPalette, applyStyle, applyWidth } from "@/app/lib/settings/appearance";
import { useBackground, useComfort, usePalette, useStyle, useWidth } from "@/app/lib/settings/store";
import { useHydrated } from "@/app/lib/storage/use-store";

/**
 * Keeps <html> in step with the appearance settings after load: a change in Settings, another tab,
 * a restored backup or the account's settings. The inline script in the root layout applies them
 * before first paint.
 */
export function AppearanceSync() {
  const style = useStyle();
  const palette = usePalette();
  const comfort = useComfort();
  const background = useBackground();
  const width = useWidth();
  const hydrated = useHydrated();

  // The hydration render reads the server defaults; wait for the stored values.
  useEffect(() => {
    if (hydrated) applyStyle(document.documentElement, style);
  }, [hydrated, style]);
  useEffect(() => {
    if (hydrated) applyPalette(document.documentElement, palette);
  }, [hydrated, palette]);
  useEffect(() => {
    if (hydrated) applyComfort(document.documentElement, comfort);
  }, [hydrated, comfort]);
  useEffect(() => {
    if (hydrated) applyBackground(document.documentElement, background);
  }, [hydrated, background]);
  useEffect(() => {
    if (hydrated) applyWidth(document.documentElement, width);
  }, [hydrated, width]);

  return null;
}
