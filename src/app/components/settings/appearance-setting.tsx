"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  applyBackground,
  applyComfort,
  applyPalette,
  applyStyle,
  applyWidth,
  BACKGROUND,
  BACKGROUNDS,
  COMFORT,
  COMFORTS,
  PALETTE,
  PALETTES,
  paletteGradient,
  STYLE,
  STYLES,
  WIDTH,
  WIDTHS,
  type Background,
  type Comfort,
  type Palette,
  type Style,
  type Width,
} from "@/app/lib/settings/appearance";
import { paintTexture } from "@/app/lib/appearance/texture";
import { setBackground, setComfort, setPalette, setStyle, setWidth, useBackground, useComfort, usePalette, useStyle, useWidth } from "@/app/lib/settings/store";
import { useHydrated } from "@/app/lib/storage/use-store";
import { cn } from "@/lib/utils";

const C = (token: string) => `var(--color-${token})`;

/** The two shells, drawn in whatever colours are chosen. */
function StylePreview({ style }: { style: Style }) {
  return (
    <svg viewBox="0 0 120 56" className="block h-auto w-full [&_*]:[vector-effect:non-scaling-stroke]" aria-hidden>
      <rect width="120" height="56" fill={C("base")} />
      {style === "classic" ? (
        <>
          <rect width="120" height="9" fill={C("well")} />
          <line x1="0" y1="9.5" x2="120" y2="9.5" stroke={C("line")} />
          <rect x="5" y="3.5" width="12" height="2" fill={C("ink-strong")} />
          <rect x="23" y="3.5" width="9" height="2" fill={C("accent-hi")} />
          {[36, 49, 62].map((x) => (
            <rect key={x} x={x} y="3.5" width="9" height="2" fill={C("ink-muted")} />
          ))}
          <rect x="8" y="15" width="104" height="11" fill={C("panel")} stroke={C("line-2")} />
          <rect x="12" y="19" width="20" height="2" fill={C("accent")} />
          <rect x="8" y="30" width="50" height="22" fill={C("panel")} stroke={C("line-2")} />
          <rect x="62" y="30" width="50" height="22" fill={C("panel")} stroke={C("line-2")} />
        </>
      ) : (
        <>
          <rect width="14" height="56" fill={C("well")} />
          <line x1="14.5" y1="0" x2="14.5" y2="56" stroke={C("line-2")} />
          {[7, 16, 25, 34].map((y, index) => (
            <rect key={y} x="4.5" y={y} width="5" height="5" fill={index === 0 ? C("accent-hi") : C("ink-muted")} />
          ))}
          <rect x="18" y="4" width="47" height="48" fill={C("panel")} stroke={C("line-2")} />
          <rect x="18" y="4" width="47" height="5" fill={C("raised")} />
          <rect x="68" y="4" width="48" height="22" fill={C("panel")} stroke={C("line-2")} />
          <rect x="68" y="4" width="48" height="5" fill={C("raised")} />
          <rect x="68" y="29" width="48" height="23" fill={C("panel")} stroke={C("line-2")} />
          <rect x="68" y="29" width="48" height="5" fill={C("raised")} />
          {[0, 1, 2].map((index) => (
            <rect key={index} x={22 + index * 13} y="14" width="11" height="11" fill={C("raised-2")} stroke={C("line-3")} />
          ))}
        </>
      )}
    </svg>
  );
}

/** Rows of a list at each comfort level: spacing and text size together. */
function ComfortPreview({ comfort }: { comfort: Comfort }) {
  const { gap, bar, rows } = { low: { gap: 7, bar: 2, rows: 5 }, medium: { gap: 9, bar: 2.5, rows: 4 }, high: { gap: 12, bar: 3, rows: 3 } }[comfort];
  return (
    <svg viewBox="0 0 60 40" className="block h-auto w-full [&_*]:[vector-effect:non-scaling-stroke]" aria-hidden>
      <rect width="60" height="40" fill={C("panel")} />
      {Array.from({ length: rows }, (_, index) => {
        const y = 4 + index * gap;
        return (
          <g key={index}>
            <rect x="5" y={y} width={22 + bar * 2} height={bar} fill={C("ink-soft")} />
            <rect x={44 - bar} y={y} width={11 + bar} height={bar} fill={C("ink-title")} />
            {index < rows - 1 && <line x1="5" x2="55" y1={y + gap / 2 + 0.5} y2={y + gap / 2 + 0.5} stroke={C("line")} />}
          </g>
        );
      })}
    </svg>
  );
}

