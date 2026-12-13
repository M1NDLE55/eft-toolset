#!/usr/bin/env node
/**
 * Builds the gradient colour palettes (Settings → Appearance → Colours) from textured gradients:
 * five colour stops each, top to bottom, plus a texture. The first 20 stops and texture settings
 * come from the "20 textured gradients" set by @heydamir; the Christmas set after them has its own
 * festive textures (snowfall, tartan, fairy lights…).
 *
 * Each gradient becomes the same --color-* tokens Rustic (globals.css) and Steel
 * (appearance/steel.css) define. Lightness follows those palettes' ramps so contrast stays where it
 * is; hue and chroma come from the gradient:
 *   surfaces and lines  the darkest stop, lightly tinted
 *   ink                 greys leaning towards the lightest stop
 *   ink-title           the lightest stop
 *   accent family       the most colourful stop, moved into a readable lightness band
 *
 * Rustic and Steel keep their own hand-made tokens (globals.css, appearance/steel.css) but get a
 * gradient and texture too (BUILT_IN below), in the same colours, for the Smoked glass background.
 *
 * Writes:
 *   src/app/lib/settings/gradient-palettes.ts  the gradients and their tokens, for the app
 *   src/app/appearance/gradients.css           html[data-palette="<id>"] token blocks, and the
 *                                              built-in palettes' backdrops
 *
 * Usage: node scripts/generate-gradient-palettes.mjs
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const GRADIENTS = [
  ["amber-ridge", "Amber ridge", "flow-lines", 12, ["#10110f", "#302f24", "#73613d", "#b99a60", "#342c20"]],
  ["indigo-hour", "Indigo hour", "hatching", 11, ["#23284e", "#403c6e", "#826897", "#dca29e", "#f4c99e"]],
  ["cedar-smoke", "Cedar smoke", "flow-lines", 12, ["#1e1a17", "#3a312a", "#685c50", "#a09486", "#cec6b9"]],
  ["moon-haze", "Moon haze", "film-grain", 5, ["#3a404e", "#a19e99", "#e1d8c7", "#747883", "#222836"]],
  ["kyoto-dusk", "Kyoto dusk", "digits", 16, ["#0b1634", "#1e3c6e", "#8294a8", "#ebae7f", "#e76c28"]],
  ["harbor-dawn", "Harbor dawn", "ring-halftone", 13, ["#0f1a30", "#253952", "#61687b", "#b18886", "#d9ab9e"]],
  ["moss-light", "Moss light", "engraving", 9, ["#dfe3d4", "#a7b79c", "#5e765e", "#223225", "#080d09"]],
  ["yuzu-grove", "Yuzu grove", "triangle-dots", 18, ["#f3efd2", "#e8dea1", "#cec76f", "#99a455", "#5c6e3c"]],
  ["aurora-field", "Aurora field", "led-matrix", 13, ["#89aedb", "#9ac79e", "#487f48", "#0f271a", "#060807"]],
  ["sage-horizon", "Sage horizon", "hex-dots", 13, ["#0e1a32", "#2b4872", "#7ca0c4", "#9dbb87", "#6f9558"]],
  ["kelp-forest", "Kelp forest", "fluted-glass", 14, ["#08130f", "#15342f", "#52664d", "#a5a46e", "#e3d7a3"]],
  ["low-tide", "Low tide", "wave-lines", 14, ["#c9d5c7", "#87b1ad", "#3d767d", "#173d4a", "#091a24"]],
  ["fuji-morning", "Fuji morning", "contour-bands", 5.5, ["#f4eae1", "#ecc8b8", "#c0b6be", "#7a89a8", "#3e4f7a"]],
  ["snow-country", "Snow country", "ascii", 14, ["#d6d9de", "#c6cdd5", "#9ba2ac", "#595f6b", "#252932"]],
  ["lantern-dusk", "Lantern dusk", "braille", 7, ["#28334f", "#656379", "#c1ac99", "#bea6a4", "#8f939e"]],
  ["tottori-dunes", "Tottori dunes", "mezzotint", 4, ["#1a2b49", "#486285", "#b2b4af", "#cda371", "#a8733f"]],
  ["autumn-ridge", "Autumn ridge", "diamond-dots", 13, ["#24150e", "#5d2e1c", "#a45630", "#d38d5c", "#eac18d"]],
  ["persimmon-haze", "Persimmon haze", "bayer-dither", 5, ["#c3ccd3", "#d3bfb8", "#e0a690", "#e28157", "#d55530"]],
  ["plum-ember", "Plum ember", "pixel-dither", 10, ["#290e15", "#8f302a", "#bc866c", "#8cbbc3", "#d9d3dd"]],
  ["shrine-gate", "Shrine gate", "crt-scanlines", 18, ["#10121e", "#2d1827", "#7c2d32", "#c57b72", "#e2d3ce"]],
  ["red-horizon", "Red horizon", "halftone", 14, ["#0b0b0b", "#7a2721", "#d6575e", "#eeb0bd", "#c2c7cd"]],
];

/** Shown under their own heading in Settings, after the set above. */
const CHRISTMAS = [
  ["silent-night", "Silent night", "snowfall", 17, ["#0a1024", "#16234a", "#2e4677", "#7f9cc4", "#dfe8f4"]],
  ["frosted-pine", "Frosted pine", "snowflakes", 34, ["#0b1a14", "#173a2b", "#2f5e45", "#8fb5a2", "#e8f2ee"]],
  ["highland-tartan", "Highland tartan", "tartan", 48, ["#1a0b0e", "#5c1420", "#9b2335", "#1f4a37", "#0e2420"]],
  ["candy-cane", "Candy cane", "candy-stripes", 28, ["#f6eeea", "#f0c6c4", "#d9545c", "#a3172a", "#4a0b14"]],
  ["mulled-wine", "Mulled wine", "baubles", 44, ["#1b0710", "#4a1024", "#7d1f35", "#c0603e", "#e9a35a"]],
  ["woolly-jumper", "Woolly jumper", "knit", 10, ["#2a0b10", "#8b1e2b", "#e8dcc8", "#2e5a3c", "#12291b"]],
  ["gingerbread", "Gingerbread", "icing", 18, ["#2b170c", "#5e3519", "#9a5f2f", "#c98e55", "#f1e2cc"]],
  ["fairy-lights", "Fairy lights", "fairy-lights", 20, ["#07090f", "#14182a", "#3a2c3a", "#b07a3a", "#f5d28a"]],
  ["holly-berry", "Holly berry", "holly", 40, ["#0c1a12", "#1d3b26", "#3e6b44", "#a8222f", "#e7c4b0"]],
  ["star-of-wonder", "Star of wonder", "stars", 38, ["#0a0a1f", "#1b1840", "#3d2e6b", "#b58a3c", "#f3dc9a"]],
];

