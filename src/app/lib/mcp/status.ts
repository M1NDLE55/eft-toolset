import { z } from "zod";
import { GAME_MODES } from "@/components/game-mode/mode";
import type { McpServer } from "@modelcontextprotocol/server";
import { tarkovDataStatus } from "@/app/lib/api/tarkov-server";
import { priceFeedStatus } from "@/app/lib/api/price-feed";
import { snapshotBuiltAt } from "@/app/lib/api/tarkov-snapshot";
import type { ToolContext } from "./context";
import { toolDefiner } from "./define-tool";
import { getDataStatusOutput } from "./output-schemas";

/** "39 minutes" for 2,340 seconds, so callers quote ages without converting units. */
export function readableDuration(seconds: number | null): string | null {
  if (seconds === null) return null;
  const [amount, unit] =
    seconds < 90 ? [seconds, "second"] : seconds < 90 * 60 ? [seconds / 60, "minute"] : seconds < 48 * 3600 ? [seconds / 3600, "hour"] : [seconds / 86_400, "day"];
  const rounded = Math.round(amount);
  return `${rounded} ${unit}${rounded === 1 ? "" : "s"}`;
}

/** Readable twins of a status row's seconds fields, to sit beside them. */
function readableAges(row: { ageSeconds: number | null; retryAfterSeconds: number | null }) {
  return { age: readableDuration(row.ageSeconds), retryAfter: readableDuration(row.retryAfterSeconds) };
}

export function registerStatusTools(server: McpServer, context: ToolContext) {
  const define = toolDefiner(server, context);
  define(
    "get_data_status",
    {
      // Reads only what this instance holds: no requests to tarkov.dev.
      annotations: { openWorldHint: false },
      outputSchema: getDataStatusOutput,
      inputSchema: {
        gameMode: z.enum(GAME_MODES).optional().describe("Only this game mode; omit for all."),
      },
    },
    async ({ gameMode }) => {
      const modes = gameMode ? [gameMode] : undefined;
      const datasets = tarkovDataStatus(modes);
      const feeds = priceFeedStatus(modes);
      const feedOn = feeds.some((feed) => feed.enabled);
      const builtAt = await snapshotBuiltAt();
      const failing = datasets.some((dataset) => dataset.state === "failing") || feeds.some((feed) => feed.state === "failing");
      return {
        status: failing ? ("degraded" as const) : ("ok" as const),
        deploymentSnapshotAsOf: builtAt === null ? null : new Date(builtAt).toISOString(),
        freshnessTargets: {
          prices: feedOn
            ? "about a minute behind tarkov.dev, which publishes about every 10 minutes; checked only when it is due to publish and the site is in use"
            : "5 minutes",
          tasksAndMaps: "1 hour",
          catalog: "1 hour (changes with game patches)",
        },
        // With the price feed on, items is only read for what changes with patches, so it isn't refreshed on a timer.
        datasets: datasets.map((dataset) => ({ ...dataset, ...readableAges(dataset), refreshAfter: readableDuration(dataset.refreshAfterSeconds) })),
        priceFeed: feeds.map((feed) => ({ ...feed, ...readableAges(feed) })),
      };
    }
  );
}
