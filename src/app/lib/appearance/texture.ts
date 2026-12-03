/**
 * Draws a gradient palette's textured background: its five stops top to bottom, with its texture
 * (hatching, halftone, dither…) on top. Pure drawing, no DOM, so it runs in the texture worker and
 * in tests. Marks are a step lighter than the gradient beneath them (darker on its lightest parts),
 * so each texture reads as a pattern within the gradient rather than a second colour.
 */

export type TextureEffect =
  | "hatching"
  | "flow-lines"
  | "film-grain"
  | "digits"
  | "ring-halftone"
  | "engraving"
  | "triangle-dots"
  | "led-matrix"
  | "hex-dots"
  | "fluted-glass"
  | "wave-lines"
  | "contour-bands"
  | "ascii"
  | "braille"
  | "mezzotint"
  | "diamond-dots"
  | "bayer-dither"
  | "pixel-dither"
  | "crt-scanlines"
  | "halftone";

export interface TextureSpec {
  effect: TextureEffect;
  stops: readonly string[];
}

type RGB = [number, number, number];
type Ramp = (t: number) => RGB;
/** Colour at (x, y) in CSS pixels; t is the position down the gradient, 0 to 1. */
type Pixel = (x: number, y: number, t: number, base: RGB, ramp: Ramp, height: number) => RGB;

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];
const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
function smooth(e0: number, e1: number, v: number) {
  const t = clamp((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
const lum = (c: RGB) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
/** A mark one step off the base: lighter on most tones, darker on very light ones. */
const mark = (c: RGB, k = 0.2) => mix(mix(c, WHITE, k), mix(c, BLACK, k * 0.7), smooth(0.68, 0.86, lum(c)));
/** Stable noise per integer cell, 0 to 1. */
function hash(x: number, y: number) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const wrap = (v: number, p: number) => ((v % p) + p) % p;

function parse(hex: string): RGB {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
}

export function gradientRamp(stops: readonly string[]): Ramp {
  const colours = stops.map(parse);
  return (t) => {
    const f = clamp(t) * (colours.length - 1);
    const i = Math.min(Math.floor(f), colours.length - 2);
    return mix(colours[i], colours[i + 1], f - i);
  };
}

/** Dot-style textures: the mark at the centre of each cell, sized from the gradient there. */
function cellCentre(x: number, y: number, p: number): [number, number] {
  return [Math.floor(x / p) * p + p / 2, Math.floor(y / p) * p + p / 2];
}

const PIXEL: Partial<Record<TextureEffect, Pixel>> = {
  hatching(x, y, _t, c) {
    const d = Math.abs(wrap((x + y) / Math.SQRT2, 11) - 5.5);
    const w = 0.9 + 1.8 * lum(c);
    return mix(c, mark(c, 0.24), smooth(w + 0.7, w - 0.7, d));
  },
  "flow-lines"(x, y, _t, c) {
    const v = y + 7 * Math.sin(x / 95 + y / 160) + 4 * Math.sin(x / 41 - y / 70) + 2 * Math.sin(x / 13 + y / 30);
    return mix(c, mark(c, 0.22), smooth(1.3, 0.3, Math.abs(wrap(v, 12) - 6)));
  },
  "film-grain"(x, y, _t, c) {
    const n = (hash(x, y) - 0.5) * 2 * 0.05 * 255 * 1.6;
    return [c[0] + n, c[1] + n, c[2] + n];
  },
  "ring-halftone"(x, y, _t, c, ramp, H) {
    const [cx, cy] = cellCentre(x, y, 13);
    const cc = ramp(cy / H);
    const R = 1.5 + 4 * lum(cc);
    return mix(c, mark(cc, 0.26), smooth(1.3, 0.4, Math.abs(Math.hypot(x - cx, y - cy) - R)));
  },
  engraving(x, y, _t, c) {
    const dark = 1 - lum(c);
    let a = 0;
    const angles = [0, Math.PI / 3, -Math.PI / 3];
    for (let k = 0; k < 3; k++) {
      const w = clamp(dark * 3.2 - k * 0.9) * 1.6;
      if (w <= 0) continue;
      const u = x * Math.sin(angles[k]) + y * Math.cos(angles[k]);
      a = Math.max(a, smooth(w + 0.5, w - 0.5, Math.abs(wrap(u, 9) - 4.5)));
    }
    return mix(c, mix(mix(c, WHITE, 0.16), mix(c, BLACK, 0.3), smooth(0.35, 0.6, lum(c))), a);
  },
  "triangle-dots"(x, y, _t, c, ramp, H) {
    const [cx, cy] = cellCentre(x, y, 18);
    const cc = ramp(cy / H);
    const s = 2.5 + 5.5 * (1 - lum(cc) * 0.6);
    const d = Math.max(Math.abs(x - cx) * 0.866 + (y - cy) * 0.5, -(y - cy)) - s * 0.5;
    return mix(c, mark(cc, 0.2), smooth(0.6, -0.6, d));
  },
  "led-matrix"(x, y, _t, _c, ramp, H) {
    const p = 13;
    const cc = ramp((Math.floor(y / p) * p + p / 2) / H);
    const dx = Math.abs(wrap(x, p) - p / 2);
    const dy = Math.abs(wrap(y, p) - p / 2);
    const d = Math.hypot(Math.max(dx - 2.5, 0), Math.max(dy - 2.5, 0)) - 2;
    return mix(mix(cc, BLACK, 0.45), mix(cc, WHITE, 0.06), smooth(0.7, -0.7, d));
  },
  "hex-dots"(x, y, _t, c, ramp, H) {
    const p = 13;
    const rh = p * 0.866;
    const row = Math.floor(y / rh);
    const off = row % 2 ? p / 2 : 0;
    const cx = Math.floor((x - off) / p) * p + p / 2 + off;
    const cy = row * rh + rh / 2;
    const cc = ramp(cy / H);
    const R = 1.4 + 3.4 * lum(cc);
    return mix(c, mark(cc, 0.24), smooth(R + 0.6, R - 0.6, Math.hypot(x - cx, y - cy)));
  },
  "fluted-glass"(x, _y, t, _c, ramp) {
    const u = wrap(x, 14) / 14;
    const shade = 0.82 + 0.3 * Math.sin(u * Math.PI);
    const out = ramp(t + (u - 0.5) * 0.05).map((v) => v * shade) as RGB;
    return mix(out, WHITE, 0.14 * smooth(0.08, 0, Math.abs(u - 0.28)));
  },
  "wave-lines"(x, y, _t, c) {
    const v = y + 4.5 * Math.sin(x / 38 + y / 210);
    return mix(c, mark(c, 0.24), smooth(1.2, 0.3, Math.abs(wrap(v, 14) - 7)));
  },
  "contour-bands"(x, y, t, _c, ramp) {
    const n = 0.022 * Math.sin(x / 120 + Math.sin(y / 90)) + 0.014 * Math.sin(x / 47 - y / 63) + 0.01 * Math.sin(x / 23 + y / 41);
    const f = (t + n) * 18;
    const band = Math.floor(f);
    const flat = ramp((band + 0.5) / 18);
    return mix(flat, mark(flat, 0.14), smooth(0.05, 0, Math.min(f - band, band + 1 - f)));
  },
  braille(x, y, _t, c, ramp, H) {
    const p = 7;
    const gx = Math.floor(x / p);
    const gy = Math.floor(y / p);
    // 2 × 4 dot cells with a gap between characters.
    if (wrap(gx, 3) === 2 || wrap(gy, 5) === 4) return c;
    const cc = ramp((gy * p + p / 2) / H);
    if (hash(gx, gy) >= 0.2 + 0.55 * lum(cc)) return c;
    return mix(c, mark(cc, 0.26), smooth(1.9, 1, Math.hypot(x - gx * p - p / 2, y - gy * p - p / 2)));
  },
  mezzotint(x, y, _t, c) {
    const n = (hash(Math.floor(x / 2), Math.floor(y / 2)) + hash(Math.floor(x / 4) + 7, Math.floor(y / 4) + 3)) / 2;
    const density = 0.12 + 0.4 * lum(c);
    return n > 1 - density ? mark(c, 0.2) : n < 0.08 ? mix(c, BLACK, 0.12) : c;
  },
  "diamond-dots"(x, y, _t, c, ramp, H) {
    const [cx, cy] = cellCentre(x, y, 13);
    const cc = ramp(cy / H);
    const s = 1.5 + 4.6 * lum(cc);
    const d = (Math.abs(x - cx) + Math.abs(y - cy) - s) / Math.SQRT2;
    return mix(c, mark(cc, 0.24), smooth(0.6, -0.6, d));
  },
  "bayer-dither"(x, y, t, _c, ramp) {
    const f = t * 6;
    const lo = Math.floor(f);
    const th = (BAYER[wrap(Math.floor(y / 5), 8) * 8 + wrap(Math.floor(x / 5), 8)] + 0.5) / 64;
    return ramp((f - lo > th ? lo + 1 : lo) / 6);
  },
  "pixel-dither"(x, y, t, _c, ramp) {
    const f = t * 15;
    const lo = Math.floor(f);
    return ramp((f - lo > hash(Math.floor(x / 10), Math.floor(y / 10)) ? lo + 1 : lo) / 15);
  },
  "crt-scanlines"(x, y, _t, c) {
    const stripe = Math.floor(wrap(x, 18) / 6);
    const scan = wrap(y, 3) === 2 ? 0.8 : 1;
    return [0, 1, 2].map((i) => c[i] * (i === stripe ? 1.1 : 0.92) * scan) as RGB;
  },
  halftone(x, y, _t, c, ramp, H) {
    const p = 14;
    const s = Math.SQRT1_2;
    const u = (x + y) * s;
    const v = (y - x) * s;
    const cu = Math.floor(u / p) * p + p / 2;
    const cv = Math.floor(v / p) * p + p / 2;
    const cc = ramp(((cu + cv) * s) / H);
    const R = (p / 2) * Math.sqrt(0.08 + 0.62 * lum(cc));
    return mix(c, mark(cc, 0.22), smooth(R + 0.6, R - 0.6, Math.hypot(u - cu, v - cv)));
  },
};

/** Minimal 2D context the painter needs: works with a canvas or an OffscreenCanvas. */
type Context = Pick<CanvasRenderingContext2D, "createImageData" | "putImageData" | "fillText" | "font" | "textAlign" | "textBaseline" | "fillStyle" | "globalAlpha">;

/** Text textures (digits, ascii): characters on a grid over the plain gradient. */
function drawCharacters(ctx: Context, spec: TextureSpec, ramp: Ramp, width: number, height: number, scale: number) {
  const digits = spec.effect === "digits";
  const cw = (digits ? 16 : 10) * scale;
  const ch = (digits ? 16 : 14) * scale;
  const RAMP = " .:-=+*#%@";
  ctx.font = `${(digits ? 11 : 12) * scale}px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let gy = 0; gy * ch < height; gy++) {
    for (let gx = 0; gx * cw < width; gx++) {
      const cy = gy * ch + ch / 2;
      const c = ramp(cy / height);
      const r = hash(gx, gy);
      const char = digits ? String(Math.floor(r * 10)) : RAMP[Math.floor(clamp(lum(c) * 0.75 + (r - 0.5) * 0.35, 0, 0.999) * RAMP.length)];
      if (char === " ") continue;
      const m = mark(c, digits ? 0.3 : 0.32);
      ctx.fillStyle = `rgb(${m[0] | 0},${m[1] | 0},${m[2] | 0})`;
      ctx.globalAlpha = digits ? 0.35 + 0.45 * lum(c) : 0.9;
      ctx.fillText(char, gx * cw + cw / 2, cy);
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * Paints the texture over the whole context. width and height are device pixels; scale is device
 * pixels per CSS pixel, so pattern sizes stay in CSS pixels on high-density screens.
 */
export function paintTexture(ctx: Context, spec: TextureSpec, width: number, height: number, scale = 1) {
  const ramp = gradientRamp(spec.stops);
  const pixel = PIXEL[spec.effect];
  const image = ctx.createImageData(width, height);
  const data = image.data;
  const cssHeight = height / scale;
  for (let y = 0; y < height; y++) {
    const t = y / Math.max(height - 1, 1);
    const base = ramp(t);
    const sy = y / scale;
    for (let x = 0; x < width; x++) {
      const c = pixel ? pixel(x / scale, sy, t, base, ramp, cssHeight) : base;
      const i = (y * width + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  if (!pixel) drawCharacters(ctx, spec, ramp, width, height, scale);
}
