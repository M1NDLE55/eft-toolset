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
  metadata: { title: "End of the Line" },
};

describe("a map page with no drawing yet", () => {
  it("shows the raid details, key, bosses and wiki link, and says there's no map", () => {
    const html = renderToStaticMarkup(<UndrawnMapPage data={data} />);
    expect(html).toContain("<h1");
    expect(html).toContain("End of the Line");
    expect(html).toContain("4-8 players · 40-minute raids");
    expect(html).toContain("No drawn map yet.");
    expect(html).toMatch(/href="\/item\/tunnel-map"[^>]*>Tunnel map</);
    expect(html).toContain("Povodyr</span>");
    expect(html).toContain("100%");
    expect(html).toContain("up to 7 escorts (Povodyr Guard, Povodyr Phantom Guard)");
    expect(html).toContain("75%");
    expect(html).toContain('href="https://escapefromtarkov.fandom.com/wiki/End_of_the_Line"');
    // Zone ids are no place names, and nothing links to pages a map without a drawing doesn't have.
    expect(html).not.toContain("Upper");
    expect(html).not.toMatch(/href="\/(briefing|keys)/);
  });

  it("leaves out what the data doesn't have", () => {
    const html = renderToStaticMarkup(<UndrawnMapPage data={{ ...data, players: null, raidDuration: 40, accessKeys: [], wiki: null, bosses: [] }} />);
    expect(html).toContain("40-minute raids");
    expect(html).not.toContain("players");
    expect(html).not.toContain("To enter");
    expect(html).not.toContain("bosses and spawn chances");
    expect(html).not.toContain("fandom.com");
  });
});
