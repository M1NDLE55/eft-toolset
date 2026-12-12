import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KnightQuota, KnightStateResponse } from "@/app/lib/knight/api-types";

let pathname = "/";
const pushMock = vi.fn();
vi.mock("@/app/lib/navigation/hooks", () => ({
  usePathname: () => pathname,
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
// The gate's sign-in counts as a nudge, which reads the router; that isn't under test here.
vi.mock("@/app/lib/nudges/use-nudge", () => ({ useNudge: () => ({ look: "full", href: "", onClick: () => undefined, dismiss: () => undefined }) }));

const { KNIGHT_ASK_MAX_CHARS, askKnightHref, parseKnightAskParams } = await import("@/app/lib/knight/ask-link");
const { appLinks, navLinks } = await import("@/app/lib/links");
const { KnightStrip, KNIGHT_STRIP_PROMPTS } = await import("@/app/components/home/knight-strip");
const { Header } = await import("@/app/components/global/header");
const { SiteFooter } = await import("@/app/components/global/site-footer");
const { KnightPage } = await import("@/app/knight/knight-page");
const { knightReturnPath } = await import("@/app/components/knight/knight-gate");
const { GameModeProvider } = await import("@/components/game-mode/context");

const QUOTA: KnightQuota = { dailyLimit: 100, remainingDaily: 82, perMinuteLimit: 10, resetAtIso: "2026-12-11T00:00:00.000Z" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function sse(chunks: string[]) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const state = (overrides: Partial<KnightStateResponse> = {}): KnightStateResponse => ({
  messages: [],
  hasEarlier: false,
  pendingCards: [],
  quota: QUOTA,
  configured: true,
  ...overrides,
});

const isStateUrl = (url: string) => /^\/api\/knight\?since=\d+&tzOffset=-?\d+$/.test(url);

let host: HTMLDivElement;
let root: Root;

async function waitFor(check: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
  throw new Error("Timed out waiting for the page.");
}

async function render(node: React.ReactNode) {
  await act(async () => root.render(<GameModeProvider>{node}</GameModeProvider>));
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollTo = () => undefined;
  pushMock.mockReset();
  pathname = "/";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.cookie = "eft_signed_in=; path=/; max-age=0";
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("Knight ask links", () => {
  it("builds /knight links with an optional prompt and send flag", () => {
    expect(askKnightHref()).toBe("/knight");
    expect(askKnightHref("   ")).toBe("/knight");
    expect(askKnightHref("", { send: true })).toBe("/knight");
    expect(askKnightHref("Keep or sell LEDX?")).toBe("/knight?q=Keep+or+sell+LEDX%3F");
    expect(askKnightHref("Keep or sell LEDX?", { send: true })).toBe("/knight?q=Keep+or+sell+LEDX%3F&send=1");
  });

  it("collapses whitespace and control characters and caps the length", () => {
    expect(askKnightHref("  Customs\n\tstash\u0000 run  ")).toBe("/knight?q=Customs+stash+run");
    const long = "x".repeat(KNIGHT_ASK_MAX_CHARS + 50);
    const parsed = parseKnightAskParams(new URL(askKnightHref(long), "https://x.invalid").search);
    expect(parsed?.prompt).toHaveLength(KNIGHT_ASK_MAX_CHARS);
  });

  it("parses the handoff back from a query string", () => {
    expect(parseKnightAskParams("")).toBeNull();
    expect(parseKnightAskParams("?q=")).toBeNull();
    expect(parseKnightAskParams("?q=%20%0A%20")).toBeNull();
    expect(parseKnightAskParams("?send=1")).toBeNull();
    expect(parseKnightAskParams("?q=Where+are+the+Goons%3F")).toEqual({ prompt: "Where are the Goons?", autoSend: false });
    expect(parseKnightAskParams("?q=Hi&send=1")).toEqual({ prompt: "Hi", autoSend: true });
    expect(parseKnightAskParams("?q=Hi&send=true")).toEqual({ prompt: "Hi", autoSend: false });
    expect(parseKnightAskParams(`?q=${"y".repeat(KNIGHT_ASK_MAX_CHARS * 2)}`)?.prompt).toHaveLength(KNIGHT_ASK_MAX_CHARS);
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

describe("Knight in the navigation", () => {
  it("lists Knight first, once, in the tools and the nav", () => {
    expect(appLinks[0]).toMatchObject({ text: "Knight", href: "/knight" });
    expect(navLinks[0]?.href).toBe("/knight");
    expect(navLinks.filter((link) => link.href === "/knight")).toHaveLength(1);
    expect(new Set(navLinks.map((link) => link.href)).size).toBe(navLinks.length);
  });

  it("shows Knight's face in the desktop nav and keeps him out of the mobile header bar", async () => {
    await render(<Header />);
    const nav = host.querySelector('nav[aria-label="Tools"]') as HTMLElement;
    const knightLinks = [...nav.querySelectorAll('a[href="/knight"]')];
    expect(knightLinks).toHaveLength(1);
    expect(knightLinks[0]?.querySelector('img.site-nav-avatar[src="/knight-avatar.webp"]')).not.toBeNull();
    expect(knightLinks[0]?.textContent).toBe("Knight");
    // First item after Home.
    expect(nav.querySelector("a")?.getAttribute("href")).toBe("/knight");
    // No separate avatar button in the mobile header bar — Knight lives inside the sliding menu.
    expect(host.querySelector('a[aria-label="Ask Knight"]')).toBeNull();
  });

  it("shows Knight first with his avatar inside the sliding mobile menu and highlights him on /knight", async () => {
    pathname = "/knight";
    await render(<Header />);
    const menuTrigger = host.querySelector('button[aria-label="Open menu"]') as HTMLButtonElement;
    await act(async () => {
      menuTrigger.click();
    });
    const mobileNav = document.querySelector('nav[aria-label="Mobile navigation"]') as HTMLElement;
    expect(mobileNav).not.toBeNull();
    const first = mobileNav.querySelector("a") as HTMLAnchorElement;
    expect(first.getAttribute("href")).toBe("/knight");
    expect(first.getAttribute("aria-current")).toBe("page");
    expect(first.querySelector('img[src="/knight-avatar.webp"]')).not.toBeNull();
  });

  it("lists Knight under Tools in the footer", async () => {
    await render(<SiteFooter />);
    const tools = host.querySelector('nav[aria-label="Tools"]') as HTMLElement;
    expect(tools.querySelectorAll('a[href="/knight"]')).toHaveLength(1);
  });
});

describe("Home Knight strip", () => {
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
    expect(input().placeholder).toBe("Ask Knight anything…");
    type("  Best ammo for the AK-74N?  ");
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    expect(pushMock).toHaveBeenCalledWith("/knight?q=Best+ammo+for+the+AK-74N%3F&send=1");
  });

  it("opens plain /knight when submitted empty", async () => {
    await render(<KnightStrip compact />);
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    expect(pushMock).toHaveBeenCalledWith("/knight");
  });

  it("links each prompt chip to an auto-sent question, and the call sign to /knight", async () => {
    await render(<KnightStrip />);
    const chips = [...host.querySelectorAll('ul[aria-label="Try asking Knight"] a')];
    expect(chips.map((chip) => chip.textContent)).toEqual([...KNIGHT_STRIP_PROMPTS]);
    for (const chip of chips) {
      const href = chip.getAttribute("href") ?? "";
      expect(href).toBe(askKnightHref(chip.textContent ?? "", { send: true }));
      expect(href.endsWith("&send=1")).toBe(true);
    }
    expect(host.querySelector('a[href="/knight"]')?.textContent).toContain("Knight");
    expect(host.querySelector('img[src="/knight-avatar.webp"]')).not.toBeNull();
  });
});

describe("/knight?q= handoff", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  function textarea() {
    return host.querySelector("textarea") as HTMLTextAreaElement | null;
  }

  it("sends a ?q=...&send=1 question once when signed in, and clears it from the address", async () => {
    document.cookie = "eft_signed_in=1; path=/";
    window.history.replaceState(null, "", "/knight?q=Keep+or+sell+LEDX%3F&send=1&ref=home");
    const sent: string[] = [];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (isStateUrl(url)) return json(state());
      if (url === "/api/knight/chat") {
        sent.push(JSON.parse(String(init?.body)).message);
        return sse([
          `data: ${JSON.stringify({
            type: "done",
            message: { id: "a1", role: "assistant", content: "Keep it for **Shortage**.", createdAt: Date.now() },
            pendingCards: [],
            quota: { ...QUOTA, remainingDaily: 81 },
          })}\n\n`,
        ]);
      }
      throw new Error(`Unexpected ${url}`);
    });
    await render(<KnightPage />);
    await waitFor(() => host.querySelector("strong")?.textContent === "Shortage");
    expect(sent).toEqual(["Keep or sell LEDX?"]);
    expect(host.textContent).toContain("Keep or sell LEDX?");
    expect(window.location.pathname).toBe("/knight");
    expect(window.location.search).toBe("?ref=home");
    expect(textarea()?.value).toBe("");

    // Re-rendering (and a fresh mount at the cleaned address) never asks again.
    act(() => root.unmount());
    root = createRoot(host);
    await render(<KnightPage />);
    await waitFor(() => Boolean(textarea()));
    expect(sent).toHaveLength(1);
  });

  it("prefills and focuses the composer for ?q= without send=1", async () => {
    document.cookie = "eft_signed_in=1; path=/";
    window.history.replaceState(null, "", "/knight?q=Customs+stash+run");
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state());
      throw new Error(`Unexpected ${url}`);
    });
    await render(<KnightPage />);
    await waitFor(() => textarea()?.value === "Customs stash run");
    await waitFor(() => document.activeElement === textarea());
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/knight/chat")).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("prefills instead of sending when the daily quota is used up", async () => {
    document.cookie = "eft_signed_in=1; path=/";
    window.history.replaceState(null, "", "/knight?q=Where+are+the+Goons%3F&send=1");
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state({ quota: { ...QUOTA, remainingDaily: 0 } }));
      throw new Error(`Unexpected ${url}`);
    });
    await render(<KnightPage />);
    await waitFor(() => textarea()?.value === "Where are the Goons?");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/knight/chat")).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("shows a signed-out visitor their queued question and keeps it through sign-in", async () => {
    window.history.replaceState(null, "", "/knight?q=Budget+M4A1+under+250k&send=1");
    await render(<KnightPage />);
    await waitFor(() => host.textContent?.includes("Sign in to talk to Knight") ?? false);
    expect(host.textContent).toContain("Queued question");
    expect(host.textContent).toContain("“Budget M4A1 under 250k”");
    const link = [...host.querySelectorAll("a")].find((entry) => entry.textContent?.includes("Sign in to talk to Knight"));
    const href = new URL(link?.getAttribute("href") ?? "", "https://x.invalid");
    expect(href.pathname).toBe("/auth/sign-in");
    expect(href.searchParams.get("return")).toBe("/knight?q=Budget+M4A1+under+250k&send=1");
    expect(href.searchParams.get("placement")).toBe("knight");
    // Signed out, the question stays in the address so a refresh keeps it.
    expect(window.location.search).toBe("?q=Budget+M4A1+under+250k&send=1");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the plain gate when nothing is queued", async () => {
    window.history.replaceState(null, "", "/knight");
    await render(<KnightPage />);
    await waitFor(() => host.textContent?.includes("Sign in to talk to Knight") ?? false);
    expect(host.textContent).not.toContain("Queued question");
    const link = [...host.querySelectorAll("a")].find((entry) => entry.textContent?.includes("Sign in to talk to Knight"));
    expect(link?.getAttribute("href")).toBe("/auth/sign-in?return=%2Fknight&placement=knight");
  });
});
