import type { ComponentProps } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PriceHighlight, PriceHighlights } from "@/app/lib/api/tarkov-server";

vi.mock("@/app/lib/navigation/hooks", () => ({
  usePathname: () => "/flea-market/seasonal",
  useRouter: () => ({ push: () => undefined, prefetch: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock("@/app/lib/navigation/image", () => ({ default: () => null }));
vi.mock("@/app/lib/navigation/link", () => ({
  default: ({
    href,
    prefetch: _prefetch,
    scroll: _scroll,
    replace: _replace,
    children,
    ...props
  }: ComponentProps<"a"> & { prefetch?: boolean; scroll?: boolean; replace?: boolean }) => (
    <a {...props} href={String(href)}>
      {children}
    </a>
  ),
}));

const { FixedModePriceTables } = await import("@/app/components/item/price-highlights");
const { ModeFleaMarketPage } = await import("@/app/flea-market/mode-flea-market-page");
const { GameModeProvider } = await import("@/components/game-mode/context");

// At a season's start the seasonal flea market has no prices yet: the tables show trader prices and
// say so, with no "live" claim over them.

const PENDING = "Season 2 flea prices appear once tarkov.dev has scanned the new market.";

function row(overrides: Partial<PriceHighlight> = {}): PriceHighlight {
  return {
    name: "Graphics card",
    shortName: "GPU",
    normalizedName: "graphics-card",
    gridImageLink: null,
    price: 120_000,
    vendor: "Therapist",
    flea: false,
    slots: 2,
    perSlot: 60_000,
    changeLast48hPercent: null,
    ...overrides,
  } as PriceHighlight;
}

const highlights = (fleaPriced: boolean, rows = [row()]): PriceHighlights => ({ byPerSlot: rows, byPrice: rows, keys: [], fleaPriced });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("seasonal price tables", () => {
  it("say Season 2 flea prices are still to come, and make no live claim, while no item has one", () => {
    const shown = text(renderToString(<FixedModePriceTables gameMode="pvp-season" highlights={highlights(false)} />));
    expect(shown).toContain(PENDING);
    expect(shown).toContain("Seasonal trader prices");
    expect(shown).not.toMatch(/live/i);
    expect(shown).toContain("Therapist");
  });

  it("say live seasonal prices once tarkov.dev has scanned the new market", () => {
    const shown = text(renderToString(<FixedModePriceTables gameMode="pvp-season" highlights={highlights(true, [row({ flea: true, vendor: "Flea Market" })])} />));
    expect(shown).toContain("Live Seasonal prices");
    expect(shown).not.toContain(PENDING);
  });

  it("are unchanged for PVE, whatever its flea prices", () => {
    const shown = text(renderToString(<FixedModePriceTables gameMode="pve" highlights={highlights(false)} />));
    expect(shown).toContain("Live PVE prices");
    expect(shown).not.toContain(PENDING);
  });

  it("stay sensible with no prices at all", () => {
    const shown = text(renderToString(<FixedModePriceTables gameMode="pvp-season" highlights={highlights(false, [])} />));
    expect(shown).toContain(PENDING);
    expect(shown).toContain("No prices to show yet.");
    expect(shown).not.toContain("match your filter");
  });

  it("drop the live claim from the seasonal page's intro too", () => {
    const page = (fleaPriced: boolean) =>
      text(renderToString(<GameModeProvider><ModeFleaMarketPage mode="pvp-season" highlights={highlights(fleaPriced)} /></GameModeProvider>));
    const pending = page(false);
    expect(pending).toContain("Flea market and trader prices for Escape from Tarkov's seasonal PVP");
    expect(pending).not.toContain("Live flea market prices");
    expect(page(true)).toContain("Live flea market prices for Escape from Tarkov's seasonal PVP");
  });
});
