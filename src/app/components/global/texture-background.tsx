"use client";

import { useEffect, useRef, useState } from "react";
import { paletteGradient } from "@/app/lib/settings/appearance";
import { useBackground, usePalette } from "@/app/lib/settings/store";
import { useHydrated } from "@/app/lib/storage/use-store";
import { paintTexture, type TextureSpec } from "@/app/lib/appearance/texture";
import type { TextureMessage } from "@/app/lib/appearance/texture.worker";

/** Device pixels per CSS pixel, capped: past 2× the texture costs more than it shows. */
const scale = () => Math.min(window.devicePixelRatio || 1, 2);

/**
 * The Smoked glass background: the palette's gradient and texture, fixed behind every page. Until
 * the texture is drawn the page shows the plain gradient (texture.css), which the inline script has
 * in place before first paint; the canvas fades in over it.
 */
export function TextureBackground() {
  const hydrated = useHydrated();
  const palette = usePalette();
  const background = useBackground();
  const gradient = hydrated && background === "glass" ? paletteGradient(palette) : undefined;
  // A new canvas per gradient: a canvas handed to a worker can't be taken back.
  return (
    <div aria-hidden className="texture-backdrop">
      {gradient && <TextureCanvas key={gradient.id} spec={gradient} />}
    </div>
  );
}

type Painter = { worker: Worker; offscreen: OffscreenCanvas | null; stop: number };

/**
 * A canvas painted with the texture at its own size. Drawing happens in a worker where the browser
 * can hand one a canvas, so a resize never stalls the page.
 */
function TextureCanvas({ spec }: { spec: TextureSpec }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // A canvas can be handed to a worker only once, so the worker outlives a re-run of the effect
  // (development mode runs effects twice) and stops only when the canvas goes.
  const painter = useRef<Painter | null>(null);
  const [painted, setPainted] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let current = painter.current;
    if (current) window.clearTimeout(current.stop);
    else if ("transferControlToOffscreen" in canvas && typeof Worker !== "undefined") {
      try {
        const worker = new Worker(new URL("../../lib/appearance/texture.worker.ts", import.meta.url), { type: "module" });
        current = painter.current = { worker, offscreen: canvas.transferControlToOffscreen(), stop: 0 };
      } catch {
        current = null;
      }
    }
    const worker = current?.worker;
    if (worker) worker.onmessage = () => setPainted(true);
    let size = { width: 0, height: 0 };

    const draw = () => {
      const s = scale();
      const box = canvas.getBoundingClientRect();
      const width = Math.round(box.width * s);
      const height = Math.round(box.height * s);
      if (!width || !height) return;
      // Phones resize the viewport as the address bar moves; only redraw for a real change.
      if (width === size.width && Math.abs(height - size.height) < 120 * s) return;
      size = { width, height };
      if (current) {
        const offscreen = current.offscreen;
        const message: TextureMessage = { spec, width, height, scale: s, ...(offscreen ? { canvas: offscreen } : {}) };
        current.worker.postMessage(message, offscreen ? [offscreen] : []);
        current.offscreen = null;
        return;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      canvas.width = width;
      canvas.height = height;
      paintTexture(ctx, spec, width, height, s);
      setPainted(true);
    };

    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(draw, 200);
    };
    // In the worker straight away; on the main thread once the page has settled.
    const first = window.setTimeout(draw, current ? 0 : 50);
    const observer = new ResizeObserver(onResize);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(first);
      if (current) {
        const stopping = current;
        stopping.stop = window.setTimeout(() => {
          stopping.worker.terminate();
          if (painter.current === stopping) painter.current = null;
        }, 0);
      }
    };
  }, [spec]);

  return <canvas ref={ref} aria-hidden className="texture-canvas" data-painted={painted || undefined} />;
}