/**
 * Rustic and Steel: [id, name, the rule their tokens sit under, texture, size, stops, base colour].
 * Their stops run from the palette's base up through its accent to its title ink.
 */
const BUILT_IN = [
  ["rustic", "Rustic", ":root", "film-grain", 5, ["#0e0e0e", "#2b2822", "#5f5541", "#9a8866", "#e6d9b8"], "#0e0e0e"],
  ["steel", "Steel", ':root[data-palette="steel"]', "engraving", 9, ["#14181b", "#2b343c", "#5c6872", "#8a949e", "#b8ab7d"], "#14181b"],
];

const toLin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLin = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklch(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16)));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
}

function hex(L, C, H) {
  // Reduce chroma until the colour fits in sRGB.
  let rgb;
  for (let i = 0; i < 40; i++) {
    const a = C * Math.cos((H * Math.PI) / 180);
    const b = C * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4)) break;
    C *= 0.92;
  }
  return "#" + rgb.map((v) => Math.round(Math.min(Math.max(fromLin(Math.min(Math.max(v, 0), 1)), 0), 1) * 255).toString(16).padStart(2, "0")).join("");
}

function tokens(stops) {
  const lch = stops.map(oklch);
  const dark = lch.reduce((a, b) => (b.L < a.L ? b : a));
  const light = lch.reduce((a, b) => (b.L > a.L ? b : a));
  const score = ({ L, C }) => C * (L >= 0.5 && L <= 0.88 ? 1 : 0.6);
  const accent = lch.reduce((a, b) => (score(b) > score(a) ? b : a));
  const t = {};

  const sh = dark.H;
  const sc = Math.min(dark.C * 0.7, 0.03);
  const surfaces = { well: 0.155, base: 0.185, panel: 0.215, raised: 0.245, "raised-2": 0.275, line: 0.285, "line-2": 0.34, "line-3": 0.41 };
  for (const [k, L] of Object.entries(surfaces)) t[k] = hex(L, sc * (0.8 + L), sh);

  const ih = light.C > 0.01 ? light.H : sh;
  const ic = Math.min(Math.max(light.C, sc) * 0.35, 0.018);
  const inks = { "ink-faint": 0.47, "ink-dim": 0.525, "ink-low": 0.585, "ink-muted": 0.65, "ink-mid": 0.7, "ink-soft": 0.75, "ink-body": 0.795, ink: 0.855, "ink-strong": 0.91, "ink-bright": 0.955 };
  for (const [k, L] of Object.entries(inks)) t[k] = hex(L, ic * (1.25 - L), ih);
  t["ink-title"] = hex(Math.max(light.L, 0.9), Math.min(light.C, 0.07), light.H);

  const aL = Math.min(Math.max(accent.L, 0.68), 0.8);
  const aC = Math.min(Math.max(accent.C, 0.045), 0.15);
  const ah = accent.H;
  t.accent = hex(aL, aC, ah);
  t["accent-hi"] = hex(Math.min(aL + 0.08, 0.88), aC * 1.05, ah);
  t["accent-gold"] = hex(Math.min(aL + 0.13, 0.92), aC * 1.08, ah);
  t["accent-dim"] = hex(aL - 0.12, aC * 0.85, ah);
  t["accent-muted"] = hex(0.45, aC * 0.7, ah);
  t["accent-line"] = hex(0.35, aC * 0.35, ah);
  t["accent-line-2"] = hex(0.4, aC * 0.4, ah);
  t["accent-wash"] = hex(0.255, aC * 0.25, ah);
  t["accent-deep"] = hex(0.22, aC * 0.15, ah);
  t["on-accent"] = hex(0.19, Math.min(sc, 0.02), sh);
  return t;
}

