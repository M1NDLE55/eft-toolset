import type { StoreDefinition } from "@/app/lib/storage/versioned-store";
import { BUILT_IN_GRADIENTS, GRADIENT_PALETTES } from "./gradient-palettes";

/**
 * How the site looks, as five independent settings:
 * - Style: layout, type and navigation (Classic: top bar; Stash: left icon rail, title-bar panels).
 * - Colours: the palette every component draws from (globals.css tokens). Rustic and Steel, plus
 *   gradient palettes generated from textured gradients (scripts/generate-gradient-palettes.mjs),
 *   among them a Christmas set with festive textures.
 * - Background: Solid, or Smoked glass: the palette's gradient and texture behind every page, the
 *   page on a sheet of smoked glass. Rustic and Steel have a gradient for it too, in their own colours.
 * - Comfort: spacing and text size inside pages (Low: tighter; Medium: the original; High: roomier).
 * - Content width: how wide pages run (Compact: a centred column, item cards stacked; Full: wider pages,
 *   item cards across up to four columns).
 *
 * Each sets an attribute on <html> that src/app/appearance/*.css read; the default leaves it off,
 * so the stylesheet's own look applies. Kept free of React so the root layout can build its inline
 * script from it.
 */

type Option = { id: string; name: string; description: string };

export const STYLES = [
  { id: "stash", name: "Stash", description: "A left icon rail, panels with title bars and condensed labels, like the in-game stash." },
  { id: "classic", name: "Classic", description: "A top bar, bordered boxes and wide-tracked capitals." },
] as const satisfies readonly Option[];

const TEXTURE_NAMES: Record<(typeof GRADIENT_PALETTES)[number]["effect"], string> = {
  hatching: "Hatching",
  "flow-lines": "Flow lines",
  "film-grain": "Film grain",
  digits: "Digits",
  "ring-halftone": "Ring halftone",
  engraving: "Engraving",
  "triangle-dots": "Triangle dots",
  "led-matrix": "LED matrix",
  "hex-dots": "Hex dots",
  "fluted-glass": "Fluted glass",
  "wave-lines": "Wave lines",
  "contour-bands": "Contour bands",
  ascii: "ASCII",
  braille: "Braille",
  mezzotint: "Mezzotint",
  "diamond-dots": "Diamond dots",
  "bayer-dither": "Bayer dither",
  "pixel-dither": "Pixel dither",
  "crt-scanlines": "CRT scanlines",
  halftone: "Halftone",
  snowfall: "Snowfall",
  snowflakes: "Snowflakes",
  tartan: "Tartan",
  "candy-stripes": "Candy stripe",
  baubles: "Bauble",
  knit: "Knitted",
  icing: "Piped icing",
  "fairy-lights": "Fairy light",
  holly: "Holly",
  stars: "Starry",
};

type PaletteGradient = (typeof GRADIENT_PALETTES)[number] | (typeof BUILT_IN_GRADIENTS)[keyof typeof BUILT_IN_GRADIENTS];
/** `generated`: the colours come from the gradient (the tile shows it smooth); Rustic's and Steel's are hand-made. */
type PaletteOption = Option & { themeColor: string; swatch: readonly string[]; gradient: PaletteGradient; generated: boolean };

export const PALETTES = [
  {
    id: "rustic",
    name: "Rustic",
    description: "Near-black with a khaki accent.",
    themeColor: "#0e0e0e",
    swatch: ["#0e0e0e", "#131313", "#323232", "#888888", "#9a8866", "#e6d9b8"],
    gradient: BUILT_IN_GRADIENTS.rustic,
    generated: false,
  },
  {
    id: "steel",
    name: "Steel",
    description: "Cool steel greys with a pale military tan.",
    themeColor: "#14181b",
    swatch: ["#14181b", "#1b2025", "#343e48", "#8a949e", "#b8ab7d", "#e9ecee"],
    gradient: BUILT_IN_GRADIENTS.steel,
    generated: false,
  },
  ...GRADIENT_PALETTES.map((gradient) => ({
    id: gradient.id,
    name: gradient.name,
    description: `${TEXTURE_NAMES[gradient.effect]} texture`,
    themeColor: gradient.base,
    swatch: gradient.stops,
    gradient,
    generated: true,
  })),
] as const satisfies readonly PaletteOption[];

export const BACKGROUNDS = [
  { id: "solid", name: "Solid", description: "The palette's own dark background." },
  { id: "glass", name: "Smoked glass", description: "The bright gradient and texture behind every page, with the page on a sheet of smoked glass." },
] as const satisfies readonly Option[];

export const COMFORTS = [
  { id: "low", name: "Low", description: "Tighter spacing and slightly smaller text. The most on screen." },
  { id: "medium", name: "Medium", description: "The original spacing and text size." },
  { id: "high", name: "High", description: "More room around everything and slightly larger text." },
] as const satisfies readonly Option[];

