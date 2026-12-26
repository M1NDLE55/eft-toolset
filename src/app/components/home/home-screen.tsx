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
  PlansPanel,
  QuestPanel,
  RecentItemsPanel,
  ToolLinks,
  useHomePlans,
} from "./panels";
import { GroupsPanel, MarketBoardPanels } from "@/app/components/item/market-panels";
import { MapLinks } from "@/app/components/maps/map-picker";
import { KnightStrip } from "./knight-strip";
import { UntarCountdown } from "./untar-countdown";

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
  const plans = useHomePlans();
  return (
    <>
      <Image src="/black-logo.svg" alt="EFT Toolset" height={73} width={200} priority className="home-logo mx-auto hidden h-auto w-full max-w-40 invert" />
      <HomeSearch />
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <KnightStrip />
        <QuestPanel />
      </div>
      <RecentItemsPanel />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] items-start gap-3 empty:hidden">
        <PlansPanel plans={plans} />
        <BuildsPanel />
      </div>
      <GroupsPanel />
    </>
  );
}

function SearchFirst() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-5 pt-4 sm:pt-10">
      <Image src="/black-logo.svg" alt="EFT Toolset" height={110} width={300} priority className="h-auto w-full max-w-60 invert" />
      <div className="w-full [&_input]:h-14 sm:[&_input]:text-lg">
        <HomeSearch autoFocus />
      </div>
      <RecentChips />
      <KnightStrip layout="search" />
    </div>
  );
}

function MarketBoard() {
  return (
    <>
      <HomeSearch placeholder="Check an item’s price" />
      <GroupsPanel offerSetup />
      <MarketBoardPanels />
      <KnightStrip layout="market" />
    </>
  );
}

function MapsFirst() {
  const plans = useHomePlans();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black uppercase tracking-widest text-ink-title">Raid planner</h2>
        <div className="min-w-0 max-w-sm flex-[1_1_14rem]">
          <HomeSearch placeholder="Search items" />
        </div>
      </div>
      <PlansPanel plans={plans} />
      <MapLinks plans={plans} />
      <KnightStrip layout="maps" />
    </>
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
      <div className="flex w-full max-w-(--page-width) flex-col gap-4 pt-6">
        <UntarCountdown />
        <Layout />
        <ToolLinks />
        <div className="flex w-full justify-end">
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
