import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposedItem } from "@/app/lib/cache/types";
import { knightReturnPath } from "@/app/components/knight/knight-gate";
import { KNIGHT_ASK_MAX_CHARS, askKnightHref, parseKnightAskParams } from "@/app/lib/knight/ask-link";
import { KnightStrip } from "@/app/components/home/knight-strip";
import { ItemHeader } from "@/app/components/item/item-header";
import { MapsHome } from "@/app/components/maps/maps-home";
import { GameModeProvider } from "@/components/game-mode/context";

const pushMock = vi.fn();
vi.mock("@/app/lib/navigation/hooks", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: pushMock, prefetch: () => undefined, replace: () => undefined, refresh: () => undefined }),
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

describe("Knight ask links", () => {
  it("collapses whitespace and control characters and caps the length", () => {
    expect(askKnightHref("  Customs\n\tstash\u0000 run  ")).toBe("/knight?q=Customs+stash+run");
    const long = "x".repeat(KNIGHT_ASK_MAX_CHARS + 50);
    const parsed = parseKnightAskParams(new URL(askKnightHref(long), "https://x.invalid").search);
    expect(parsed?.prompt).toHaveLength(KNIGHT_ASK_MAX_CHARS);
  });

  it("requires an explicit send flag and a nonempty prompt to auto-send", () => {
    expect(parseKnightAskParams("?q=%20%0A&send=1")).toBeNull();
    expect(parseKnightAskParams("?q=Hi&send=true")?.autoSend).toBe(false);
  });

  it("keeps the sign-in return path under the cap, even for a long non-ASCII question", () => {
    expect(knightReturnPath()).toBe("/knight");
    expect(knightReturnPath("Keep or sell LEDX?", true)).toBe("/knight?q=Keep+or+sell+LEDX%3F&send=1");
    const path = knightReturnPath("Ж".repeat(KNIGHT_ASK_MAX_CHARS), true);
    expect(path.length).toBeLessThanOrEqual(500);
    expect(path.endsWith("&send=1")).toBe(true);
    expect(parseKnightAskParams(new URL(path, "https://x.invalid").search)?.prompt).toMatch(/^Ж+$/);
  });
});

describe("Ask Knight handoffs on the tool pages", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (node: ReactNode) => act(async () => root.render(<GameModeProvider>{node}</GameModeProvider>));
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    pushMock.mockReset();
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  function input() {
    return host.querySelector("#home-knight-question") as HTMLInputElement;
  }

  function type(text: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(input(), text);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("sends a typed question to /knight and asks straight away", async () => {
    await render(<KnightStrip />);
    type("  Best ammo for the AK-74N?  ");
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    expect(pushMock).toHaveBeenCalledWith("/knight?q=Best+ammo+for+the+AK-74N%3F&send=1");
  });

  it("opens plain /knight when submitted empty", async () => {
    await render(<KnightStrip layout="market" />);
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    expect(pushMock).toHaveBeenCalledWith("/knight");
  });

  it("auto-sends the selected item's name", async () => {
    await render(<ItemHeader item={item} />);
    const links = host.querySelectorAll<HTMLAnchorElement>('a[href^="/knight"]');
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(parseKnightAskParams(link.search)).toEqual({ prompt: expect.stringContaining(item.name), autoSend: true });
    }
  });

  it("leaves a suggested route editable before sending", async () => {
    await render(<MapsHome />);
    const link = host.querySelector<HTMLAnchorElement>('a[href^="/knight?q="]');
    expect(parseKnightAskParams(link!.search)).toEqual({ prompt: expect.stringContaining("Customs"), autoSend: false });
  });
});
