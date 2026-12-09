import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AmmoRound, Caliber } from "@/app/lib/seo/ammo";
import type { BestBuildWeapon } from "@/app/lib/builds/best-builds";
import type { GunsmithObjectiveView, GunsmithTaskSummary, GunsmithTaskView } from "@/app/lib/builds/gunsmith-pages";
import type { KeyCount } from "@/app/lib/reference/keys";
import { QUEST_PROGRESS_STORE } from "@/app/lib/quests/progress-store";
import { writeStore } from "@/app/lib/storage/versioned-store";

const pushMock = vi.fn();
vi.mock("@/app/lib/navigation/hooks", () => ({
  usePathname: () => "/ammo",
  useRouter: () => ({ push: pushMock, prefetch: () => undefined, replace: () => undefined, refresh: () => undefined }),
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

const { AmmoChartClient } = await import("@/app/components/reference/ammo-chart-client");
const { BestBuildsHubClient } = await import("@/app/components/gun-builder/best-builds-hub-client");
const { GunsmithHubClient } = await import("@/app/components/gun-builder/gunsmith-hub-client");
const { GunsmithView, gunsmithImageGroups } = await import("@/app/components/gun-builder/gunsmith-view");
const { partSourceLine } = await import("@/app/components/gun-builder/build-parts");
const { KeysHubClient } = await import("@/app/components/reference/keys-hub-client");
const { MapQuestsView } = await import("@/app/components/briefing/map-quests-view");
const { OpenInBuilderLink } = await import("@/app/components/gun-builder/open-in-builder-link");
const { encodeBuildSharePayload } = await import("@/app/lib/builds/share");
const { BUILD_STORE } = await import("@/app/lib/builds/store");
const { readStore } = await import("@/app/lib/storage/versioned-store");
const { GameModeProvider } = await import("@/components/game-mode/context");
const { navLinks } = await import("@/app/lib/links");

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function ammoRound(name: string, shortName: string, stats: Partial<AmmoRound>): AmmoRound {
  return {
    name,
    shortName,
    slug: null,
    gridImageLink: null,
    damage: 40,
    projectiles: 1,
    penetration: 30,
    armorDamage: 50,
    fragmentation: 0,
    speed: 900,
    recoil: 0,
    accuracy: 0,
    price: null,
    source: null,
    traderLevel: null,
    ...stats,
  };
}

function wikiImage(file: string) {
  return { file, hashPath: "a/ab", caption: null, section: "Builds", subsection: "Notes:", uploader: null, filePage: `https://example.test/${file}` };
}

function gunsmithObjective(overrides: Partial<GunsmithObjectiveView> & { shortName: string; id: string }): GunsmithObjectiveView {
  const { shortName, id, ...rest } = overrides;
  const part = (itemId: string, name: string, extra: Record<string, unknown> = {}) => ({
    itemId,
    slot: "Receiver / Barrel",
    name,
    slug: null,
    withWeapon: false,
    priceRUB: 30_163,
    source: "trader" as const,
    traderName: "Mechanic",
    traderLevel: 3,
    ...extra,
  });
  return {
    weapon: { id, name: `${shortName} rifle`, shortName, slug: null, gridImageLink: null },
    requiredParts: [],
    requiredCategories: [],
    checks: [{ name: "ergonomics", label: "Ergonomics", compareMethod: ">=", value: 50, unit: "", actual: 70.8, status: "pass" }],
    build: {
      ergonomics: 70.8,
      recoilVertical: 200,
      recoilHorizontal: 100,
      weight: 3.99,
      costRUB: 268_278,
      shareHref: `/gun-builder/share/${id}#b=x`,
      parts: [
        part(`${id}-barrel`, "HK 416 5.56x45 11 inch barrel"),
        part(`${id}-muzzle`, "SureFire SOCOM556-RC2 sound suppressor", { slot: "Muzzle", priceRUB: 24_448, source: "flea", traderName: null, traderLevel: null }),
        part(`${id}-grip`, "Factory pistol grip", { slot: "Pistol grip", withWeapon: true, priceRUB: 0 }),
      ],
    },
    start: { ergonomics: null, recoilVertical: null, recoilHorizontal: null, weight: 3, costRUB: null, parts: [], shareHref: `/gun-builder/share/${id}-start#b=y` },
    missingParts: [],
    missingCategories: [],
    buildSource: "wiki",
    partSources: {
      [`${id}-barrel`]: {
        soldBy: "Peacekeeper / Mechanic",
        loyaltyLevel: "LL2 (Barter) / LL3",
        offers: [
          { trader: "Peacekeeper", loyaltyLevel: "LL2 (Barter)" },
          { trader: "Mechanic", loyaltyLevel: "LL3" },
        ],
      },
      [`${id}-muzzle`]: { soldBy: "Peacekeeper", loyaltyLevel: "LL4", offers: [{ trader: "Peacekeeper", loyaltyLevel: "LL4" }] },
    },
    ...rest,
  };
}

function gunsmithTask(name: string, objectives: GunsmithObjectiveView[], wiki: GunsmithTaskView["wiki"]): GunsmithTaskView {
  return {
    task: { id: name, name, normalizedName: name, slug: name, trader: "Mechanic", minPlayerLevel: 40, faction: null, wikiLink: null },
    gameMode: "regular",
    objectives,
    wiki,
  };
}

const WIKI_CREDIT = {
  title: "Gunsmith Master - Part 1",
  url: "https://escapefromtarkov.fandom.com/wiki/Gunsmith_Master_-_Part_1",
  lastEdited: "2026-11-01T00:00:00Z",
  snapshotDate: "2026-12-01T00:00:00Z",
};

describe("rebuilt guide pages and navigation", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (node: ReactNode) => act(async () => root.render(<GameModeProvider>{node}</GameModeProvider>));
  const renderGunsmith = (slug: string, view: GunsmithTaskView) =>
    render(<GunsmithView gameMode="regular" slug={slug} view={view} previous={null} next={null} />);
  const button = (match: (text: string) => boolean) =>
    Array.from(host.querySelectorAll("button")).find((entry) => match(entry.textContent ?? ""))!;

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

  it("includes the ammo chart in the primary navigation", () => {
    expect(navLinks.some((link) => link.href === "/ammo")).toBe(true);
  });

  it("filters ammo rounds by search, armor class and buyable toggle, and compares across calibres", async () => {
    const calibers: Caliber[] = [
      {
        id: "556x45NATO",
        name: "5.56x45mm NATO",
        slug: "5-56x45mm-nato",
        rounds: [
          ammoRound("5.56x45mm SSA AP", "SSA AP", {
            slug: "556x45mm-ssa-ap",
            damage: 38,
            penetration: 57,
            armorDamage: 54,
            fragmentation: 20,
            speed: 1013,
            recoil: 0.1,
          }),
          ammoRound("5.56x45mm M855A1", "M855A1", {
            slug: "556x45mm-m855a1",
            damage: 49,
            penetration: 44,
            armorDamage: 52,
            fragmentation: 34,
            speed: 945,
            recoil: 0.05,
            accuracy: -0.05,
            price: 1200,
            source: "Peacekeeper",
            traderLevel: 4,
          }),
        ],
      },
      {
        id: "9x19PARA",
        name: "9x19mm Parabellum",
        slug: "9x19mm-parabellum",
        rounds: [
          ammoRound("9x19mm RIP", "RIP", {
            slug: "9x19mm-rip",
            damage: 102,
            penetration: 2,
            armorDamage: 11,
            fragmentation: 100,
            speed: 381,
            recoil: 0.2,
            price: 900,
            source: "Flea",
          }),
        ],
      },
    ];

    await render(<AmmoChartClient gameMode="regular" calibers={calibers} />);
    expect(host.textContent).toContain("5.56x45mm SSA AP");
    expect(host.textContent).toContain("9x19mm RIP");

    await act(async () => button((text) => text === "Buyable only").click());
    expect(host.textContent).not.toContain("5.56x45mm SSA AP");
    expect(host.textContent).toContain("5.56x45mm M855A1");

    await act(async () => button((text) => text === "Class 4+").click());
    expect(host.textContent).toContain("5.56x45mm M855A1");
    expect(host.textContent).not.toContain("9x19mm RIP");
  });

  it("filters best weapon builds by search and class", async () => {
    const weapons: BestBuildWeapon[] = [
      { id: "m4", slug: "colt-m4a1", name: "Colt M4A1", shortName: "M4A1", gridImageLink: null, caliber: "5.56x45mm NATO", weaponClass: "Assault rifles" },
      { id: "mp7", slug: "hk-mp7a1", name: "HK MP7A1", shortName: "MP7A1", gridImageLink: null, caliber: "4.6x30mm HK", weaponClass: "Submachine guns" },
    ];
    await act(async () => root.render(<BestBuildsHubClient weapons={weapons} />));
    const input = host.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => setInputValue(input, "mp7"));
    expect(host.textContent).toContain("MP7A1");
    expect(host.textContent).not.toContain("M4A1");
  });

  it("filters Gunsmith tasks and hides tasks marked complete in quest progress", async () => {
    const base = QUEST_PROGRESS_STORE.defaultValue();
    base.regular.completed = ["gs1"];
    writeStore(QUEST_PROGRESS_STORE, base);

    const tasks: GunsmithTaskSummary[] = [
      { id: "gs1", slug: "gunsmith-part-1", name: "Gunsmith - Part 1", trader: "Mechanic", minPlayerLevel: 2, faction: null, weapons: ["MP-133"], group: "weapon", part: null },
      { id: "gs2", slug: "gunsmith-part-2", name: "Gunsmith - Part 2", trader: "Mechanic", minPlayerLevel: 5, faction: null, weapons: ["AKS-74U"], group: "weapon", part: null },
    ];
    await render(<GunsmithHubClient tasks={tasks} />);
    expect(host.textContent).toContain("Done");
    await act(async () => button((text) => text.includes("Hide done")).click());
    expect(host.textContent).not.toContain("Gunsmith - Part 1");
    expect(host.textContent).toContain("Gunsmith - Part 2");
  });

  it("shows a wiki Gunsmith build with its notes, where to buy each part, screenshots and the wiki credit", async () => {
    const view = gunsmithTask("Gunsmith Master - Part 1", [gunsmithObjective({ shortName: "HK 416A5", id: "hk416" })], {
      ...WIKI_CREDIT,
      notes: ["This build is based on a standard HK 416A5 (Black) from Peacekeeper LL3.", "Make sure the chamber is empty."],
      images: [wikiImage("GS14_Insp.png"), wikiImage("GS14_Mods.png")],
    });
    await renderGunsmith("gunsmith-master-part-1", view);
    const text = host.textContent ?? "";
    expect(text).toContain("Wiki-verified build");
    expect(text).not.toContain("Optimiser build");
    expect(text).toContain("The EFT Wiki's tested parts list");

    const notes = host.querySelector('section[aria-labelledby="gunsmith-notes"]')!;
    expect(notes.textContent).toContain("Build notes & gotchas");
    expect([...notes.querySelectorAll("li")].map((item) => item.textContent)).toEqual(view.wiki!.notes);

    // The live badge already says "Mechanic LL3": the wiki line adds only the other trader.
    const sources = [...host.querySelectorAll("[data-part-source]")].map((line) => line.textContent);
    expect(sources).toEqual(["Also: Peacekeeper LL2 (Barter)", "Wiki: Peacekeeper LL4"]);
    expect(text).toContain("Mechanic LL3");
    expect(text).toContain("With preset");

    const screenshots = host.querySelector('section[aria-labelledby="gunsmith-screenshots"]')!;
    expect(screenshots.querySelectorAll("img")).toHaveLength(2);
    expect([...screenshots.querySelectorAll("figcaption")].map((caption) => caption.textContent)).toEqual(["Inspect view", "Modding screen"]);

    const credits = [...host.querySelectorAll("p")].filter((line) => line.textContent?.includes("CC BY-NC-SA"));
    expect(credits).toHaveLength(1);
    expect(credits[0].querySelector(`a[href="${WIKI_CREDIT.url}"]`)).not.toBeNull();

    // The builder links still open the canvas directly.
    const builderLinks = [...host.querySelectorAll('a[href*="/gun-builder/share/"]')];
    expect(builderLinks.length).toBeGreaterThan(0);
    for (const anchor of builderLinks) expect(anchor.getAttribute("href")).toContain("?open=1#b=");
  });

  it("shows a multi-weapon task's notes once and groups its screenshots by weapon", async () => {
    const objectives = [
      gunsmithObjective({ shortName: "PP-19-01", id: "pp" }),
      gunsmithObjective({ shortName: "T-5000M", id: "t5000" }),
      gunsmithObjective({ shortName: "Glock 17", id: "glock" }),
    ];
    const images = ["PP-19-01", "T-5000M", "Glock_17"].flatMap((name) => [
      wikiImage(`GunsmithOF${name}Inspect.png`),
      wikiImage(`GunsmithOF${name}Modding.png`),
    ]);
    const view = gunsmithTask("Gunsmith Master - Part 12", objectives, { ...WIKI_CREDIT, notes: ["Fold the stock."], images });
    await renderGunsmith("gunsmith-master-part-12", view);
    expect(host.querySelectorAll('section[aria-labelledby="gunsmith-notes"]')).toHaveLength(1);
    expect(host.textContent?.match(/Wiki-verified build/g)).toHaveLength(3);
    const screenshots = host.querySelector('section[aria-labelledby="gunsmith-screenshots"]')!;
    expect([...screenshots.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual(["PP-19-01", "T-5000M", "Glock 17"]);
    expect(screenshots.querySelectorAll("img")).toHaveLength(6);

    // M1911A1 matches "GS21_Insp_1911.png" on its number.
    const groups = gunsmithImageGroups([wikiImage("GS21_Insp_M700.png"), wikiImage("GS21_Insp_1911.png")], [
      { shortName: "M700" },
      { shortName: "M1911A1" },
    ]);
    expect(groups.map((group) => [group.label, group.images.length])).toEqual([
      ["M700", 1],
      ["M1911A1", 1],
    ]);
  });

  it("falls back to the optimiser's build without wiki notes, sources or credit", async () => {
    const view = gunsmithTask(
      "Hell on Earth - Part 1",
      [gunsmithObjective({ shortName: "M4A1", id: "m4", buildSource: "optimizer", partSources: undefined })],
      null
    );
    await renderGunsmith("hell-on-earth-part-1", view);
    const text = host.textContent ?? "";
    expect(text).toContain("Optimiser build");
    expect(text).not.toContain("Wiki-verified build");
    expect(text).toContain("Worked out by the gun builder");
    expect(host.querySelector('section[aria-labelledby="gunsmith-notes"]')).toBeNull();
    expect(host.querySelector('section[aria-labelledby="gunsmith-screenshots"]')).toBeNull();
    expect(host.querySelectorAll("[data-part-source]")).toHaveLength(0);
    expect(text).not.toContain("CC BY-NC-SA");
    expect(text).toContain("268");
  });

  it("says where to get a part without repeating the live trader", () => {
    const part = {
      itemId: "a",
      slot: "Handguard",
      name: "Handguard",
      slug: null,
      withWeapon: false,
      priceRUB: 1,
      source: "trader" as const,
      traderName: "Peacekeeper",
      traderLevel: 3,
    };
    const one = (loyaltyLevel: string, trader = "Peacekeeper") => ({ soldBy: trader, loyaltyLevel, offers: [{ trader, loyaltyLevel }] });
    expect(partSourceLine(part, one("LL3"))).toBeNull();
    expect(partSourceLine(part, one("LL2 (Barter); LL3"))).toEqual({ label: "Also", text: "Peacekeeper LL2 (Barter)" });
    expect(partSourceLine(part, one("LL4", "Skier"))).toEqual({ label: "Wiki", text: "Skier LL4" });
    expect(partSourceLine({ ...part, source: "flea", traderName: null, traderLevel: null }, one("", "Loot Only"))).toEqual({
      label: "Wiki",
      text: "Loot only",
    });
    expect(partSourceLine({ ...part, withWeapon: true }, one("LL4", "Skier"))).toBeNull();
    expect(partSourceLine(part, undefined)).toBeNull();
  });

  it("finds which map a key belongs to from the Keys hub", async () => {
    const counts: KeyCount[] = [
      { key: "customs", name: "Customs", keys: 1, locks: 1, keyList: [{ name: "Dorm room 314 marked key", slug: "dorm-room-314-marked-key", locks: 1 }] },
      { key: "reserve", name: "Reserve", keys: 1, locks: 1, keyList: [{ name: "RB-BK marked key", slug: "rb-bk-marked-key", locks: 1 }] },
    ];
    await act(async () => root.render(<KeysHubClient counts={counts} />));
    const input = host.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => setInputValue(input, "314"));
    expect(host.textContent).toContain("Dorm room 314 marked key");
    expect(host.textContent).toContain("Customs");
    expect(host.textContent).not.toContain("RB-BK marked key");
  });

  it("filters quests on a map by Kappa and search", async () => {
    await render(
      <MapQuestsView
        gameMode="regular"
        map={{ key: "customs", name: "Customs" }}
        quests={[
          { id: "q1", name: "Debut", slug: "debut", trader: "Prapor", level: 1, faction: null, kappa: true, lightkeeper: false, keys: [] },
          { id: "q2", name: "Side Task", slug: "side-task", trader: "Skier", level: 10, faction: null, kappa: false, lightkeeper: false, keys: ["k1"] },
        ]}
        keyItems={{ k1: { name: "Machinery key", slug: "machinery-key", image: null } }}
      />
    );
    await act(async () => button((text) => text.startsWith("Kappa")).click());
    expect(host.textContent).toContain("Debut");
    expect(host.textContent).not.toContain("Side Task");
  });

  it("opens recommended builds straight into the canvas gun builder without duplicating", async () => {
    pushMock.mockReset();
    const payload = await encodeBuildSharePayload({
      id: "best",
      name: "Lowest recoil MDR",
      weaponId: "mdr-556",
      root: { itemId: "mdr-556", slots: { barrel: { itemId: "barrel-1", slots: {} } } },
      createdAt: 0,
      updatedAt: 0,
    });
    const href = `/gun-builder/share/lowest-recoil-mdr#b=${payload}`;
    await act(async () =>
      root.render(<OpenInBuilderLink href={href}>Open in gun builder</OpenInBuilderLink>)
    );
    const anchor = host.querySelector("a")!;
    expect(anchor.getAttribute("href")).toBe(`/gun-builder/share/lowest-recoil-mdr?open=1#b=${payload}`);

    await act(async () => anchor.click());
    const saved = readStore(BUILD_STORE);
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("Lowest recoil MDR");
    expect(pushMock).toHaveBeenCalledWith(`/gun-builder/${saved[0].id}`);

    // Clicking again opens the existing build rather than creating a duplicate.
    await act(async () => anchor.click());
    expect(readStore(BUILD_STORE)).toHaveLength(1);
    expect(pushMock).toHaveBeenLastCalledWith(`/gun-builder/${saved[0].id}`);
  });
});
