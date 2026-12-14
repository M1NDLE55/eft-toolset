import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameModeProvider } from "@/components/game-mode/context";
import { KnightPage } from "@/app/knight/knight-page";
import { knightDayLabel, knightTimeLabel } from "@/app/components/knight/message-log";
import { KnightSseParser } from "@/app/lib/knight/sse-client";
import type { KnightPublicCard, KnightQuota, KnightStateResponse, KnightVisual } from "@/app/lib/knight/api-types";

const QUOTA: KnightQuota = { dailyLimit: 100, remainingDaily: 82, perMinuteLimit: 10, resetAtIso: "2026-12-11T00:00:00.000Z" };
const LOW_QUOTA: KnightQuota = { dailyLimit: 100, remainingDaily: 20, perMinuteLimit: 10, resetAtIso: "2026-12-11T00:00:00.000Z" };

const CARD: KnightPublicCard = {
  actionId: "act-1",
  toolName: "delete_build",
  title: "Delete build “Budget M4”",
  summary: "Removes the build from your library.",
  impact: "This can't be undone.",
  severity: "danger",
  targetLabel: "Budget M4",
  status: "pending",
};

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

async function waitFor(check: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  }
  throw new Error("Timed out waiting for the page.");
}

describe("Knight SSE parser", () => {
  it("joins events split across chunks, in any line ending", () => {
    const parser = new KnightSseParser();
    expect(parser.push('data: {"type":"tool","name":"x","lab')).toEqual([]);
    expect(parser.push('el":"Checking item intel"}\r')).toEqual([]);
    expect(parser.push('\n\r\n: keep-alive\n\ndata: {"type":"delta","text":"Hi"}\n')).toEqual([
      { type: "tool", name: "x", label: "Checking item intel" },
    ]);
    expect(parser.push("\n")).toEqual([{ type: "delta", text: "Hi" }]);
    expect(parser.push('event: delta\ndata: {"type":"delta","text":"!"}')).toEqual([]);
    expect(parser.flush()).toEqual([{ type: "delta", text: "!" }]);
  });

  it("reads visual events and drops ones without a kind", () => {
    const parser = new KnightSseParser();
    expect(parser.push('data: {"type":"visual","visual":{"kind":"weapon","name":"AK-74N"}}\n\ndata: {"type":"visual","visual":{}}\n\n')).toEqual([
      { type: "visual", visual: { kind: "weapon", name: "AK-74N" } },
    ]);
  });

  it("skips payloads that aren't Knight events", () => {
    const parser = new KnightSseParser();
    expect(parser.push('data: not json\n\ndata: {"type":"other"}\n\n')).toEqual([]);
  });
});

vi.mock("@/app/lib/nudges/use-nudge", () => ({
  useNudge: () => ({ look: "full", href: "", onClick: () => undefined, dismiss: () => undefined }),
}));

