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
  | "halftone"
  | "snowfall"
  | "snowflakes"
  | "tartan"
  | "candy-stripes"
  | "baubles"
  | "knit"
  | "icing"
  | "fairy-lights"
  | "holly"
  | "stars";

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

/** Distance from (px, py) to the segment a–b. */
function segment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const h = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - ax - dx * h, py - ay - dy * h);
}

/**
 * Scattered motifs: at most one per p-sized cell, placed at random inside it but never across its
 * edge, so a pixel only looks at its own cell. Returns undefined for an empty cell (chance is the
 * share of cells with one), else the motif's centre and a random 0–1 for its size and turn.
 */
function scatter(x: number, y: number, p: number, room: number, chance: number, seed = 0) {
  const gx = Math.floor(x / p);
  const gy = Math.floor(y / p);
  if (hash(gx + seed * 7919, gy - seed * 104729) >= chance) return undefined;
  const spread = Math.max(p / 2 - room, 0) * 2;
  return {
    cx: gx * p + p / 2 + (hash(gx * 3 + 1, gy + seed) - 0.5) * spread,
    cy: gy * p + p / 2 + (hash(gx + seed, gy * 3 + 2) - 0.5) * spread,
    r: hash(gx * 5 + seed, gy * 7 + 3),
  };
}

const vivids = new WeakMap<Ramp, RGB>();
/** The gradient's most colourful tone (holly berries are red wherever they sit), worked out once per gradient. */
function vivid(ramp: Ramp) {
  let best = vivids.get(ramp);
  if (best) return best;
  let score = -1;
  for (let i = 0; i <= 16; i++) {
    const c = ramp(i / 16);
    const chroma = Math.max(...c) - Math.min(...c);
    if (chroma > score) [score, best] = [chroma, c];
  }
  vivids.set(ramp, best!);
  return best!;
}

const lightEnds = new WeakMap<Ramp, RGB>();
/** The lighter end of the gradient, worked out once per gradient. */
function lightEnd(ramp: Ramp) {
  let end = lightEnds.get(ramp);
  if (!end) lightEnds.set(ramp, (end = lum(ramp(0)) > lum(ramp(1)) ? ramp(0) : ramp(1)));
  return end;
}

