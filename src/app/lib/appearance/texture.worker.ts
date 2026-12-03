/// <reference lib="webworker" />
/**
 * Draws the textured background off the main thread. The page hands over its canvas once
 * (transferControlToOffscreen) and then sends what to draw at what size.
 */
import { paintTexture, type TextureSpec } from "./texture";

export type TextureMessage = { canvas?: OffscreenCanvas; spec: TextureSpec; width: number; height: number; scale: number };

let canvas: OffscreenCanvas | null = null;

self.onmessage = (event: MessageEvent<TextureMessage>) => {
  const { spec, width, height, scale } = event.data;
  if (event.data.canvas) canvas = event.data.canvas;
  if (!canvas) return;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) paintTexture(ctx as unknown as CanvasRenderingContext2D, spec, width, height, scale);
  self.postMessage({ painted: true });
};
