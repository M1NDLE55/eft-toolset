import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposedItem } from "@/app/lib/cache/types";
import type { AmmoRound, Caliber } from "@/app/lib/seo/ammo";
import type { WeaponBestBuilds } from "@/app/lib/builds/best-builds";
import type { QuestDetail, QuestList, QuestSummary } from "@/app/lib/quests/types";

vi.mock("@/app/lib/navigation/hooks", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => undefined, prefetch: () => undefined, replace: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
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
// The pages' own tools are covered elsewhere; these tests only look at their headers.
vi.mock("@/app/components/quests/quests-page-from-url", () => ({ QuestsPageFromUrl: () => null }));
vi.mock("@/app/components/reference/ammo-chart-client", () => ({ AmmoChartClient: () => null }));
vi.mock("@/app/components/reference/ballistics-chart", () => ({ BallisticsChart: () => null }));
vi.mock("@/app/components/account/nudges", () => ({ LibraryPlaceLine: () => null }));
vi.mock("@/app/components/quests/quest-body", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/quests/quest-body")>()),
  QuestBody: () => null,
}));

const { askKnightHref } = await import("@/app/lib/knight/ask-link");
const { ItemHeader } = await import("@/app/components/item/item-header");
const { BuildsHome } = await import("@/app/components/gun-builder/builds-home");
const { BestBuildsView } = await import("@/app/components/gun-builder/best-builds-view");
const { MapsHome } = await import("@/app/components/maps/maps-home");
const { BriefingHome } = await import("@/app/components/briefing/briefing-home");
const { QuestsHub } = await import("@/app/quests/quests-hub");
const { QuestPage } = await import("@/app/quests/quest-page");
const { AmmoHub } = await import("@/app/ammo/ammo-hub");
const { CaliberView } = await import("@/app/components/reference/caliber-view");
const { GameModeProvider } = await import("@/components/game-mode/context");

const item: ComposedItem = {
  id: "ledx",
  normalizedName: "ledx",
  name: "LEDX Skin Transilluminator",
  shortName: "LEDX",
  gridImageLink: "https://example.test/ledx.webp",
  wikiLink: null,
  fleaMarketFee: 1_000,
  width: 1,
  height: 1,
  changeLast48hPercent: null,
  buyFor: [],
  sellFor: [],
  weapon: null,
  usedInTasks: [],
  hideoutRequirements: [],
  hideoutSlots: [],
  bartersUsing: [],
  craftsUsing: [],
} as unknown as ComposedItem;

function round(name: string, penetration: number, price: number | null): AmmoRound {
  return {
    name,
    shortName: name,
    slug: null,
    gridImageLink: null,
    damage: 40,
    projectiles: 1,
    penetration,
    armorDamage: 50,
    fragmentation: 0,
    speed: 900,
    recoil: 0,
    accuracy: 0,
    price,
    source: price === null ? null : "Prapor",
    traderLevel: price === null ? null : 2,
  };
}

const caliber: Caliber = {
  id: "545x39",
  name: "5.45x39mm",
  slug: "5-45x39mm",
  rounds: [round("BS", 45, null), round("BT", 37, 900), round("PS", 28, 300)],
};

const bestBuilds: WeaponBestBuilds = {
  weapon: { id: "ak74", slug: "ak-74n", name: "Kalashnikov AK-74N", shortName: "AK-74N", gridImageLink: null, caliber: "5.45x39mm", weaponClass: "Assault rifles" },
  gameMode: "regular",
  builds: [],
} as unknown as WeaponBestBuilds;

const quest: QuestSummary = {
  id: "q1",
  name: "Debut",
  slug: "debut",
  trader: "Prapor",
  minPlayerLevel: 1,
  faction: null,
  kappaRequired: true,
  lightkeeperRequired: false,
  maps: ["customs"],
  requires: [],
  traderLevels: [],
  failedBy: [],
  prestige: null,
  experience: 1_000,
  needs: [],
  keys: [],
  objectives: [],
  optionalObjectives: [],
  image: null,
};

const noRewards = { items: [], traderStanding: [], offerUnlocks: [], skills: [], traderUnlocks: [], craftUnlocks: [] };
const questDetail: QuestDetail = {
  gameMode: "regular",
  quest,
  wikiLink: null,
  restartable: false,
  objectives: [],
  rewards: noRewards,
  startRewards: noRewards,
  prerequisites: [],
  unlocks: [],
  chain: { before: [], after: [] },
  quests: { q1: { id: "q1", name: "Debut", slug: "debut", trader: "Prapor", minPlayerLevel: 1, faction: null } },
  items: {},
  maps: { customs: { key: "customs", name: "Customs", page: "customs" } },
} as unknown as QuestDetail;

