import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameModeProvider, useGameMode } from "@/components/game-mode/context";
import { GAME_MODE_COOKIE, GAME_MODES, isGameMode, type GameMode } from "@/components/game-mode/mode";
import { ServerModeNote } from "@/components/game-mode/server-mode-note";
import { fetchServerFn } from "@/start";

// A page the server rendered for one game mode loads its data again when the visitor picks another.
// However the picks and the answers overlap, it ends on the mode picked last, with that mode's data.

vi.mock("@/app/lib/usage/track", () => ({ trackUsage: () => undefined }));

/** The loads in flight, oldest first: the mode each asked for (its cookie), and its answer. */
let loads: { mode: GameMode; answer: () => void }[];
let host: HTMLDivElement;
let root: Root;

const cookieMode = (): GameMode => {
  const mode = new RegExp(`${GAME_MODE_COOKIE}=([^;]*)`).exec(document.cookie)?.[1];
  return isGameMode(mode) ? mode : "regular";
};

function Picker() {
  const { setGameMode } = useGameMode();
  return GAME_MODES.map((mode) => <button key={mode} data-mode={mode} onClick={() => setGameMode(mode)} />);
}

async function settle() {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function pick(mode: GameMode) {
  await act(async () => host.querySelector<HTMLButtonElement>(`[data-mode="${mode}"]`)!.click());
  await settle();
}

/** Answers every load in flight, and any those lead to. */
async function answerAll() {
  while (loads.length > 0) {
    for (const load of loads.splice(0)) load.answer();
    await settle();
  }
}

const note = () => host.querySelector("[role=status]")?.textContent;

beforeEach(async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  document.cookie = `${GAME_MODE_COOKIE}=regular; Path=/`;
  loads = [];
  const rootRoute = createRootRoute({ component: () => <GameModeProvider><Picker /><Outlet /></GameModeProvider> });
  const page = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    loader: () => {
      const mode = cookieMode();
      return new Promise<{ gameMode: GameMode }>((resolve) => loads.push({ mode, answer: () => resolve({ gameMode: mode }) }));
    },
    component: function Page() {
      const data: { gameMode: GameMode } = page.useLoaderData();
      return <ServerModeNote rendered={data.gameMode} />;
    },
  });
  const router = createRouter({ routeTree: rootRoute.addChildren([page]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<RouterProvider router={router} />));
  await settle();
  await answerAll();
  expect(note()).toBe("Prices are live PVP prices.");
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("switching the game mode of a server-rendered page", () => {
  it("loads the mode picked last when it's picked while another is loading", async () => {
    await pick("pve");
    expect(note()).toBe("Loading PVE prices…");
    await pick("pvp-season");
    expect(loads.map((load) => load.mode)).toEqual(["pve", "pvp-season"]);
    await answerAll();
    expect(note()).toBe("Prices are live Seasonal prices.");
  });

  it("settles on the first mode when it's picked again before the other loads", async () => {
    await pick("pve");
    await pick("regular");
    await answerAll();
    expect(note()).toBe("Prices are live PVP prices.");
  });

  it("loads again when switching back to a mode it has shown", async () => {
    for (const [mode, label] of [["pve", "PVE"], ["regular", "PVP"], ["pve", "PVE"]] as const) {
      await pick(mode);
      await answerAll();
      expect(note()).toBe(`Prices are live ${label} prices.`);
    }
  });
});

it("server functions are never answered from the browser's cache, which can hold another mode's copy", async () => {
  const fetched = vi.fn(async () => new Response());
  vi.stubGlobal("fetch", fetched);
  const signal = new AbortController().signal;
  await fetchServerFn("/_serverFn/x", { method: "GET", signal });
  vi.unstubAllGlobals();
  expect(fetched).toHaveBeenCalledWith("/_serverFn/x", { method: "GET", signal, cache: "no-cache" });
});
