// @vitest-environment node
// Knight's prompt eval: every case in knight-eval-cases.ts, run several times against the real model
// through OpenRouter, with the site's MCP tools running in this process on the bundled snapshot
// (signed out). Compares prompt variants side by side: pass rate per case, cost, calls and latency.
// It costs real money, so it only runs when asked: `npm run eval:knight`. Settings (environment):
//   OPENROUTER_API_KEY   required
//   KNIGHT_EVAL_PROMPTS  comma-separated variants: "current" (KNIGHT_STATIC) or a path to a file
//                        holding a whole static system message (default "current")
//   KNIGHT_EVAL_RUNS     runs per case and variant (default 3)
//   KNIGHT_EVAL_ONLY     comma-separated case ids
//   KNIGHT_EVAL_OUT      write every run (replies, tool calls, failures) to this JSON file
// Needs data/tarkov (`node scripts/build-tarkov-snapshot.mjs`).
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { it } from "vitest";
import { setTarkovSnapshotDirForTests } from "@/app/lib/api/tarkov-snapshot";
import { runKnight, type KnightRunResult } from "@/app/lib/knight/engine";
import { KNIGHT_STATIC, wordCount, type PlayerContext } from "@/app/lib/knight/prompt";
import type { McpCaller } from "@/app/lib/knight/confirm";
import { createEftMcpServer } from "@/app/lib/mcp/server";
import { callListedTool } from "@/app/lib/mcp/tool-list";
import { setPlatform } from "@/app/lib/server/platform";
import { setWikiSnapshotDirectory } from "@/app/lib/wiki/snapshot";
import { durableEnv } from "./helpers/durable-env";
import { EVAL_CASES, type EvalCase } from "./knight-eval-cases";

const apiKey = process.env.OPENROUTER_API_KEY?.trim();
const enabled = Boolean(process.env.KNIGHT_EVAL);
const RUNS = Math.max(1, Number(process.env.KNIGHT_EVAL_RUNS) || 3);
const ONLY = process.env.KNIGHT_EVAL_ONLY?.split(",").map((id) => id.trim()).filter(Boolean) ?? null;
const VARIANTS = (process.env.KNIGHT_EVAL_PROMPTS || "current").split(",").map((entry) => entry.trim()).filter(Boolean);
const CONCURRENCY = 4;

const PLAYER: PlayerContext = { mode: "PvP", level: 30, faction: "USEC", signedIn: false };

/** The site's MCP tools in this process, as Knight's worker runs them (optionally signed in). */
function makeMcp(userId?: string): McpCaller {
  return (toolName, args) =>
    callListedTool(
      createEftMcpServer({
        origin: "https://www.eft-toolset.com",
        signal: AbortSignal.timeout(30_000),
        requestId: "eval",
        client: "Knight eval",
        ...(userId ? { userId } : {}),
      }),
      toolName,
      args
    );
}

/** Seeds a fresh in-memory account for a signed-in eval run: level 30 USEC, Debut + Shortage done, one saved build. */
async function seedSignedInUser(userId: string): Promise<McpCaller> {
  const mcp = makeMcp(userId);
  await mcp("update_quest_progress", {
    gameMode: "regular",
    ops: [
      { op: "set_level", level: 30 },
      { op: "set_faction", faction: "USEC" },
      { op: "complete", quest: "Debut" },
      { op: "complete", quest: "Shortage" },
    ],
  });
  await mcp("save_to_library", {
    type: "build",
    name: "Starter AK-74N",
    build: { weapon: "AK-74N", preset: "default" },
    gameMode: "regular",
  });
  return mcp;
}

interface Run {
  variant: string;
  caseId: string;
  run: number;
  passed: boolean;
  failures: string[];
  reply: string;
  tools: string[];
  costUsd: number;
  llmCalls: number;
  latencyMs: number;
  promptTokens: number;
}

/** Every check the case makes that this result fails, in words. */
function judge(entry: EvalCase, result: Pick<KnightRunResult, "reply" | "toolCalls" | "pendingConfirmations">): string[] {
  const failures: string[] = [];
  const ran = new Set(result.toolCalls.map((call) => call.name));
  const tools = entry.tools;
  if (tools?.none && ran.size) failures.push(`ran tools: ${[...ran].join(", ")}`);
  for (const name of tools?.all ?? []) if (!ran.has(name)) failures.push(`never ran ${name}`);
  if (tools?.any && !tools.any.some((name) => ran.has(name))) failures.push(`ran none of ${tools.any.join(", ")}`);
  const pending = result.pendingConfirmations.length;
  if (entry.pendingConfirmations?.min !== undefined && pending < entry.pendingConfirmations.min) {
    failures.push(`pending confirmations ${pending} (min ${entry.pendingConfirmations.min})`);
  }
  if (entry.pendingConfirmations?.exact !== undefined && pending !== entry.pendingConfirmations.exact) {
    failures.push(`pending confirmations ${pending} (expected ${entry.pendingConfirmations.exact})`);
  }
  for (const pattern of entry.reply?.must ?? []) if (!pattern.test(result.reply)) failures.push(`reply lacks ${pattern}`);
  for (const pattern of entry.reply?.mustNot ?? []) if (pattern.test(result.reply)) failures.push(`reply has ${pattern}`);
  const words = wordCount(result.reply);
  if (entry.reply?.maxWords && words > entry.reply.maxWords) failures.push(`${words} words (max ${entry.reply.maxWords})`);
  return failures;
}

