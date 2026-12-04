import { useEffect, useState } from "react";
import type { GameMode } from "@/components/game-mode/mode";
import { MARKET_HISTORY_PATH, type MarketHistoryAnswer, type MarketPoint } from "./market-history";

export interface MarketHistoryState {
  /** Null until loaded (or when it couldn't be). */
  points: readonly MarketPoint[] | null;
  loading: boolean;
  failed: boolean;
}

const IDLE: MarketHistoryState = { points: null, loading: false, failed: false };

function isPoint(value: unknown): value is MarketPoint {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  const numberOrNull = (field: unknown) => field === null || (typeof field === "number" && Number.isFinite(field));
  return typeof point.t === "number" && Number.isFinite(point.t) && ["low", "avg24h", "offers", "trader"].every((key) => numberOrNull(point[key]));
}

/** Reads an item's market history (GET /api/prices/history) once per item and game mode. */
export function useMarketHistory(gameMode: GameMode, itemId: string | null | undefined, enabled = true): MarketHistoryState {
  const key = enabled && itemId ? `${gameMode}:${itemId}` : null;
  const [state, setState] = useState<{ key: string | null; value: MarketHistoryState }>({ key: null, value: IDLE });

  useEffect(() => {
    if (!key || !itemId) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ mode: gameMode, item: itemId });
    fetch(`${MARKET_HISTORY_PATH}?${query}`, { signal: controller.signal, credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as Partial<MarketHistoryAnswer>;
        if (!Array.isArray(body.points) || !body.points.every(isPoint)) throw new Error("Unexpected answer");
        setState({ key, value: { points: body.points, loading: false, failed: false } });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ key, value: { points: null, loading: false, failed: true } });
      });
    return () => controller.abort();
  }, [gameMode, itemId, key]);

  // Until this item's answer arrives, it is loading.
  return state.key === key ? state.value : key ? { points: null, loading: true, failed: false } : IDLE;
}