/** Relative luminance (WCAG) of a hex colour. */
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * How much of the gradient the smoked glass lets through (a backdrop brightness): enough that the
 * brightest part of the gradient, seen through the glass, stays dark under light text.
 */
const glassThrough = (stops) => Math.min(Math.max(0.1 / Math.max(...stops.map(luminance)), 0.14), 0.4).toFixed(3);


const UNITS = { "film-grain": "% lightness", "contour-bands": "% lightness" };
const builtIn = BUILT_IN.map(([id, name, selector, effect, size, stops, base]) => ({ id, name, selector, effect, size, unit: UNITS[effect] ?? "px", stops, base }));
const palettes = [...GRADIENTS.map((entry) => [...entry, "textured"]), ...CHRISTMAS.map((entry) => [...entry, "christmas"])].map(
  ([id, name, effect, size, stops, collection]) => ({ id, name, effect, size, unit: UNITS[effect] ?? "px", stops, collection, tokens: tokens(stops) })
);

const root = fileURLToPath(new URL("..", import.meta.url));
const banner = "Generated by scripts/generate-gradient-palettes.mjs. Edit that script, not this file.";

writeFileSync(
  `${root}src/app/lib/settings/gradient-palettes.ts`,
  `// ${banner}\n\nexport const GRADIENT_PALETTES = ${JSON.stringify(
    palettes.map(({ id, name, effect, size, unit, stops, collection, tokens: t }) => ({ id, name, effect, size, unit, stops, collection, base: t.base })),
    null,
    2
  )} as const;\n\n/** Rustic's and Steel's gradients: their tokens are their own, these only paint the Smoked glass background. */\nexport const BUILT_IN_GRADIENTS = ${JSON.stringify(
    Object.fromEntries(builtIn.map(({ id, name, effect, size, unit, stops, base }) => [id, { id, name, effect, size, unit, stops, collection: "built-in", base }])),
    null,
    2
  )} as const;\n`
);

writeFileSync(
  `${root}src/app/appearance/gradients.css`,
  `/*\n * ${banner}\n *\n * The gradient colour palettes, chosen under Settings → Appearance → Colours. Each matches the\n * shape of steel.css, plus what the Smoked glass background (texture.css) uses: --backdrop (the\n * gradient behind every page) and --glass-through (how much of it the glass lets through).\n */\n` +
    palettes
      .map(
        (p) =>
          `\n/* ${p.name} */\n:root[data-palette="${p.id}"] {\n` +
          Object.entries(p.tokens)
            .map(([k, v]) => `  --color-${k}: ${v};\n`)
            .join("") +
          `  --backdrop: linear-gradient(to bottom, ${p.stops.map((s, i) => `${s} ${i * 25}%`).join(", ")});\n` +
          `  --glass-through: ${glassThrough(p.stops)};\n}\n`
      )
      .join("") +
    builtIn
      .map(
        (p) =>
          `\n/* ${p.name}: its own tokens, this backdrop only */\n${p.selector} {\n` +
          `  --backdrop: linear-gradient(to bottom, ${p.stops.map((s, i) => `${s} ${i * 25}%`).join(", ")});\n` +
          `  --glass-through: ${glassThrough(p.stops)};\n}\n`
      )
      .join("")
);
console.log(`Wrote ${palettes.length} palettes.`);
