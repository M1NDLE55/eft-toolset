import { isGameMode, MODE_LABEL } from "@/components/game-mode/mode";
import { Rubles } from "@/app/lib/currency";
import { priceChoice, sourceLabel, traderLabel, traderQuote, type SourceLabel } from "@/app/lib/builds/price";
import type { PriceSources, TraderOffer } from "@/app/lib/types/gunBuilder";

export function formatErgo(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

export function formatRecoilModifier(value: number) {
  const percent = Math.round(value * 1000) / 10;
  return `${percent > 0 ? "+" : ""}${percent}%`;
}

export function formatRub(value: number | null) {
  return value === null ? "—" : Rubles.format(Math.round(value));
}

/** Roubles shortened for narrow phone cells: "265k ₽", "1.2M ₽", "850 ₽". */
export function formatRubCompact(value: number | null) {
  if (value === null) return "—";
  const magnitude = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (magnitude >= 1_000_000) {
    const millions = magnitude / 1_000_000;
    return `${sign}${millions >= 10 ? Math.round(millions) : Math.round(millions * 10) / 10}M ₽`;
  }
  if (magnitude >= 1_000) return `${sign}${Math.round(magnitude / 1_000)}k ₽`;
  return `${sign}${Math.round(magnitude)} ₽`;
}

export function formatDate(value: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(value);
}

export function modeLabel(gameMode: string) {
  return isGameMode(gameMode) ? MODE_LABEL[gameMode] : MODE_LABEL.regular;
}

export function formatWeight(value: number) {
  return `${value.toFixed(2)} kg`;
}

export function taskHint(task: string | null | undefined) {
  return task ? `After the task ${task}` : undefined;
}

interface Sold {
  traderPriceRUB: number | null;
  fleaPriceRUB: number | null;
  traderName?: string | null;
  traderLevel?: number | null;
  traderTask?: string | null;
  traderOffers?: readonly TraderOffer[];
}

export interface ShownPrice {
  price: number | null;
  source: SourceLabel | null;
  traderNote: string | undefined;
}

export function shownPrice(item: Sold, sources: PriceSources): ShownPrice {
  const choice = priceChoice(item, sources, null);
  const quote = choice?.source === "flea" && sources.traders ? traderQuote(item, null) : null;
  return {
    price: choice?.priceRUB ?? null,
    source: sourceLabel(choice, item),
    traderNote: quote
      ? `${quote.trader ? traderLabel(quote.trader, quote.level) : "A trader"} sells it for ${formatRub(quote.priceRUB)}${quote.task ? ` after the task ${quote.task}` : ""}`
      : undefined,
  };
}