/** Signed distance to a five-pointed star of outer radius r, point up (y down, as on screen). */
function star5(px: number, py: number, r: number, inner: number) {
  const k1x = 0.809016994375;
  const k1y = -0.587785252292;
  let x = Math.abs(px);
  let y = -py;
  let d = Math.max(k1x * x + k1y * y, 0) * 2;
  x -= d * k1x;
  y -= d * k1y;
  d = Math.max(-k1x * x + k1y * y, 0) * 2;
  x += d * k1x;
  y -= d * k1y;
  x = Math.abs(x);
  y -= r;
  const bax = inner * -k1y;
  const bay = inner * k1x - 1;
  const h = clamp((x * bax + y * bay) / (bax * bax + bay * bay), 0, r);
  return Math.hypot(x - bax * h, y - bay * h) * Math.sign(y * bax - x * bay);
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

  // ---------- Christmas ----------

  /** Soft flakes in two sizes: many small ones and a few large, nearer ones. */
  snowfall(x, y, _t, c) {
    let a = 0;
    for (const [p, small, large, chance, seed] of [
      [17, 0.7, 1.5, 0.75, 1],
      [46, 1.8, 3.3, 0.6, 2],
    ]) {
      const flake = scatter(x, y, p, large + 1.5, chance, seed);
      if (!flake) continue;
      const R = small + (large - small) * flake.r;
      a = Math.max(a, smooth(R + 1.1, R - 0.7, Math.hypot(x - flake.cx, y - flake.cy)) * (0.55 + 0.45 * flake.r));
    }
    return mix(c, mark(c, 0.4), a);
  },
  /** Six-armed flakes, each with a pair of side branches, at random sizes and turns. */
  snowflakes(x, y, _t, c, ramp, H) {
    const flake = scatter(x, y, 34, 10, 0.5);
    if (!flake) return c;
    const R = 5 + 4.5 * flake.r;
    const dx = x - flake.cx;
    const dy = y - flake.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > R + 1.5) return c;
    // Fold into one 60° sector around an arm lying along the x axis.
    const angle = wrap(Math.atan2(dy, dx) + flake.r * Math.PI, Math.PI / 3) - Math.PI / 6;
    const u = dist * Math.cos(angle);
    const v = Math.abs(dist * Math.sin(angle));
    const d = Math.min(segment(u, v, 0, 0, R, 0), segment(u, v, R * 0.5, 0, R * 0.75, R * 0.22));
    return mix(c, mark(ramp(flake.cy / H), 0.36), smooth(1.15, 0.35, d));
  },
  /** A woven sett: dark and light bands both ways, with a 2/2 twill where they cross. */
  tartan(x, y, _t, c) {
    const band = (u: number) => {
      const v = wrap(u, 48);
      return v < 14 ? -0.34 : v >= 22 && v < 24 ? 0.55 : v >= 32 && v < 38 ? -0.16 : v >= 43 && v < 44 ? 0.35 : 0;
    };
    const across = band(y);
    const down = band(x + 7);
    const twill = wrap(Math.floor(x) + Math.floor(y), 4) < 2 ? across : down;
    const k = (across + down) * 0.5 + twill * 0.25;
    return k >= 0 ? mix(c, mark(c, 0.34), clamp(k)) : mix(c, BLACK, -k);
  },
  /** Broad diagonal stripes with a thin one between, like the twist of a candy cane. */
  "candy-stripes"(x, y, _t, c) {
    const v = wrap((x - y) * Math.SQRT1_2, 28);
    const broad = smooth(-0.6, 0.6, v) * smooth(12.6, 11.4, v);
    const thin = smooth(1.4, 0.5, Math.abs(v - 19));
    return mix(c, mark(c, 0.26), Math.max(broad, thin * 0.8));
  },
  /** Hanging ornaments: a thread, a cap and a shaded ball with a glint. */
  baubles(x, y, _t, c, ramp, H) {
    const p = 44;
    const row = Math.floor(y / p);
    const off = row % 2 ? p / 2 : 0;
    const gx = Math.floor((x - off) / p);
    if (hash(gx, row) > 0.62) return c;
    const R = 6.5 + 4 * hash(gx + 11, row * 5);
    const cx = gx * p + off + p / 2;
    const cy = row * p + p - R - 3 - (p - 2 * R - 12) * hash(gx * 2, row + 9);
    const cc = ramp(cy / H);
    const dx = x - cx;
    const dy = y - cy;
    const ball = smooth(R + 0.6, R - 0.6, Math.hypot(dx, dy));
    const cap = Math.abs(dx) < R * 0.28 && dy > -R - 2.6 && dy < -R + 1 ? 1 : 0;
    const thread = smooth(0.9, 0.2, Math.abs(dx)) * (y > row * p && dy < -R - 2.6 ? 1 : 0);
    if (!ball && !cap && !thread) return c;
    const lit = mix(mark(cc, 0.3), BLACK, clamp((dx * 0.55 + dy * 0.65) / R) * 0.28);
    const glint = smooth(R * 0.26, R * 0.1, Math.hypot(dx + R * 0.38, dy + R * 0.38));
    const body = mix(lit, mark(cc, 0.55), glint);
    return mix(mix(c, mark(cc, 0.42), Math.max(cap, thread * 0.6)), body, ball);
  },
  /** Knitted stitches: columns of Vs, each leg a slanted, rounded loop. */
  knit(x, y, _t, c) {
    const w = 10;
    const h = 9;
    const u = wrap(x, w);
    const v = wrap(y, h);
    const lu = u < w / 2 ? u : w - u;
    // The leg's own axes, leaning in towards the V's point at the bottom.
    const px = lu - w * 0.27;
    const py = v - h * 0.5;
    const s = Math.sin(0.5);
    const k = Math.cos(0.5);
    const along = px * s + py * k;
    const across = px * k - py * s;
    const e = Math.hypot(along / (h * 0.62), across / (w * 0.23));
    const loop = smooth(1.08, 0.86, e);
    const puff = 1 - clamp(e);
    return mix(mix(c, BLACK, 0.3), mix(c, mark(c, 0.26), 0.35 + 0.65 * puff), loop);
  },
  /** Piped icing: rows of scallops with a dot where each pair meets. */
  icing(x, y, _t, c) {
    const p = 18;
    const gap = 26;
    const row = Math.floor(y / gap);
    const y0 = row * gap + 6;
    const off = row % 2 ? p / 2 : 0;
    const lx = wrap(x - off, p);
    const dy = y - y0;
    const arc = dy >= 0 ? Math.abs(Math.hypot(lx - p / 2, dy) - p / 2) : Math.hypot(Math.min(lx, p - lx), dy);
    const dot = Math.hypot(Math.min(lx, p - lx), dy) - 1.9;
    const a = Math.max(smooth(1.5, 0.6, arc), smooth(0.6, -0.6, dot));
    return mix(c, mark(c, 0.34), a);
  },
  /** Strings of lights swagged across the page, each bulb glowing. */
  "fairy-lights"(x, y, _t, c, ramp) {
    const gap = 60;
    const span = 140;
    const sag = 16;
    const row = Math.floor((y + 16) / gap);
    const shift = row * 47;
    const u = wrap(x + shift, span) / span;
    const wireY = row * gap + sag * (1 - (2 * u - 1) ** 2);
    const wire = smooth(0.9, 0.2, Math.abs(y - wireY));
    // Bulbs every 20px along the string, hanging just below it.
    const step = 20;
    const bx = Math.round((x + shift) / step) * step - shift;
    const bu = wrap(bx + shift, span) / span;
    const by = row * gap + sag * (1 - (2 * bu - 1) ** 2) + 3;
    const d = Math.hypot(x - bx, y - by);
    const power = 0.55 + 0.45 * hash(Math.round((x + shift) / step), row);
    const glowColour = lightEnd(ramp);
    const core = smooth(2.6, 1.6, d);
    const glow = Math.exp(-(d * d) / 42) * 0.55 * power;
    const out = mix(c, mark(c, 0.3), wire * 0.8);
    return mix(mix(out, mix(glowColour, WHITE, 0.15), glow), mix(glowColour, WHITE, 0.55), core * power);
  },
  /** Sprigs of holly: two scalloped leaves with a vein, and three berries. */
  holly(x, y, _t, c, ramp, H) {
    const sprig = scatter(x, y, 40, 17, 0.55, 3);
    if (!sprig) return c;
    const cc = ramp(sprig.cy / H);
    const dx = x - sprig.cx;
    const dy = y - sprig.cy;
    if (dx * dx + dy * dy > 18 * 18) return c;
    const turn = (sprig.r - 0.5) * 1.4;
    let leaf = 0;
    let vein = 0;
    for (const side of [-1, 1]) {
      const a = turn + side * 0.75 - Math.PI / 2;
      const ax = Math.cos(a);
      const ay = Math.sin(a);
      const along = dx * ax + dy * ay - 7.5;
      const across = -dx * ay + dy * ax;
      const s = clamp(Math.abs(along) / 7.5);
      const width = 4.4 * Math.sqrt(1 - s * s) * (0.72 + 0.36 * Math.abs(Math.cos(along * 0.85)));
      leaf = Math.max(leaf, smooth(0.6, -0.6, Math.abs(across) - width) * smooth(8.2, 7.4, Math.abs(along)));
      vein = Math.max(vein, smooth(0.7, 0.2, Math.abs(across)) * smooth(7, 5.5, Math.abs(along)));
    }
    // Berries in the gradient's brightest colour, ringed in shadow so they hold on any tone.
    let berry = 0;
    let rim = 0;
    let shine = 0;
    for (const [bx, by] of [
      [-2.2, 1.6],
      [2.2, 1.6],
      [0, -1.1],
    ]) {
      const d = Math.hypot(dx - bx, dy - by);
      berry = Math.max(berry, smooth(2.9, 2.1, d));
      rim = Math.max(rim, smooth(3.6, 2.9, d) * smooth(1.9, 2.6, d));
      shine = Math.max(shine, smooth(1, 0.4, Math.hypot(dx - bx + 0.8, dy - by + 0.8)));
    }
    const leafColour = mix(mark(cc, 0.24), mix(c, BLACK, 0.25), vein * 0.8);
    const red = vivid(ramp);
    const out = mix(mix(c, leafColour, leaf), mix(c, BLACK, 0.4), rim);
    return mix(out, mix(mix(red, WHITE, 0.12), WHITE, shine * 0.6), berry);
  },
  /** Five-pointed stars of every size, with pinprick stars between. */
  stars(x, y, _t, c, ramp, H) {
    const big = scatter(x, y, 38, 9, 0.5, 4);
    let a = 0;
    let cc = c;
    if (big) {
      const R = 3.5 + 4.5 * big.r;
      a = smooth(0.6, -0.6, star5(x - big.cx, y - big.cy, R, 0.42));
      cc = ramp(big.cy / H);
    }
    const tiny = scatter(x, y, 13, 2, 0.28, 5);
    if (tiny) a = Math.max(a, smooth(1.3, 0.3, Math.hypot(x - tiny.cx, y - tiny.cy)) * (0.4 + 0.6 * tiny.r));
    return mix(c, mark(cc, 0.42), a);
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
