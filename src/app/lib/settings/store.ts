import { writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { useStore } from "@/app/lib/storage/use-store";
import { BACKGROUND, COMFORT, PALETTE, STYLE, WIDTH, type Background, type Comfort, type Palette, type Style, type Width } from "./appearance";

export const HOME_LAYOUTS = [
  {
    id: "bento",
    name: "Dashboard",
    description: "Ask Knight, check quest progress and pick up saved work. Market highlights appear until you view items.",
  },
  {
    id: "search",
    name: "Search first",
    description: "Jump straight into item search, with recent items, Knight and tool shortcuts below.",
  },
  {
    id: "market",
    name: "Market board",
    description: "Watchlists first, then 48-hour flea price changes and the best sell value per slot.",
  },
  {
    id: "maps",
    name: "Maps first",
    description: "Resume a plan, compare available quests by map or start a raid briefing.",
  },
] as const;

export type HomeLayout = (typeof HOME_LAYOUTS)[number]["id"];

export const DEFAULT_HOME_LAYOUT: HomeLayout = "bento";

export function isHomeLayout(value: unknown): value is HomeLayout {
  return HOME_LAYOUTS.some((layout) => layout.id === value);
}

export const HOME_LAYOUT_STORE: StoreDefinition<HomeLayout> = {
  key: "eft-toolset:settings:home-layout",
  version: 1,
  defaultValue: () => DEFAULT_HOME_LAYOUT,
  validate: isHomeLayout,
};

export function useHomeLayout() {
  return useStore(HOME_LAYOUT_STORE);
}

export function setHomeLayout(layout: HomeLayout) {
  writeStore(HOME_LAYOUT_STORE, layout);
}

export function useStyle() {
  return useStore(STYLE.store);
}

export function setStyle(style: Style) {
  writeStore(STYLE.store, style);
}

export function usePalette() {
  return useStore(PALETTE.store);
}

export function setPalette(palette: Palette) {
  writeStore(PALETTE.store, palette);
}

export function useComfort() {
  return useStore(COMFORT.store);
}

export function setComfort(comfort: Comfort) {
  writeStore(COMFORT.store, comfort);
}

export function useBackground() {
  return useStore(BACKGROUND.store);
}

export function setBackground(background: Background) {
  writeStore(BACKGROUND.store, background);
}

export function useWidth() {
  return useStore(WIDTH.store);
}

export function setWidth(width: Width) {
  writeStore(WIDTH.store, width);
}