export const WIDTHS = [
  { id: "compact", name: "Compact", description: "A narrower column in the middle of the screen. Item pages put prices in one row and stack the rest." },
  { id: "full", name: "Full", description: "Pages use more of a wide screen. Item pages spread their cards across up to four columns." },
] as const satisfies readonly Option[];

export type Style = (typeof STYLES)[number]["id"];
export type Palette = (typeof PALETTES)[number]["id"];
export type Comfort = (typeof COMFORTS)[number]["id"];
export type Background = (typeof BACKGROUNDS)[number]["id"];
export type Width = (typeof WIDTHS)[number]["id"];

/** The gradient behind a palette's Smoked glass background. */
export function paletteGradient(palette: Palette): PaletteGradient {
  return (PALETTES as readonly PaletteOption[]).find((entry) => entry.id === palette)!.gradient;
}

type Setting<T extends string> = {
  /** The attribute on <html> the appearance stylesheets key on; absent for the default. */
  attribute: string;
  defaultValue: T;
  values: readonly T[];
  store: StoreDefinition<T>;
};

function setting<T extends string>(name: string, options: readonly { id: T }[], defaultValue: T): Setting<T> {
  const values = options.map((option) => option.id);
  return {
    attribute: `data-${name}`,
    defaultValue,
    values,
    store: {
      key: `eft-toolset:settings:${name}`,
      version: 1,
      defaultValue: () => defaultValue,
      validate: (value: unknown): value is T => values.includes(value as T),
    },
  };
}

export const STYLE = setting<Style>("style", STYLES, "stash");
export const PALETTE = setting<Palette>("palette", PALETTES, "rustic");
export const COMFORT = setting<Comfort>("comfort", COMFORTS, "medium");
export const BACKGROUND = setting<Background>("background", BACKGROUNDS, "solid");
export const WIDTH = setting<Width>("width", WIDTHS, "compact");

const SETTINGS = [STYLE, PALETTE, COMFORT, BACKGROUND, WIDTH] as Setting<string>[];

function applyAttribute<T extends string>(root: HTMLElement, setting: Setting<T>, value: T) {
  if (value === setting.defaultValue) root.removeAttribute(setting.attribute);
  else root.setAttribute(setting.attribute, value);
}

export function applyStyle(root: HTMLElement, style: Style) {
  applyAttribute(root, STYLE, style);
}

/** Sets the colours on <html>, and the browser's theme colour to match the header. */
export function applyPalette(root: HTMLElement, palette: Palette) {
  applyAttribute(root, PALETTE, palette);
  const meta = root.ownerDocument.querySelector('meta[name="theme-color"]');
  meta?.setAttribute("content", PALETTES.find((entry) => entry.id === palette)!.themeColor);
}

export function applyComfort(root: HTMLElement, comfort: Comfort) {
  applyAttribute(root, COMFORT, comfort);
}

export function applyBackground(root: HTMLElement, background: Background) {
  applyAttribute(root, BACKGROUND, background);
}

export function applyWidth(root: HTMLElement, width: Width) {
  applyAttribute(root, WIDTH, width);
}

/**
 * The retired Content size setting (percent of the original design, default 125). A size someone
 * picked becomes the nearest comfort level, once, unless they have already chosen one.
 */
export const LEGACY_CONTENT_SCALE_KEY = "eft-toolset:settings:content-scale";
export const COMFORT_FROM_CONTENT_SCALE: Record<string, Comfort> = { "100": "low", "112.5": "low", "137.5": "high", "150": "high" };

/**
 * The blocking script in <head>: applies the saved style, colours, comfort, background and content width before the body is
 * parsed, so the page never paints in the wrong look. Only a known, non-default value is applied
 * (the theme-color meta follows once React runs). Mirrors the store's `{ version, data }` envelope.
 * It first moves a saved Content size onto Comfort and removes it, so the stores React reads at
 * hydration already agree with the page.
 */
export function appearanceScript() {
  const entries = SETTINGS.map((entry) => [entry.store.key, entry.store.version, entry.attribute, entry.values.filter((value) => value !== entry.defaultValue)]);
  const legacy = [LEGACY_CONTENT_SCALE_KEY, COMFORT.store.key, COMFORT.store.version, COMFORT_FROM_CONTENT_SCALE];
  return `(function(){var d=document.documentElement,l=localStorage;function r(k,n){var v=JSON.parse(l.getItem(k)||"null");return v&&typeof v==="object"?(v.version===n?v.data:null):v}try{var m=${JSON.stringify(legacy)};if(l.getItem(m[0])!==null){var c=null;try{c=m[3][String(r(m[0],1))]}catch(x){}l.removeItem(m[0]);if(c&&l.getItem(m[1])===null)l.setItem(m[1],JSON.stringify({version:m[2],data:c}))}}catch(x){}${JSON.stringify(entries)}.forEach(function(e){try{var s=r(e[0],e[1]);if(e[3].indexOf(s)>-1)d.setAttribute(e[2],s)}catch(x){}})})()`;
}