/** A wide screen with the page's column in it: four cards across, or a centred column of prices and stacked cards. */
function WidthPreview({ width }: { width: Width }) {
  const full = width === "full";
  const [left, right] = full ? [6, 114] : [36, 84];
  const span = right - left;
  const card = (x: number, y: number, w: number, h: number) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} fill={C("panel")} stroke={C("line-2")} />;
  const quarter = (span - 3 * 2) / 4;
  const half = (span - 2) / 2;
  return (
    <svg viewBox="0 0 120 56" className="block h-auto w-full [&_*]:[vector-effect:non-scaling-stroke]" aria-hidden>
      <rect width="120" height="56" fill={C("base")} />
      <rect x={left} y="5" width={span * 0.55} height="4" fill={C("ink-title")} />
      {[0, 1, 2, 3].map((index) => card(left + index * (quarter + 2), 13, quarter, full ? 9 : 7))}
      {full ? (
        <>
          {card(left, 25, half, 16)}
          {card(left + half + 2, 25, quarter, 22)}
          {card(left + half + quarter + 4, 25, quarter, 10)}
        </>
      ) : (
        <>
          {card(left, 23, span, 12)}
          {card(left, 37, half, 15)}
          {card(left + half + 2, 37, half, 8)}
        </>
      )}
    </svg>
  );
}

/** A small live sample of the palette's texture, drawn on the main thread (it's tiny). */
function TextureSample({ palette }: { palette: Palette }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const gradient = paletteGradient(palette);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !gradient) return;
    const s = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(240 * s);
    canvas.height = Math.round(112 * s);
    paintTexture(ctx, gradient, canvas.width, canvas.height, s);
  }, [gradient]);
  return gradient ? <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden /> : null;
}

/** A page in each background, in the chosen colours: a title, an intro line and two panels. */
function BackgroundPreview({ background, palette }: { background: Background; palette: Palette }) {
  const glass = background === "glass";
  return (
    <span className="relative block aspect-[240/112] overflow-hidden bg-base">
      {background === "glass" && <TextureSample palette={palette} />}
      <span className={cn("absolute inset-x-[7%] bottom-0 top-[10%]", glass && "texture-glass-sample")}>
        <span className="absolute left-[6%] top-[9%] h-[9%] w-[34%] bg-ink-title" />
        <span className="absolute left-[6%] top-[23%] h-[5%] w-[52%] bg-ink-muted" />
        <span className="absolute left-[6%] top-[38%] bottom-[10%] w-[42%] border border-line-2 bg-panel" />
        <span className="absolute right-[6%] top-[38%] bottom-[10%] w-[42%] border border-line-2 bg-panel" />
        <span className="absolute left-[10%] top-[48%] h-[6%] w-[18%] bg-accent" />
      </span>
    </span>
  );
}

function Mark({ active }: { active: boolean }) {
  return (
    <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border", active ? "border-accent bg-accent text-on-accent" : "border-line-3")}>
      {active && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
    </span>
  );
}

function Option({ active, onChoose, preview, name, isDefault, description, disabled }: {
  active: boolean;
  onChoose: () => void;
  preview: ReactNode;
  name: string;
  isDefault: boolean;
  description: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onChoose}
      className={cn(
        "flex flex-col gap-3 border bg-panel p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50",
        active ? "border-accent" : "border-line enabled:hover:border-line-3"
      )}
    >
      <span className="block overflow-hidden border border-line">{preview}</span>
      <span className="flex items-start gap-3">
        <Mark active={active} />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-widest text-ink-strong">
            {name}
            {isDefault && <span className="border border-line-2 px-1.5 py-0.5 text-4xs text-ink-muted">Default</span>}
          </span>
          <span className="text-sm text-ink-muted">{description}</span>
        </span>
      </span>
    </button>
  );
}

/** Saves a choice, or when storage refuses, still shows it on this page and says why. */
function useChoice<T extends string>(stored: T, save: (value: T) => void, apply: (root: HTMLElement, value: T) => void) {
  const [fallback, setFallback] = useState<T | null>(null);
  const [error, setError] = useState("");
  const choose = (value: T) => {
    try {
      save(value);
      setFallback(null);
      setError("");
    } catch (reason) {
      apply(document.documentElement, value);
      setFallback(value);
      setError(reason instanceof Error ? reason.message : "Could not save this setting.");
    }
  };
  return { selected: fallback ?? stored, choose, error };
}

/** A compact palette choice: its colours as a strip, its name and its texture. */
function PaletteTile({ active, onChoose, name, isDefault, description, swatch, gradient }: {
  active: boolean;
  onChoose: () => void;
  name: string;
  isDefault: boolean;
  description: string;
  swatch: readonly string[];
  gradient: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onChoose}
      title={description}
      className={cn(
        "flex min-w-0 flex-col border bg-panel text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
        active ? "border-accent" : "border-line hover:border-line-3"
      )}
    >
      <span
        className="block h-9"
        style={{ background: gradient ? `linear-gradient(to right, ${swatch.join(", ")})` : `linear-gradient(to right, ${swatch.map((c, i) => `${c} ${(i / swatch.length) * 100}% ${((i + 1) / swatch.length) * 100}%`).join(", ")})` }}
        aria-hidden
      />
      <span className="flex items-start gap-2 p-2">
        <Mark active={active} />
        <span className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-center gap-x-1.5 text-2xs font-bold uppercase tracking-widest text-ink-strong">
            {name}
            {isDefault && <span className="text-4xs text-ink-muted">Default</span>}
          </span>
          <span className="truncate text-xs text-ink-muted">{description}</span>
        </span>
      </span>
    </button>
  );
}

