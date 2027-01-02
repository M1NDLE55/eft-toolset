import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UndrawnMapPageData } from "@/app/maps/map/undrawn-map-page";

vi.mock("@/components/game-mode/use-public-pathname", () => ({ usePublicPathname: () => "/maps/end-of-the-line" }));
vi.mock("@/app/lib/navigation/link", () => ({
  default: ({ href, prefetch: _prefetch, children, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a {...props} href={String(href)}>
      {children}
    </a>
  ),
}));

const { UndrawnMapPage } = await import("@/app/maps/map/undrawn-map-page");

const data: UndrawnMapPageData = {
  kind: "undrawn",
  mapKey: "end-of-the-line",
  name: "End of the Line",
  players: "4-8",
  raidDuration: 40,
  accessKeys: [{ name: "Tunnel map", normalizedName: "tunnel-map" }],
  wiki: "https://escapefromtarkov.fandom.com/wiki/End_of_the_Line",
  bosses: [
    {
      name: "Povodyr",
      spawnChance: 1,
      locations: [{ zone: "BotZoneUpper", name: "Upper", chance: 1 }],
      escorts: 7,
      escortKinds: [
        { mob: "followerPovadyr", name: "Povodyr Guard" },
        { mob: "followerPovadyrPhantom", name: "Povodyr Phantom Guard" },
      ],
      spawnTimeSeconds: 3,
      trigger: null,
    },
    { name: "Povodyr Guard", spawnChance: 0.75, locations: [], escorts: 0, spawnTimeSeconds: null, trigger: null },
  ],
  extracts: {
    pmc: [
      {
        id: "povod",
        name: "Povodyr's Path",
        faction: "pmc",
        position: { x: 7, y: 26, z: 18 },
        outline: [],
        top: null,
        bottom: null,
        transferItem: { name: "Povodyr's map", count: 1, normalizedName: "povodyrs-map" },
      },
    ],
    scav: [],
    shared: [{ id: "water", name: "Flooded Basement", faction: "shared", position: { x: -124, y: -30, z: 54 }, outline: [], top: null, bottom: null, transferItem: null }],
  },
  transits: [{ id: "55", description: "Transit to Woods", position: { x: 9, y: 26, z: 38 }, conditions: null }],
  keys: [{ name: "Povodyr's key", normalizedName: "povodyrs-key", locks: 1 }],
  keylessLocks: 0,
  allLocksAreDoors: true,
  lootContainers: [
    { name: "Toolbox", count: 75 },
    { name: "Safe", count: 7 },
  ],
  coverage: { has: ["raid details", "bosses", "extracts", "a transit", "a locked door", "loot containers"], missing: ["map drawing"] },
  floorPlan: null,
  metadata: { title: "End of the Line" },
};

const before = {
  extracts: { pmc: [], scav: [], shared: [] },
  transits: [],
  keys: [],
  lootContainers: [],
  coverage: { has: ["raid details", "bosses"], missing: ["map drawing", "extracts", "loot"] },
} satisfies Partial<UndrawnMapPageData>;

describe("a map page with no drawing yet", () => {
  it("shows the raid details, key, bosses and wiki link, and says there's no map", () => {
    const html = renderToStaticMarkup(<UndrawnMapPage data={data} />);
    expect(html).toContain("<h1");
    expect(html).toContain("End of the Line");
    expect(html).toContain("4-8 players · 40-minute raids");
    expect(html).toContain(
      "No drawn map yet. tarkov.dev has published End of the Line&#x27;s raid details, bosses, extracts, a transit, a locked door and loot containers, but no map drawing yet"
    );
    expect(html).not.toMatch(/no map drawing, extracts/);
    expect(html).toMatch(/href="\/item\/tunnel-map"[^>]*>Tunnel map</);
    expect(html).toContain("Povodyr</span>");
    expect(html).toContain("100%");
    expect(html).toContain("up to 7 escorts (Povodyr Guard, Povodyr Phantom Guard)");
    expect(html).toContain("75%");
    expect(html).toContain('href="https://escapefromtarkov.fandom.com/wiki/End_of_the_Line"');
    // Extracts by who can use them, with the item to hand over linked to its page.
    expect(html).toContain("PMC extracts");
    expect(html).toContain("Povodyr&#x27;s Path");
    expect(html).toMatch(/Needs <a [^>]*href="\/item\/povodyrs-map"[^>]*>Povodyr&#x27;s map</);
    expect(html).toContain("PMC and Scav");
    expect(html).toContain("Flooded Basement");
    // What the wiki says it needs, which the data doesn't have.
    expect(html).toMatch(/Flooded Basement<\/span><span[^>]*>Sink the water level in the train station control room\. No backpack\.</);
    // A need takes as many lines as it has to rather than running past its column.
    expect(html).not.toMatch(/shrink-0[^>]*>(Needs|Sink)/);
    expect(html).not.toMatch(/always|no requirements/i);
    expect(html).toContain("End of the Line transits");
    expect(html).toContain("Transit to Woods");
    expect(html).toContain("End of the Line locked doors and keys");
    expect(html).toMatch(/href="\/item\/povodyrs-key"[^>]*>Povodyr&#x27;s key</);
    expect(html).toContain("Opens 1 locked door");
    // Container types with their counts, in the order given, and only what a count can say.
    expect(html).toContain("End of the Line loot containers");
    expect(html).toMatch(/Toolbox<\/span><span[^>]*>75<.*Safe<\/span><span[^>]*>7</);
    expect(html).toContain("It counts containers only, not loose loot, and without a drawn map we can&#x27;t show where they are.");
    // Zone ids are no place names, and nothing links to pages a map without a drawing doesn't have.
    expect(html).not.toContain("Upper");
    expect(html).not.toMatch(/href="\/(briefing|keys)/);
  });

  it("shows the game's floor plan in place of the bare note, with what's missing and where it came from", async () => {
    const { getUndrawnMap } = await import("@/app/lib/maps/undrawn");
    const floorPlan = getUndrawnMap("end-of-the-line")!.floorPlan!;
    const html = renderToStaticMarkup(<UndrawnMapPage data={{ ...data, floorPlan }} />);
    expect(html).not.toContain("No drawn map yet.");
    expect(html).toContain("Temporary floor plan. This is the in-game picture, not an interactive map");
    expect(html).toContain(
      "tarkov.dev has published End of the Line&#x27;s raid details, bosses, extracts, a transit, a locked door and loot containers, but no map drawing yet, so nothing can be drawn or planned on it"
    );
    expect(html).toContain(`alt="${floorPlan.alt.replace(/'/g, "&#x27;")}"`);
    expect(html).toContain("Game image by Battlestate Games, via the");
    expect(html).toContain('href="https://escapefromtarkov.fandom.com/wiki/File:End_of_the_Line_Ingame_Map.png"');
    // The picture comes before the lists, and still no briefing links.
    expect(html.indexOf("Temporary floor plan")).toBeLessThan(html.indexOf("End of the Line extracts"));
    expect(html).not.toMatch(/href="\/(briefing|keys)/);
  });

  it("leaves out what the data doesn't have", () => {
    const html = renderToStaticMarkup(
      <UndrawnMapPage data={{ ...data, ...before, players: null, raidDuration: 40, accessKeys: [], wiki: null, bosses: [] }} />
    );
    expect(html).toContain("40-minute raids");
    expect(html).not.toContain("players");
    expect(html).not.toContain("To enter");
    expect(html).not.toContain("bosses and spawn chances");
    expect(html).not.toContain("fandom.com");
    expect(html).not.toContain("extracts</h2>");
    expect(html).not.toContain("transits</h2>");
    expect(html).not.toContain("and keys</h2>");
    expect(html).not.toContain("loot containers");
    expect(html).toContain("but no map drawing, extracts or loot yet");
  });
});