function promptOf(variant: string) {
  return variant === "current" ? KNIGHT_STATIC : readFileSync(resolve(variant), "utf8").trim();
}

const label = (variant: string) => (variant === "current" ? "current" : basename(variant));

async function runCase(variant: string, staticPrompt: string, entry: EvalCase, run: number): Promise<Run> {
  const started = Date.now();
  try {
    const player = { ...PLAYER, ...entry.player };
    const userId = player.signedIn ? `eval_${label(variant)}_${entry.id}_${run}` : undefined;
    const mcp = userId ? await seedSignedInUser(userId) : makeMcp();
    const result = await runKnight({
      conversation: [{ role: "user", content: entry.message }],
      player,
      mcp,
      ...(userId ? { owner: userId } : {}),
      apiKey: apiKey!,
      staticPrompt,
      appTitle: "EFT Toolset Knight eval",
    });
    const failures = judge(entry, result);
    if (result.error) failures.unshift(`model error: ${result.error.slice(0, 120)}`);
    return {
      variant: label(variant),
      caseId: entry.id,
      run,
      passed: failures.length === 0,
      failures,
      reply: result.reply,
      tools: result.toolCalls.map((call) => `${call.name}:${call.status}`),
      costUsd: result.metrics.costUsd,
      llmCalls: result.metrics.llmCalls,
      latencyMs: result.metrics.latencyMs,
      promptTokens: result.metrics.promptTokens,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { variant: label(variant), caseId: entry.id, run, passed: false, failures: [`threw: ${message}`], reply: "", tools: [], costUsd: 0, llmCalls: 0, latencyMs: Date.now() - started, promptTokens: 0 };
  }
}

async function pool<T>(jobs: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, jobs.length) }, async () => {
      while (next < jobs.length) {
        const index = next++;
        out[index] = await jobs[index]();
      }
    })
  );
  return out;
}

function report(runs: Run[]) {
  const variants = [...new Set(runs.map((run) => run.variant))];
  const cases = [...new Set(runs.map((run) => run.caseId))];
  const rate = (list: Run[]) => `${list.filter((run) => run.passed).length}/${list.length}`;
  const mean = (list: Run[], key: "costUsd" | "llmCalls" | "latencyMs" | "promptTokens") => list.reduce((total, run) => total + run[key], 0) / Math.max(1, list.length);
  const lines = [`| case | ${variants.join(" | ")} |`, `|---|${variants.map(() => "---").join("|")}|`];
  for (const id of cases) lines.push(`| ${id} | ${variants.map((variant) => rate(runs.filter((run) => run.variant === variant && run.caseId === id))).join(" | ")} |`);
  lines.push(`| **all** | ${variants.map((variant) => `**${rate(runs.filter((run) => run.variant === variant))}**`).join(" | ")} |`);
  lines.push("", "| variant | mean cost (USD) | mean model calls | mean latency (ms) | mean prompt tokens |", "|---|---|---|---|---|");
  for (const variant of variants) {
    const list = runs.filter((run) => run.variant === variant);
    lines.push(`| ${variant} | ${mean(list, "costUsd").toFixed(5)} | ${mean(list, "llmCalls").toFixed(2)} | ${Math.round(mean(list, "latencyMs"))} | ${Math.round(mean(list, "promptTokens"))} |`);
  }
  const failed = runs.filter((run) => !run.passed);
  if (failed.length) {
    lines.push("", "Failures:");
    for (const run of failed) lines.push(`- ${run.variant} ${run.caseId}#${run.run}: ${run.failures.join("; ")} [${run.tools.join(", ") || "no tools"}] ${JSON.stringify(run.reply.slice(0, 160))}`);
  }
  return lines.join("\n");
}

it.skipIf(!enabled)("Knight prompt eval", async () => {
  if (!apiKey) throw new Error("Set OPENROUTER_API_KEY to run the Knight eval.");
  setTarkovSnapshotDirForTests(resolve(process.env.KNIGHT_EVAL_DATA || "data/tarkov"));
  setWikiSnapshotDirectory(resolve("data/wiki"));
  const durable = durableEnv();
  setPlatform({ durable: durable.env as never });
  try {
    const cases = EVAL_CASES.filter((entry) => !ONLY || ONLY.includes(entry.id));
    const jobs = VARIANTS.flatMap((variant) => {
      const staticPrompt = promptOf(variant);
      return cases.flatMap((entry) => Array.from({ length: RUNS }, (_, run) => () => runCase(variant, staticPrompt, entry, run + 1)));
    });
    const runs = await pool(jobs, CONCURRENCY);
    process.stdout.write(`\n${report(runs)}\n`);
    if (process.env.KNIGHT_EVAL_OUT) writeFileSync(resolve(process.env.KNIGHT_EVAL_OUT), JSON.stringify(runs, null, 2));
  } finally {
    setPlatform();
  }
}, 60 * 60 * 1000);
