"use client";

import Image from "@/app/lib/navigation/image";
import Link from "@/app/lib/navigation/link";
import { useRouter } from "@/app/lib/navigation/hooks";
import { Settings } from "lucide-react";
import { ItemSearch } from "@/app/components/global/search/item-search";
import { itemHref } from "@/app/lib/item-links";
import { useHydrated } from "@/app/lib/storage/use-store";
import { useScoutedItems } from "@/app/lib/scouted-items/store";
import { SettingsLink } from "@/app/components/settings/settings-dialog";
import { DEFAULT_HOME_LAYOUT, useHomeLayout, type HomeLayout } from "@/app/lib/settings/store";
import {
  BuildsPanel,
  GroupsPanel,
  MapsGrid,
  MarketBoardPanels,
  PlansPanel,
  RecentItemsPanel,
  ToolLinks,
} from "./panels";
import { KnightStrip } from "./knight-strip";

function HomeSearch({ autoFocus = false, placeholder = "Search any item" }: { autoFocus?: boolean; placeholder?: string }) {
  const router = useRouter();
  return (
    <ItemSearch
      onSelect={(item) => router.push(itemHref(item))}
      onPrefetch={(item) => router.prefetch(itemHref(item))}
      placeholder={placeholder}
      autoFocus={autoFocus}
      shortcut
    />
  );
}

function RecentChips() {
  const hydrated = useHydrated();
  const items = useScoutedItems();
  if (!hydrated || items.length === 0) return null;
  return (
    <ul aria-label="Recently viewed items" className="flex flex-wrap items-center justify-center gap-2">
      <li className="text-3xs font-bold uppercase tracking-widest text-accent">Recent</li>
      {items.slice(0, 6).map((item) => (
        <li key={item.name}>
          <Link
            href={itemHref(item)}
            className="flex max-w-48 items-center gap-2 border border-line bg-panel py-1 pl-1 pr-2.5 max-sm:min-h-9 text-xs text-ink-soft transition-colors hover:border-accent hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent"
          >
            {item.gridImageLink ? (
              <Image src={item.gridImageLink} alt="" width={22} height={22} className="size-5.5 shrink-0 object-contain" />
            ) : (
              <span className="size-5.5 shrink-0 bg-raised-2" />
            )}
            <span className="truncate">{item.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Dashboard() {
  return (
    <div className="flex w-full max-w-(--page-width) flex-col gap-3 pt-6">
      {/* Shown only where the header has no logo (the Stash style's rail, src/app/appearance/stash.css). */}
      <Image src="/black-logo.svg" alt="EFT Toolset" height={73} width={200} priority className="home-logo mx-auto mb-3 hidden h-auto w-full max-w-50 invert" />
      <HomeSearch />
      <KnightStrip />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <RecentItemsPanel limit={5} />
        <PlansPanel className="md:row-span-2" />
        <BuildsPanel />
        <GroupsPanel className="md:col-span-2" />
      </div>
    </div>
  );
}

function SearchFirst() {
  return (
    <div className="flex w-full max-w-3xl flex-col items-center gap-5 pt-8 sm:pt-12">
      <Image src="/black-logo.svg" alt="" height={110} width={300} priority className="h-auto w-full max-w-75 invert" />
      <p className="max-w-xl text-center text-sm text-ink-mid">
        Fast, free tools for Escape from Tarkov. Live tarkov.dev data for PVP, PVE and seasonal PVP, saved locally, shareable by link.
      </p>
      <div className="w-full max-w-2xl">
        <HomeSearch autoFocus />
      </div>
      <RecentChips />
      <KnightStrip className="max-w-2xl" />
      <ToolLinks className="mt-4" />
    </div>
  );
}

function MarketBoard() {
  return (
    <div className="flex w-full max-w-(--page-width) flex-col gap-3 pt-6">
      <HomeSearch />
      <KnightStrip compact />
      <MarketBoardPanels />
      <GroupsPanel />
      <ToolLinks compact />
    </div>
  );
}

function MapsFirst() {
  return (
    <div className="flex w-full max-w-(--page-width) flex-col gap-3 pt-6">
      {/* The search sits beside the title while both fit on one line, and below it otherwise. */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[2_1_22rem]">
          <p className="text-2xl font-black uppercase tracking-widest text-ink-title">Where are you dropping?</p>
          <p className="mt-1 text-sm text-ink-muted">Open a map and draw on it, or brief a raid with your quests.</p>
        </div>
        <div className="max-w-sm min-w-0 flex-[1_1_20rem]">
          <HomeSearch placeholder="Search items" />
        </div>
      </div>
      <KnightStrip compact />
      {/* Maps and sketches side by side while the maps get three columns and the panel its title
          (em of the text-xs labels, so this follows Comfort's text size); otherwise stacked. */}
      <div className="flex flex-wrap items-stretch gap-3 text-xs">
        <MapsGrid className="min-w-0 flex-[2_1_35em]" />
        <PlansPanel className="flex-[1_1_18em]" />
      </div>
      <ToolLinks compact />
    </div>
  );
}

const LAYOUTS: Record<HomeLayout, () => React.JSX.Element> = {
  bento: Dashboard,
  search: SearchFirst,
  market: MarketBoard,
  maps: MapsFirst,
};

export function HomeScreen() {
  const hydrated = useHydrated();
  const stored = useHomeLayout();
  const Layout = LAYOUTS[hydrated ? stored : DEFAULT_HOME_LAYOUT];

  return (
    <main className="flex flex-1 flex-col items-center px-4 pb-12">
      <h1 className="sr-only">EFT Toolset: Escape from Tarkov flea market prices, interactive maps and gun builder</h1>
      <div className="flex w-full max-w-(--page-width) flex-col items-center">
        <Layout />
        <div className="mt-4 flex w-full justify-end">
          <SettingsLink
            section="home-screen"
            className="flex items-center gap-1.5 text-xs text-ink-dim transition-colors max-sm:min-h-10 hover:text-accent-hi focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden />
            Customise home
          </SettingsLink>
        </div>
      </div>
    </main>
  );
}
