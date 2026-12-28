import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTarkovResourceCache, getSeason, runTarkovRead, settleTarkovRefreshes } from "@/app/lib/api/tarkov-server";
import { validateResourceData } from "@/app/lib/api/tarkov-validate";
import { blockersOf, formatPoints, pointsTotal, projectSeason, type RawSeason, type Season } from "@/app/lib/season/season";
import { legacyRedirect } from "@/app/lib/server/legacy-redirects";
import { EDGE_TTL } from "@/app/lib/server/edge-cache";
import { SeasonPage } from "@/app/season/season-page";
import { seasonTtl } from "@/app/season/season-ttl";
import { createTarkovFixtures } from "./fixtures/tarkov";

vi.mock("@/app/lib/navigation/link", () => ({
  default: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

let fixtures: Record<string, unknown>;
let requested: string[];
let down: boolean;

const raw = () => (fixtures.season as { data: RawSeason }).data;
const english = () => (fixtures.season_en as { data: Record<string, string> }).data;
const project = () => projectSeason(raw(), english(), (link) => (typeof link === "string" ? link : null))!;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fixtures = createTarkovFixtures();
  requested = [];
  down = false;
  clearTarkovResourceCache();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    requested.push(path);
    if (down) return new Response("down", { status: 503 });
    return Response.json(fixtures[path.split("/").pop()!]);
  });
});

afterEach(async () => {
  await settleTarkovRefreshes();
  vi.restoreAllMocks();
});

describe("season data", () => {
  it("reads the season from seasonal PVP's files", async () => {
    const season = (await runTarkovRead(getSeason))!;
    expect(requested.sort()).toEqual(["/pvp-season/season", "/pvp-season/season_en"]);
    expect(season.end).toBe(Date.UTC(2027, 5, 30, 9));
    expect(season).not.toHaveProperty("start");
    expect(season.global).toEqual([{ id: "uninsured", name: "No Insurance", description: ["Insurance is unavailable"], image: null }]);
    expect(season.personal[0].image).toBe("https://assets.tarkov.dev/hercules.webp");
  });

  it("takes exclusions both ways and drops unknown ones", () => {
    expect(Object.fromEntries(project().personal.map((modifier) => [modifier.id, modifier.excludes]))).toEqual({
      hercules: ["empty"],
      empty: ["hercules"],
      market: [],
      fresh: [],
    });
  });

  it("never shows a translation key", () => {
    const fresh = project().personal.find((modifier) => modifier.id === "fresh")!;
    expect(fresh).toMatchObject({ name: null, description: [], points: -1 });
  });

  it("is null without modifiers, and ignores an impossible end", () => {
    expect(projectSeason({ ...raw(), perks: null }, english(), () => null)).toBeNull();
    expect(projectSeason({ ...raw(), end: 1e300 }, english(), () => null)!.end).toBeNull();
  });

  it("refuses a misshapen file", () => {
    expect(validateResourceData("season", raw())).toBe(true);
    expect(validateResourceData("season", { ...raw(), perks: { personal: [{ id: "a", points: "6" }] } })).toBe(false);
    expect(validateResourceData("season", { ...raw(), perks: { common: [{ name: "no id" }] } })).toBe(false);
    expect(validateResourceData("season_en", { a: 1 })).toBe(false);
  });

  it("adds up points and finds what blocks a modifier", () => {
    const { personal } = project();
    expect(pointsTotal(personal, new Set(["hercules", "market"]))).toBe(2);
    expect(blockersOf(personal[1], new Set(["hercules"]))).toEqual(["hercules"]);
    expect([formatPoints(6), formatPoints(-2), formatPoints(0)]).toEqual(["+6", "−2", "0"]);
  });

  it("fails without a copy, so the page renders without modifiers and is kept only briefly", async () => {
    down = true;
    await expect(runTarkovRead(getSeason)).rejects.toThrow();
    expect(seasonTtl(null)).toBe(EDGE_TTL.behind);
    expect(seasonTtl(project())).toBe(EDGE_TTL.daily);
  });
});

describe("season page", () => {
  let host: HTMLDivElement;
  let root: Root;

  function render(season: Season | null) {
    act(() => root.render(<SeasonPage season={season} />));
  }

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const box = (name: string) => [...host.querySelectorAll("label")].find((label) => label.querySelector(".font-semibold")!.textContent === name)!.querySelector("input")!;
  const click = (name: string) => act(() => box(name).click());
  const balance = () => host.querySelector("[role=status] strong")!.textContent;

  it("shows the season's real start, its end and the points rule", () => {
    const html = renderToString(<SeasonPage season={project()} />);
    expect(html).toContain("26 December 2026");
    expect(html).toContain("30 June 2027");
    expect(html).not.toContain("October");
    expect(html).toContain("zero or higher");
    expect(html).toContain("No Insurance");
  });

  it("adds up picks, blocks what they exclude and clears", () => {
    render(project());
    expect(balance()).toBe("0");
    click("Hercules");
    expect(balance()).toBe("−6");
    expect(host.querySelector("[role=status]")!.textContent).toContain("6 more points needed");
    expect(box("Zero to Hero").disabled).toBe(true);
    expect(host.textContent).toContain("Blocked by Hercules");
    click("No Flea Market");
    expect(balance()).toBe("+2");
    expect(host.querySelector("[role=status]")!.textContent).not.toContain("needed");
    act(() => [...host.querySelectorAll("button")].find((button) => button.textContent === "Clear")!.click());
    expect(balance()).toBe("0");
    expect(box("Zero to Hero").disabled).toBe(false);
  });

  it("treats feed text as text and names what has no English", () => {
    render(project());
    expect(host.querySelector("label b")).toBeNull();
    expect(host.textContent).toContain("and <b>faster</b>");
    expect(host.textContent).toContain("Unnamed modifier");
    expect(host.textContent).not.toContain("fresh name");
  });

  it("keeps its start and rules when the modifiers can't be read", () => {
    render(null);
    expect(host.textContent).toContain("temporarily unavailable");
    expect(host.textContent).toContain("26 December 2026");
    expect(host.textContent).not.toContain("Ends");
  });
});

it("sends likely guesses at the address to the season page", () => {
  for (const path of ["/seasonal", "/seasons", "/seasons/"]) {
    expect(legacyRedirect(new URL(path, "https://www.eft-toolset.com"))).toBe("https://www.eft-toolset.com/season");
  }
  expect(legacyRedirect(new URL("https://www.eft-toolset.com/season"))).toBeNull();
});