describe("/knight chat", () => {
  let host: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  const state = (overrides: Partial<KnightStateResponse> = {}): KnightStateResponse => ({
    messages: [],
    hasEarlier: false,
    pendingCards: [],
    quota: QUOTA,
    configured: true,
    ...overrides,
  });

  async function mount() {
    await act(async () => {
      root.render(
        <GameModeProvider>
          <KnightPage />
        </GameModeProvider>
      );
    });
  }

  function type(text: string) {
    const textarea = host.querySelector("textarea") as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(textarea, text);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  /** The initial state read the page opens with. */
  const isStateUrl = (url: string) => /^\/api\/knight\?since=\d+&tzOffset=-?\d+$/.test(url);

  function scroller() {
    return host.querySelector("[data-knight-scroll]") as HTMLDivElement;
  }

  function button(label: string) {
    return [...host.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label) as HTMLButtonElement | undefined;
  }

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    document.cookie = "eft_signed_in=1; path=/";
    Element.prototype.scrollTo = () => undefined;
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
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

  function textarea() {
    return host.querySelector("textarea") as HTMLTextAreaElement | null;
  }

  it("sends a ?q=...&send=1 question once when signed in, and clears it from the address", async () => {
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
    await mount();
    await waitFor(() => host.querySelector("strong")?.textContent === "Shortage");
    expect(sent).toEqual(["Keep or sell LEDX?"]);
    expect(host.textContent).toContain("Keep or sell LEDX?");
    expect(window.location.pathname).toBe("/knight");
    expect(window.location.search).toBe("?ref=home");
    expect(textarea()?.value).toBe("");

    // Re-rendering (and a fresh mount at the cleaned address) never asks again.
    act(() => root.unmount());
    root = createRoot(host);
    await mount();
    await waitFor(() => Boolean(textarea()));
    expect(sent).toHaveLength(1);
  });

  it("prefills and focuses the composer for ?q= without send=1", async () => {
    window.history.replaceState(null, "", "/knight?q=Customs+stash+run");
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state());
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => textarea()?.value === "Customs stash run");
    await waitFor(() => document.activeElement === textarea());
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/knight/chat")).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("prefills instead of sending when the daily quota is used up", async () => {
    window.history.replaceState(null, "", "/knight?q=Where+are+the+Goons%3F&send=1");
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state({ quota: { ...QUOTA, remainingDaily: 0 } }));
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => textarea()?.value === "Where are the Goons?");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/knight/chat")).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("shows a signed-out visitor their queued question and keeps it through sign-in", async () => {
    document.cookie = "eft_signed_in=; path=/; max-age=0";
    window.history.replaceState(null, "", "/knight?q=Budget+M4A1+under+250k&send=1");
    await mount();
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

  it("restores a pending card after a reload and settles it with Accept", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (isStateUrl(url) && !init?.method) {
        return json(
          state({
            messages: [{ id: "m1", role: "assistant", content: "Say the word and it's gone.", createdAt: Date.now(), cards: [CARD] }],
            pendingCards: [CARD],
          })
        );
      }
      if (url === "/api/knight/confirm") {
        expect(JSON.parse(String(init?.body))).toEqual({ actionId: "act-1", decision: "accept" });
        return json({
          actionId: "act-1",
          status: "executed",
          summary: "Deleted “Budget M4”.",
          systemMessage: { id: "s1", role: "system", content: "Deleted build **Budget M4**.", createdAt: Date.now() },
          pendingCards: [],
        });
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(button("Accept")));
    // Plenty of daily quota left (82/100): counter stays hidden.
    expect(host.textContent).not.toContain("82/100");
    expect(host.textContent).toContain("Delete build “Budget M4”");

    await act(async () => button("Accept")?.click());
    await waitFor(() => host.textContent?.includes("Executed") ?? false);
    expect(button("Accept")).toBeUndefined();
    expect(host.textContent).toContain("Deleted “Budget M4”.");
    expect(host.textContent).toContain("Action");
  });

  it("streams a reply with tool activity and shows the final message", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state({ quota: LOW_QUOTA }));
      if (url === "/api/knight/chat") {
        return sse([
          'data: {"type":"tool","name":"get_item_prices","label":"Checking item intel"}\n\n',
          'data: {"type":"delta","text":"Sell the "}\n\ndata: {"type":"del',
          'ta","text":"GPU."}\n\n',
          `data: ${JSON.stringify({
            type: "done",
            message: { id: "a1", role: "assistant", content: "Sell the **GPU**.", createdAt: Date.now(), toolsUsed: ["get_item_prices"] },
            pendingCards: [],
            quota: { ...LOW_QUOTA, remainingDaily: 19 },
          })}\n\n`,
        ]);
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(textarea()));
    expect(host.textContent).toContain("20/100");
    type("Price check GPU");
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    await waitFor(() => Boolean(host.querySelector("strong")));
    expect(host.querySelector("strong")?.textContent).toBe("GPU");
    expect(host.textContent).toContain("Price check GPU");
    expect(host.textContent).toContain("19/100");
    expect(host.textContent).toContain("item prices");
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });

  it("pops a tool's visual card in while streaming and keeps it on the saved reply", async () => {
    const visual: KnightVisual = {
      kind: "item",
      name: "Graphics card",
      url: "https://www.eft-toolset.com/item/graphics-card",
      image: "https://assets.tarkov.dev/gpu.webp",
      fleaNetRUB: 420000,
      bestTraderName: "Therapist",
      bestTraderRUB: 310000,
      neededTotal: 0,
      progressKnown: true,
    };
    const encoder = new TextEncoder();
    let push: (text: string) => void = () => undefined;
    let close: () => void = () => undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (text) => controller.enqueue(encoder.encode(text));
        close = () => controller.close();
      },
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state());
      if (url === "/api/knight/chat") return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(textarea()));
    type("Price check GPU");
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    await act(async () => {
      push('data: {"type":"tool","name":"get_item_prices","label":"Checking item intel"}\n\n');
      push(`data: ${JSON.stringify({ type: "visual", visual })}\n\n`);
    });
    await waitFor(() => Boolean(host.querySelector('[data-knight-visual="item"]')));
    // Live: inside the reply still being written.
    const live = host.querySelector('li[aria-busy="true"]') as HTMLElement;
    expect(live.querySelector('[data-knight-visual="item"]')).not.toBeNull();
    expect(live.querySelector('[data-knight-visual="item"] img')?.getAttribute("src")).toBe("https://assets.tarkov.dev/gpu.webp");
    expect(live.textContent).toContain("Not needed for open quests");

    await act(async () => {
      push('data: {"type":"delta","text":"Sell it on the flea."}\n\n');
      push(
        `data: ${JSON.stringify({
          type: "done",
          message: { id: "a1", role: "assistant", content: "Sell it on the flea.", createdAt: Date.now(), toolsUsed: ["get_item_prices"], visuals: [visual] },
          pendingCards: [],
          quota: { ...QUOTA, remainingDaily: 41 },
        })}\n\n`
      );
      close();
    });
    await waitFor(() => !host.querySelector('li[aria-busy="true"]'));
    const cards = host.querySelectorAll('[data-knight-visual="item"]');
    expect(cards).toHaveLength(1);
    expect(cards[0].closest("li")?.textContent).toContain("Sell it on the flea.");
    // Today's reply: live prices, no snapshot tag.
    expect(host.textContent).not.toContain("Snapshot");
  });

  it("explains a rate limit and gives the message back", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state());
      if (url === "/api/knight/chat") return json({ code: "rate_limited", message: "Slow down.", retryAfterSec: 42, quota: QUOTA }, 429);
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(host.querySelector("textarea")));
    type("Where are the Goons?");
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    await waitFor(() => host.textContent?.includes("Try again in 42s") ?? false);
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Where are the Goons?");
    // The message wasn't taken, so it isn't left in the log.
    expect(host.querySelector('ol[aria-label="Conversation with Knight"]')).toBeNull();
  });

  it("shows the sign-in gate when the server says signed out", async () => {
    fetchMock.mockResolvedValue(json({ error: "unauthorized" }, 401));
    await mount();
    await waitFor(() => host.textContent?.includes("Sign in to talk to Knight") ?? false);
    const link = [...host.querySelectorAll("a")].find((entry) => entry.textContent?.includes("Sign in to talk to Knight"));
    expect(link?.getAttribute("href")).toBe("/auth/sign-in?return=%2Fknight&placement=knight");
  });

  it("says when Knight isn't enabled on the server", async () => {
    fetchMock.mockResolvedValue(json(state({ configured: false })));
    await mount();
    await waitFor(() => host.textContent?.includes("Birdeye's lost the radio") ?? false);
    expect(host.querySelector("textarea")).toBeNull();
  });

  it("opens on today's messages only, with no New chat button and no day divider", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) {
        return json(state({ messages: [{ id: "t1", role: "assistant", content: "Morning, PMC.", createdAt: Date.now() }] }));
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => host.textContent?.includes("Morning, PMC.") ?? false);
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/knight?since=${midnight.getTime()}&tzOffset=${new Date().getTimezoneOffset()}`);
    expect(button("New chat")).toBeUndefined();
    expect(host.textContent).not.toContain("New chat");
    expect(host.querySelector('[role="separator"]')).toBeNull();
    // Nothing earlier, so no loading slot either.
    expect(host.textContent).not.toContain("Earlier messages");
  });

  it("loads the day before when scrolled to the top, with a loading label and day dividers", async () => {
    const now = Date.now();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(12, 0, 0, 0);
    let release: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (isStateUrl(url)) {
        return json(state({ hasEarlier: true, messages: [{ id: "t1", role: "user", content: "Today's question", createdAt: now }] }));
      }
      if (url.startsWith("/api/knight/history?")) {
        expect(init?.credentials).toBe("same-origin");
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => host.textContent?.includes("Today's question") ?? false);
    expect(host.textContent).not.toContain("Earlier messages");

    await act(async () => {
      scroller().scrollTop = 0;
      scroller().dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await waitFor(() => host.textContent?.includes("Earlier messages") ?? false);
    // A loading state, never a button.
    expect(button("Earlier messages")).toBeUndefined();
    expect([...host.querySelectorAll("button")].some((entry) => entry.textContent?.includes("Earlier"))).toBe(false);
    const historyUrl = String(fetchMock.mock.calls.find(([url]) => String(url).startsWith("/api/knight/history"))?.[0]);
    expect(historyUrl).toBe(`/api/knight/history?before=${now}&tzOffset=${new Date().getTimezoneOffset()}`);

    // A second scroll while it loads doesn't ask again.
    await act(async () => scroller().dispatchEvent(new Event("scroll", { bubbles: true })));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/knight/history"))).toHaveLength(1);

    await act(async () =>
      release(
        json({
          hasEarlier: false,
          messages: [
            { id: "y1", role: "user", content: "Yesterday's question", createdAt: yesterday.getTime() },
            { id: "t1", role: "user", content: "Today's question", createdAt: now },
          ],
        })
      )
    );
    await waitFor(() => host.textContent?.includes("Yesterday's question") ?? false);
    expect(host.textContent).not.toContain("Earlier messages");
    const rows = [...host.querySelectorAll('ol[aria-label="Conversation with Knight"] > li')].map((entry) => entry.textContent ?? "");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toBe(knightDayLabel(yesterday.getTime()));
    expect(rows[1]).toContain("Yesterday's question");
    expect(rows[1]).toContain("1200 HRS");
    expect(rows[2]).toBe(knightDayLabel(now));
    expect(rows[3]).toContain("Today's question");
    expect(rows[3]).toContain(knightTimeLabel(now));
  });

  it("keeps preloaded yesterday messages smoothly above the fresh-day welcome view", async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(20, 15, 0, 0);
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) {
        return json(
          state({
            hasEarlier: true,
            messages: [{ id: "y1", role: "assistant", content: "Keep the LEDX for Private Clinic.", createdAt: yesterday.getTime() }],
          })
        );
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(textarea()));
    // Yesterday's message is already in the scroll log above Today's welcome, separated by military date rules.
    expect(host.textContent).toContain("Keep the LEDX for Private Clinic.");
    expect(host.textContent).toContain("2015 HRS");
    const separators = [...host.querySelectorAll('[role="separator"]')].map((entry) => entry.getAttribute("aria-label"));
    expect(separators).toEqual([knightDayLabel(yesterday.getTime()), knightDayLabel(Date.now())]);
  });

  it("loads the day before on an upward wheel when today's chat is too short to scroll", async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state({ hasEarlier: true }));
      if (url.startsWith("/api/knight/history?")) {
        return json({ hasEarlier: true, messages: [{ id: "y1", role: "assistant", content: "Goons were on Lighthouse.", createdAt: yesterday.getTime() }] });
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(textarea()));
    // A downward wheel does nothing.
    await act(async () => scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true })));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: -40, bubbles: true })));
    await waitFor(() => host.textContent?.includes("Goons were on Lighthouse.") ?? false);
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(`/api/knight/history?before=${midnight.getTime()}&tzOffset=${new Date().getTimezoneOffset()}`);
    // Yesterday sits above today's fresh-day welcome, with military date dividers separating them.
    const separators = [...host.querySelectorAll('[role="separator"]')].map((entry) => entry.getAttribute("aria-label"));
    expect(separators).toEqual([knightDayLabel(yesterday.getTime()), knightDayLabel(Date.now())]);
  });

  it("keeps the chat up when earlier messages can't load, and retries only on a later scroll", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (isStateUrl(url)) return json(state({ hasEarlier: true, messages: [{ id: "t1", role: "user", content: "Hi", createdAt: Date.now() }] }));
      if (url.startsWith("/api/knight/history?")) throw new TypeError("Failed to fetch");
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => host.textContent?.includes("Hi") ?? false);
    await act(async () => scroller().dispatchEvent(new Event("scroll", { bubbles: true })));
    await waitFor(() => host.textContent?.includes("Earlier messages unavailable") ?? false);
    expect(host.querySelector("textarea")).not.toBeNull();
    // Straight away again: held off, no request storm.
    await act(async () => scroller().dispatchEvent(new Event("scroll", { bubbles: true })));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/knight/history"))).toHaveLength(1);
  });
  describe("rating replies", () => {
    const ACK = "eft-toolset:knight-feedback-acknowledged";
    const saved = (overrides: Record<string, unknown> = {}) => ({ id: "a_1", role: "assistant" as const, content: "About 1.2M.", createdAt: Date.now(), toolsUsed: ["get_item"], ...overrides });
    const thumb = (name: "Helpful" | "Unhelpful") => host.querySelector(`button[aria-label^="${name} reply"]`) as HTMLButtonElement | null;

    beforeEach(() => {
      window.localStorage.removeItem(ACK);
    });

    it("shows thumbs on saved replies only, with the notice until this browser first rates", async () => {
      const posts: unknown[] = [];
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (isStateUrl(url) && !init?.method) {
          return json(
            state({
              messages: [
                { id: "u_1", role: "user", content: "LEDX price?", createdAt: Date.now() - 2000 },
                { id: "m_old", role: "assistant", content: "Legacy reply.", createdAt: Date.now() - 1500 },
                saved(),
              ],
            })
          );
        }
        if (url === "/api/knight/feedback" && init?.method === "POST") {
          posts.push(JSON.parse(String(init.body)));
          return json({ saved: true, rating: "up", snapshotStored: true, created: true });
        }
        if (url === "/api/knight/feedback" && init?.method === "DELETE") {
          posts.push({ undo: JSON.parse(String(init.body)) });
          return json({ deleted: true });
        }
        throw new Error(`Unexpected ${url}`);
      });
      await mount();
      await waitFor(() => Boolean(thumb("Helpful")));
      expect(host.querySelectorAll('button[aria-label^="Helpful reply"]')).toHaveLength(1);
      expect(host.textContent).toContain("Rating shares this chat session (up to 8h)");
      const policy = [...host.querySelectorAll("a")].find((link) => link.textContent === "Policy");
      expect(policy?.getAttribute("href")).toBe("/policies/disclaimer-and-use-policy#knight-feedback");

      await act(async () => thumb("Helpful")!.click());
      await waitFor(() => thumb("Helpful")!.getAttribute("aria-pressed") === "true");
      expect(posts).toEqual([{ messageId: "a_1", rating: "up" }]);
      expect(window.localStorage.getItem(ACK)).toBe("1");
      expect(host.textContent).not.toContain("Rating shares this chat session");
      expect(host.textContent).toContain("Shared this reply and the chat before it (up to 8h)");

      // The active thumb again is an undo.
      await act(async () => thumb("Helpful")!.click());
      await waitFor(() => thumb("Helpful")!.getAttribute("aria-pressed") === "false");
      expect(posts.at(-1)).toEqual({ undo: { messageId: "a_1" } });
      expect(host.textContent).not.toContain("Shared this reply");
    });

    it("opens the reason strip on a thumbs-down, focusing the reasons, and saves a reason and a note", async () => {
      window.localStorage.setItem(ACK, "1");
      const posts: Record<string, unknown>[] = [];
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (isStateUrl(url) && !init?.method) return json(state({ messages: [saved()] }));
        if (url === "/api/knight/feedback" && init?.method === "POST") {
          posts.push(JSON.parse(String(init.body)));
          return json({ saved: true, rating: "down", snapshotStored: true, created: posts.length === 1 });
        }
        throw new Error(`Unexpected ${url}`);
      });
      await mount();
      await waitFor(() => Boolean(thumb("Unhelpful")));
      expect(host.textContent).not.toContain("Rating shares this chat session");
      await act(async () => thumb("Unhelpful")!.click());
      await waitFor(() => host.textContent?.includes("What was off?") ?? false);
      expect(host.textContent).toContain("Shared · Undo");
      const group = host.querySelector('[role="group"][aria-label="What was off with this reply"]');
      expect(document.activeElement).toBe(group);
      expect(host.querySelector("textarea#knight-feedback-note-a_1")).toBeNull();

      await act(async () => button("Wrong stats/prices")!.click());
      await waitFor(() => posts.length === 2);
      expect(posts[1]).toEqual({ messageId: "a_1", rating: "down", reason: "wrong_stats" });
      await act(async () => button("Add a note")!.click());
      const note = host.querySelector("textarea#knight-feedback-note-a_1") as HTMLTextAreaElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      act(() => {
        setter?.call(note, "  The flea price is off.  ");
        note.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => button("Save note")!.click());
      await waitFor(() => posts.length === 3);
      expect(posts[2]).toEqual({ messageId: "a_1", rating: "down", reason: "wrong_stats", comment: "The flea price is off." });
      await waitFor(() => host.textContent?.includes("Note saved") ?? false);
    });

    it("quietly hides the thumbs for a reply the server no longer has", async () => {
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (isStateUrl(url) && !init?.method) return json(state({ messages: [saved()] }));
        if (url === "/api/knight/feedback") return json({ error: { code: "not_found", message: "That reply isn't in your chat any more." } }, 404);
        throw new Error(`Unexpected ${url}`);
      });
      await mount();
      await waitFor(() => Boolean(thumb("Helpful")));
      await act(async () => thumb("Helpful")!.click());
      await waitFor(() => thumb("Helpful") === null);
      expect(host.textContent).not.toContain("Feedback not sent");
    });
  });
});
