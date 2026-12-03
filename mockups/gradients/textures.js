/*
 * Twenty textured gradients, drawn on a canvas. Each is five colour stops (0, 25, 50, 75, 100%)
 * running top to bottom, plus one texture. Stops and texture settings come from the
 * "20 textured gradients" set by @heydamir; the textures are re-drawn here, not copied.
 *
 * paintTexture(canvas, gradient, { width, height }) fills the canvas. Used by the deck (swatches)
 * and by the screenshot script (injected behind the real app pages).
 */
(function (global) {
  const GRADIENTS = [
    { id: "indigo-hour", name: "Indigo hour", effect: "hatching", setting: "period 11 px", stops: ["#23284e", "#403c6e", "#826897", "#dca29e", "#f4c99e"] },
    { id: "cedar-smoke", name: "Cedar smoke", effect: "flow lines", setting: "spacing 12 px", stops: ["#1e1a17", "#3a312a", "#685c50", "#a09486", "#cec6b9"] },
    { id: "moon-haze", name: "Moon haze", effect: "film grain", setting: "5% lightness", stops: ["#3a404e", "#a19e99", "#e1d8c7", "#747883", "#222836"] },
    { id: "kyoto-dusk", name: "Kyoto dusk", effect: "digits", setting: "cell 16 px", stops: ["#0b1634", "#1e3c6e", "#8294a8", "#ebae7f", "#e76c28"] },
    { id: "harbor-dawn", name: "Harbor dawn", effect: "ring halftone", setting: "cell 13 px", stops: ["#0f1a30", "#253952", "#61687b", "#b18886", "#d9ab9e"] },
    { id: "moss-light", name: "Moss light", effect: "engraving", setting: "3 layers at 9 px", stops: ["#dfe3d4", "#a7b79c", "#5e765e", "#223225", "#080d09"] },
    { id: "yuzu-grove", name: "Yuzu grove", effect: "triangle dots", setting: "cell 18 px", stops: ["#f3efd2", "#e8dea1", "#cec76f", "#99a455", "#5c6e3c"] },
    { id: "aurora-field", name: "Aurora field", effect: "LED matrix", setting: "pitch 13 px", stops: ["#89aedb", "#9ac79e", "#487f48", "#0f271a", "#060807"] },
    { id: "sage-horizon", name: "Sage horizon", effect: "hex dots", setting: "pitch 13 px", stops: ["#0e1a32", "#2b4872", "#7ca0c4", "#9dbb87", "#6f9558"] },
    { id: "kelp-forest", name: "Kelp forest", effect: "fluted glass", setting: "rib 14 px", stops: ["#08130f", "#15342f", "#52664d", "#a5a46e", "#e3d7a3"] },
    { id: "low-tide", name: "Low tide", effect: "wave lines", setting: "pitch 14 px", stops: ["#c9d5c7", "#87b1ad", "#3d767d", "#173d4a", "#091a24"] },
    { id: "fuji-morning", name: "Fuji morning", effect: "contour bands", setting: "5.5% lightness", stops: ["#f4eae1", "#ecc8b8", "#c0b6be", "#7a89a8", "#3e4f7a"] },
    { id: "snow-country", name: "Snow country", effect: "ascii", setting: "ramp .:-=+*#%@", stops: ["#d6d9de", "#c6cdd5", "#9ba2ac", "#595f6b", "#252932"] },
    { id: "lantern-dusk", name: "Lantern dusk", effect: "braille", setting: "dot pitch 7 px", stops: ["#28334f", "#656379", "#c1ac99", "#bea6a4", "#8f939e"] },
    { id: "tottori-dunes", name: "Tottori dunes", effect: "mezzotint", setting: "grain 4 px", stops: ["#1a2b49", "#486285", "#b2b4af", "#cda371", "#a8733f"] },
    { id: "autumn-ridge", name: "Autumn ridge", effect: "diamond dots", setting: "cell 13 px", stops: ["#24150e", "#5d2e1c", "#a45630", "#d38d5c", "#eac18d"] },
    { id: "persimmon-haze", name: "Persimmon haze", effect: "Bayer dither", setting: "8×8 at 5 px", stops: ["#c3ccd3", "#d3bfb8", "#e0a690", "#e28157", "#d55530"] },
    { id: "plum-ember", name: "Plum ember", effect: "pixel dither", setting: "cell 10 px", stops: ["#290e15", "#8f302a", "#bc866c", "#8cbbc3", "#d9d3dd"] },
    { id: "shrine-gate", name: "Shrine gate", effect: "CRT scanlines", setting: "triad 18 px", stops: ["#10121e", "#2d1827", "#7c2d32", "#c57b72", "#e2d3ce"] },
    { id: "red-horizon", name: "Red horizon", effect: "halftone", setting: "14 px at 45°", stops: ["#0b0b0b", "#7a2721", "#d6575e", "#eeb0bd", "#c2c7cd"] },
  ];

  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const smooth = (e0, e1, v) => {
    const t = clamp((v - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  const lum = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const WHITE = [255, 255, 255];
  const BLACK = [0, 0, 0];
  // A mark one step off the base: lighter on most tones, darker on very light ones.
  const mark = (c, k = 0.2) => mix(mix(c, WHITE, k), mix(c, BLACK, k * 0.7), smooth(0.68, 0.86, lum(c)));
  // Stable per-cell noise.
  const hash = (x, y) => {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];

  function ramp(stops) {
    const cs = stops.map(hex);
    return (t) => {
      t = clamp(t) * (cs.length - 1);
      const i = Math.min(Math.floor(t), cs.length - 2);
      return mix(cs[i], cs[i + 1], t - i);
    };
  }

  // Per-pixel textures: (x, y, t, base, grad, H) -> colour.
  const PIXEL = {
    hatching(x, y, t, c) {
      const p = 11;
      const u = ((x + y) / Math.SQRT2) % p;
      const d = Math.abs(u - p / 2);
      const w = 0.9 + 1.8 * lum(c);
      return mix(c, mark(c, 0.24), smooth(w + 0.7, w - 0.7, d));
    },
    "flow lines"(x, y, t, c) {
      const v = y + 7 * Math.sin(x / 95 + y / 160) + 4 * Math.sin(x / 41 - y / 70) + 2 * Math.sin(x / 13 + y / 30);
      const d = Math.abs((((v % 12) + 12) % 12) - 6);
      return mix(c, mark(c, 0.22), smooth(1.3, 0.3, d));
    },
    "film grain"(x, y, t, c) {
      const n = (hash(x, y) - 0.5) * 2 * 0.05 * 255 * 1.6;
      return [c[0] + n, c[1] + n, c[2] + n];
    },
    "ring halftone"(x, y, t, c, grad, H) {
      const p = 13;
      const cx = Math.floor(x / p) * p + p / 2, cy = Math.floor(y / p) * p + p / 2;
      const cc = grad(cy / H);
      const r = Math.hypot(x - cx, y - cy);
      const R = 1.5 + 4 * lum(cc);
      return mix(c, mark(cc, 0.26), smooth(1.3, 0.4, Math.abs(r - R)));
    },
    engraving(x, y, t, c) {
      const dark = 1 - lum(c);
      let a = 0;
      const angles = [0, Math.PI / 3, -Math.PI / 3];
      for (let k = 0; k < 3; k++) {
        const w = clamp(dark * 3.2 - k * 0.9, 0, 1) * 1.6;
        if (w <= 0) continue;
        const u = x * Math.sin(angles[k]) + y * Math.cos(angles[k]);
        const d = Math.abs((((u % 9) + 9) % 9) - 4.5);
        a = Math.max(a, smooth(w + 0.5, w - 0.5, d));
      }
      return mix(c, mix(mix(c, WHITE, 0.16), mix(c, BLACK, 0.3), smooth(0.35, 0.6, lum(c))), a);
    },
    "triangle dots"(x, y, t, c, grad, H) {
      const p = 18;
      const cx = Math.floor(x / p) * p + p / 2, cy = Math.floor(y / p) * p + p / 2;
      const cc = grad(cy / H);
      const s = 2.5 + 5.5 * (1 - lum(cc) * 0.6);
      const dx = Math.abs(x - cx), dy = y - cy;
      const d = Math.max(dx * 0.866 + dy * 0.5, -dy) - s * 0.5;
      return mix(c, mark(cc, 0.2), smooth(0.6, -0.6, d));
    },
    "LED matrix"(x, y, t, c, grad, H) {
      const p = 13;
      const cy = Math.floor(y / p) * p + p / 2;
      const cc = grad(cy / H);
      const dx = Math.abs((x % p) - p / 2), dy = Math.abs((y % p) - p / 2);
      const d = Math.hypot(Math.max(dx - 2.5, 0), Math.max(dy - 2.5, 0)) - 2;
      return mix(mix(cc, BLACK, 0.45), mix(cc, WHITE, 0.06), smooth(0.7, -0.7, d));
    },
    "hex dots"(x, y, t, c, grad, H) {
      const p = 13, rh = p * 0.866;
      const row = Math.floor(y / rh);
      const off = row % 2 ? p / 2 : 0;
      const cx = Math.floor((x - off) / p) * p + p / 2 + off, cy = row * rh + rh / 2;
      const cc = grad(cy / H);
      const R = 1.4 + 3.4 * lum(cc);
      return mix(c, mark(cc, 0.24), smooth(R + 0.6, R - 0.6, Math.hypot(x - cx, y - cy)));
    },
    "fluted glass"(x, y, t, c, grad, H) {
      const p = 14;
      const u = (x % p) / p;
      const shifted = grad(t + (u - 0.5) * 0.05);
      const shade = 0.82 + 0.3 * Math.sin(u * Math.PI);
      let out = shifted.map((v) => v * shade);
      out = mix(out, WHITE, 0.14 * smooth(0.08, 0, Math.abs(u - 0.28)));
      return out;
    },
    "wave lines"(x, y, t, c) {
      const v = y + 4.5 * Math.sin(x / 38 + y / 210);
      const d = Math.abs((((v % 14) + 14) % 14) - 7);
      return mix(c, mark(c, 0.24), smooth(1.2, 0.3, d));
    },
    "contour bands"(x, y, t, c, grad) {
      const n = 0.022 * Math.sin(x / 120 + Math.sin(y / 90)) + 0.014 * Math.sin(x / 47 - y / 63) + 0.01 * Math.sin(x / 23 + y / 41);
      const tt = t + n;
      const steps = 18;
      const f = tt * steps;
      const band = Math.floor(f);
      const edge = Math.min(f - band, band + 1 - f);
      const flat = grad((band + 0.5) / steps);
      return mix(flat, mark(flat, 0.14), smooth(0.05, 0.0, edge));
    },
    braille(x, y, t, c, grad, H) {
      const p = 7;
      const gx = Math.floor(x / p), gy = Math.floor(y / p);
      const cx = gx * p + p / 2, cy = gy * p + p / 2;
      const cc = grad(cy / H);
      // 2 × 4 braille cells with a gap between characters.
      if (gx % 3 === 2 || gy % 5 === 4) return c;
      const on = hash(gx, gy) < 0.2 + 0.55 * lum(cc);
      if (!on) return c;
      return mix(c, mark(cc, 0.26), smooth(1.9, 1.0, Math.hypot(x - cx, y - cy)));
    },
    mezzotint(x, y, t, c) {
      const gx = Math.floor(x / 2), gy = Math.floor(y / 2);
      const n = (hash(gx, gy) + hash(Math.floor(x / 4) + 7, Math.floor(y / 4) + 3)) / 2;
      const density = 0.12 + 0.4 * lum(c);
      return n > 1 - density ? mark(c, 0.2) : n < 0.08 ? mix(c, BLACK, 0.12) : c;
    },
    "diamond dots"(x, y, t, c, grad, H) {
      const p = 13;
      const cx = Math.floor(x / p) * p + p / 2, cy = Math.floor(y / p) * p + p / 2;
      const cc = grad(cy / H);
      const s = 1.5 + 4.6 * lum(cc);
      const d = (Math.abs(x - cx) + Math.abs(y - cy)) / Math.SQRT2 - s / Math.SQRT2;
      return mix(c, mark(cc, 0.24), smooth(0.6, -0.6, d));
    },
    "Bayer dither"(x, y, t, c, grad) {
      const levels = 7;
      const f = t * (levels - 1);
      const lo = Math.floor(f);
      const bx = Math.floor(x / 5) % 8, by = Math.floor(y / 5) % 8;
      const th = (BAYER[by * 8 + bx] + 0.5) / 64;
      return grad((f - lo > th ? lo + 1 : lo) / (levels - 1));
    },
    "pixel dither"(x, y, t, c, grad) {
      const levels = 16;
      const f = t * (levels - 1);
      const lo = Math.floor(f);
      const th = hash(Math.floor(x / 10), Math.floor(y / 10));
      return grad((f - lo > th ? lo + 1 : lo) / (levels - 1));
    },
    "CRT scanlines"(x, y, t, c) {
      const stripe = Math.floor((x % 18) / 6);
      const gain = [0.92, 0.92, 0.92];
      gain[stripe] = 1.1;
      const scan = y % 3 === 2 ? 0.8 : 1;
      return [c[0] * gain[0] * scan, c[1] * gain[1] * scan, c[2] * gain[2] * scan];
    },
    halftone(x, y, t, c, grad, H) {
      const p = 14, s = Math.SQRT1_2;
      const u = (x + y) * s, v = (y - x) * s;
      const cu = Math.floor(u / p) * p + p / 2, cv = Math.floor(v / p) * p + p / 2;
      const cy = (cu + cv) * s;
      const cc = grad(cy / H);
      const R = (p / 2) * Math.sqrt(0.08 + 0.62 * lum(cc));
      return mix(c, mark(cc, 0.22), smooth(R + 0.6, R - 0.6, Math.hypot(u - cu, v - cv)));
    },
  };

  // Text textures: gradient first, then characters on a grid.
  function drawText(ctx, g, grad, W, H) {
    const isDigits = g.effect === "digits";
    const cw = isDigits ? 16 : 10, ch = isDigits ? 16 : 14;
    const RAMP = " .:-=+*#%@";
    ctx.font = `${isDigits ? 11 : 12}px "JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let gy = 0; gy * ch < H; gy++) {
      for (let gx = 0; gx * cw < W; gx++) {
        const cx = gx * cw + cw / 2, cy = gy * ch + ch / 2;
        const c = grad(cy / H);
        const r = hash(gx, gy);
        let chr;
        if (isDigits) chr = String(Math.floor(r * 10));
        else {
          const level = clamp(lum(c) * 0.75 + (r - 0.5) * 0.35, 0, 0.999);
          chr = RAMP[Math.floor(level * RAMP.length)];
        }
        if (chr === " ") continue;
        const m = mark(c, isDigits ? 0.3 : 0.32);
        ctx.fillStyle = `rgb(${m[0] | 0},${m[1] | 0},${m[2] | 0})`;
        ctx.globalAlpha = isDigits ? 0.35 + 0.45 * lum(c) : 0.9;
        ctx.fillText(chr, cx, cy);
      }
    }
    ctx.globalAlpha = 1;
  }

  function paintTexture(canvas, g, { width, height, scale = 1 } = {}) {
    const W = width ?? canvas.width, H = height ?? canvas.height;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    const grad = ramp(g.stops);
    const fn = PIXEL[g.effect];
    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const t = y / Math.max(H - 1, 1);
      const base = grad(t);
      const sy = y / scale;
      for (let x = 0; x < W; x++) {
        const c = fn ? fn(x / scale, sy, t, base, grad, H / scale) : base;
        const i = (y * W + x) * 4;
        d[i] = c[0];
        d[i + 1] = c[1];
        d[i + 2] = c[2];
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (!fn) drawText(ctx, g, grad, W, H);
    return canvas;
  }

  global.TEXTURED_GRADIENTS = GRADIENTS;
  global.paintTexture = paintTexture;
})(typeof window !== "undefined" ? window : globalThis);