function Group({ id, title, description, columns, error, children }: {
  id: string;
  title: string;
  description: string;
  columns: string;
  error: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 id={id} className="text-3xs font-bold uppercase tracking-widest text-ink-low">
          {title}
        </h3>
        <p className="mt-0.5 text-xs text-ink-muted">{description}</p>
      </div>
      <div role="radiogroup" aria-labelledby={id} className={cn("grid grid-cols-1 gap-3", columns)}>
        {children}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

export function AppearanceSetting() {
  const hydrated = useHydrated();
  const style = useChoice(useStyle(), setStyle, applyStyle);
  const palette = useChoice(usePalette(), setPalette, applyPalette);
  const comfort = useChoice(useComfort(), setComfort, applyComfort);
  const background = useChoice(useBackground(), setBackground, applyBackground);
  const width = useChoice(useWidth(), setWidth, applyWidth);
  const hasGradient = Boolean(paletteGradient(palette.selected));

  return (
    <div className="flex flex-col gap-6">
      <Group id="appearance-style" title="Style" description="Layout, type and where the navigation sits." columns="sm:grid-cols-2" error={style.error}>
        {STYLES.map((option) => (
          <Option
            key={option.id}
            active={hydrated && style.selected === option.id}
            onChoose={() => style.choose(option.id)}
            preview={<StylePreview style={option.id} />}
            name={option.name}
            isDefault={option.id === STYLE.defaultValue}
            description={option.description}
          />
        ))}
      </Group>

      <Group
        id="appearance-colours"
        title="Colours"
        description="The palette every page uses, with either style. Rustic and Steel are solid; the rest, the Christmas set among them, come from textured gradients and can show theirs behind the page (Background, below)."
        columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
        error={palette.error}
      >
        {PALETTES.map((option, index) => {
          const christmas = "gradient" in option && option.gradient.collection === "christmas";
          const previous = PALETTES[index - 1];
          const firstChristmas = christmas && !(previous && "gradient" in previous && previous.gradient.collection === "christmas");
          return (
            <Fragment key={option.id}>
              {firstChristmas && (
                <p aria-hidden className="col-span-full mt-2 text-3xs font-bold uppercase tracking-widest text-ink-low">
                  Christmas
                </p>
              )}
              <PaletteTile
                active={hydrated && palette.selected === option.id}
                onChoose={() => palette.choose(option.id)}
                name={option.name}
                isDefault={option.id === PALETTE.defaultValue}
                description={option.description}
                swatch={option.swatch}
                gradient={"gradient" in option}
              />
            </Fragment>
          );
        })}
      </Group>

      <Group
        id="appearance-background"
        title="Background"
        description={
          hasGradient || !hydrated
            ? "What sits behind the page: the palette's own dark colour, or its bright gradient and texture."
            : "What sits behind the page. Rustic and Steel are solid; pick one of the gradient palettes above for a textured background."
        }
        columns="sm:grid-cols-2"
        error={background.error}
      >
        {BACKGROUNDS.map((option) => (
          <Option
            key={option.id}
            active={hydrated && (option.id === "solid" ? background.selected === "solid" || !hasGradient : background.selected === option.id && hasGradient)}
            onChoose={() => background.choose(option.id)}
            disabled={option.id !== "solid" && hydrated && !hasGradient}
            preview={<BackgroundPreview background={option.id} palette={palette.selected} />}
            name={option.name}
            isDefault={option.id === BACKGROUND.defaultValue}
            description={option.description}
          />
        ))}
      </Group>

      <Group
        id="appearance-width"
        title="Content width"
        description="How wide pages run on a big screen. Tools that fill the screen, like maps and the build editor, always use all of it."
        columns="sm:grid-cols-2"
        error={width.error}
      >
        {WIDTHS.map((option) => (
          <Option
            key={option.id}
            active={hydrated && width.selected === option.id}
            onChoose={() => width.choose(option.id)}
            preview={<WidthPreview width={option.id} />}
            name={option.name}
            isDefault={option.id === WIDTH.defaultValue}
            description={option.description}
          />
        ))}
      </Group>

      <Group
        id="appearance-comfort"
        title="Comfort"
        description="Spacing and text size inside pages. For everything bigger or smaller, including the header, use your browser's zoom (Ctrl + or Ctrl −)."
        columns="sm:grid-cols-3"
        error={comfort.error}
      >
        {COMFORTS.map((option) => (
          <Option
            key={option.id}
            active={hydrated && comfort.selected === option.id}
            onChoose={() => comfort.choose(option.id)}
            preview={<ComfortPreview comfort={option.id} />}
            name={option.name}
            isDefault={option.id === COMFORT.defaultValue}
            description={option.description}
          />
        ))}
      </Group>
    </div>
  );
}
