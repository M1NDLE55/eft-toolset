import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameModeProvider } from "@/components/game-mode/context";
import { KnightPage } from "@/app/knight/knight-page";
import { KnightSseParser } from "@/app/lib/knight/sse-client";
import type { KnightPublicCard, KnightQuota, KnightStateResponse } from "@/app/lib/knight/api-types";

const QUOTA: KnightQuota = { dailyLimit: 50, remainingDaily: 42, perMinuteLimit: 6, resetAtIso: "2026-12-11T00:00:00.000Z" };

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

  it("skips payloads that aren't Knight events", () => {
    const parser = new KnightSseParser();
    expect(parser.push('data: not json\n\ndata: {"type":"other"}\n\n')).toEqual([]);
  });
});

describe("/knight chat", () => {
  let host: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  const state = (overrides: Partial<KnightStateResponse> = {}): KnightStateResponse => ({
    messages: [],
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
    vi.unstubAllGlobals();
  });

  it("restores a pending card after a reload and settles it with Accept", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/knight" && !init?.method) {
        return json(
          state({
            messages: [{ id: "m1", role: "assistant", content: "Say the word and it's gone.", createdAt: 0, cards: [CARD] }],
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
          systemMessage: { id: "s1", role: "system", content: "Deleted build **Budget M4**.", createdAt: 1 },
          pendingCards: [],
        });
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(button("Accept")));
    expect(host.textContent).toContain("42/50 left today");
    expect(host.textContent).toContain("Delete build “Budget M4”");

    await act(async () => button("Accept")?.click());
    await waitFor(() => host.textContent?.includes("Executed") ?? false);
    expect(button("Accept")).toBeUndefined();
    expect(host.textContent).toContain("Deleted “Budget M4”.");
    expect(host.textContent).toContain("Action");
  });

  it("streams a reply with tool activity and shows the final message", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/knight") return json(state());
      if (url === "/api/knight/chat") {
        return sse([
          'data: {"type":"tool","name":"get_item_prices","label":"Checking item intel"}\n\n',
          'data: {"type":"delta","text":"Sell the "}\n\ndata: {"type":"del',
          'ta","text":"GPU."}\n\n',
          `data: ${JSON.stringify({
            type: "done",
            message: { id: "a1", role: "assistant", content: "Sell the **GPU**.", createdAt: 2, toolsUsed: ["get_item_prices"] },
            pendingCards: [],
            quota: { ...QUOTA, remainingDaily: 41 },
          })}\n\n`,
        ]);
      }
      throw new Error(`Unexpected ${url}`);
    });
    await mount();
    await waitFor(() => Boolean(button("Where are the Goons?")));
    type("Price check GPU");
    await act(async () => (host.querySelector("form") as HTMLFormElement).requestSubmit());
    await waitFor(() => Boolean(host.querySelector("strong")));
    expect(host.querySelector("strong")?.textContent).toBe("GPU");
    expect(host.textContent).toContain("Price check GPU");
    expect(host.textContent).toContain("41/50 left today");
    expect(host.textContent).toContain("item prices");
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
  });

  it("explains a rate limit and gives the message back", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/knight") return json(state());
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
    // The gate's sign-in counts as a nudge, which reads the router; that isn't under test here.
    vi.doMock("@/app/lib/nudges/use-nudge", () => ({ useNudge: () => ({ look: "full", href: "", onClick: () => undefined, dismiss: () => undefined }) }));
    vi.resetModules();
    const { KnightPage: FreshPage } = await import("@/app/knight/knight-page");
    const { GameModeProvider: FreshProvider } = await import("@/components/game-mode/context");
    await act(async () => {
      root.render(
        <FreshProvider>
          <FreshPage />
        </FreshProvider>
      );
    });
    await waitFor(() => host.textContent?.includes("Sign in to talk to Knight") ?? false);
    const link = [...host.querySelectorAll("a")].find((entry) => entry.textContent?.includes("Sign in to talk to Knight"));
    expect(link?.getAttribute("href")).toBe("/auth/sign-in?return=%2Fknight&placement=knight");
    vi.doUnmock("@/app/lib/nudges/use-nudge");
  });

  it("says when Knight isn't enabled on the server", async () => {
    fetchMock.mockResolvedValue(json(state({ configured: false })));
    await mount();
    await waitFor(() => host.textContent?.includes("Birdeye's lost the radio") ?? false);
    expect(host.querySelector("textarea")).toBeNull();
  });
});