describe("Ask Knight handoffs on the tool pages", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (node: ReactNode) => act(async () => root.render(<GameModeProvider>{node}</GameModeProvider>));
  /** Every Ask Knight link on the page, as label → href. */
  const knightLinks = () =>
    Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href^="/knight"]')).map((link) => [link.textContent?.trim(), link.getAttribute("href")]);

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("asks keep-or-sell about the item, sent straight away, short on a phone and in full from sm", async () => {
    await render(<ItemHeader item={item} />);
    const href = askKnightHref("Price check LEDX Skin Transilluminator — keep or sell?", { send: true });
    expect(href).toBe("/knight?q=Price+check+LEDX+Skin+Transilluminator+%E2%80%94+keep+or+sell%3F&send=1");
    expect(knightLinks()).toEqual([
      ["Keep or sell?", href],
      ["Ask Knight: keep or sell?", href],
    ]);
    const [phone, wide] = host.querySelectorAll('a[href^="/knight"]');
    expect(phone.className).toContain("sm:hidden");
    expect(wide.className).toContain("max-sm:hidden");
    // Beside Share, in the same row.
    expect(phone.parentElement?.querySelector('button[aria-label="Share this item"]')).not.toBeNull();
  });

  it("keeps the item header's buttons in the page flow on a phone when there is no picture", async () => {
    await render(<ItemHeader item={{ ...item, gridImageLink: null }} />);
    const actions = host.querySelector('a[href^="/knight"]')!.parentElement!;
    expect(actions.className).not.toContain("max-sm:absolute");
  });

  it("prefills a budget build request on the gun builder home", async () => {
    await render(<BuildsHome />);
    expect(knightLinks()).toEqual([["Ask Knight for a build", askKnightHref("Build a gun under 250k for my trader level")]]);
    expect(knightLinks()[0][1]).not.toContain("send=");
  });

  it("asks for a custom build of the weapon on its best builds page", async () => {
    await render(<BestBuildsView result={bestBuilds} />);
    expect(knightLinks()).toEqual([
      ["Custom build with Knight", "/knight?q=Build+a+Kalashnikov+AK-74N+for+my+trader+level&send=1"],
    ]);
  });

  it("offers a route plan on the maps home and a briefing on Raid Briefing, prefilled to edit", async () => {
    await render(<MapsHome />);
    expect(knightLinks()).toEqual([["Have Knight plan a route", askKnightHref("Plan a loot run on Customs for my open quests")]]);
    act(() => root.unmount());
    root = createRoot(host);
    await render(<BriefingHome />);
    expect(knightLinks()).toEqual([["Have Knight brief a raid", askKnightHref("Create a raid briefing for my open quests")]]);
  });

  it("puts the quest hub's raid plan in the intro a phone folds away", async () => {
    const list = { quests: [], maps: {}, items: {}, traders: [] } as unknown as QuestList;
    await render(<QuestsHub loaded={{ gameMode: "regular", list, renderedAt: 0 }} />);
    expect(knightLinks()).toEqual([
      ["Plan a raid for my quests", askKnightHref("What are my best open quests to stack into one raid?", { send: true })],
    ]);
    expect(host.querySelector('a[href^="/knight"]')!.closest("p")).not.toBeNull();
  });

  it("walks through the quest from its page", async () => {
    await render(
      <QuestPage
        data={{
          gameMode: "regular",
          slug: "debut",
          detail: questDetail,
          wiki: null,
          mapsWithKeys: [],
          buildPage: null,
          neighbours: [],
          metadata: {},
        }}
      />
    );
    expect(knightLinks()).toEqual([
      ["Ask Knight about this quest", askKnightHref("Walk me through the quest Debut — what do I need to bring and do?", { send: true })],
    ]);
  });

  it("asks what ammo to run on the ammo chart and about the calibre on its page", async () => {
    await render(<AmmoHub data={{ gameMode: "regular", calibers: [caliber] }} />);
    expect(knightLinks()).toEqual([["Ask Knight what to run", askKnightHref("What ammo should I run for my trader level?")]]);
    act(() => root.unmount());
    root = createRoot(host);
    await render(<CaliberView gameMode="regular" caliber={caliber} weapons={[]} otherCalibers={[]} />);
    expect(knightLinks()).toEqual([["Ask Knight about 5.45x39mm", "/knight?q=What+5.45x39mm+ammo+should+I+run%3F&send=1"]]);
  });
});
