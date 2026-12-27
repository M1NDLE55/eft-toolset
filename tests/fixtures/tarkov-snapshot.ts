import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import { setTarkovSnapshotDirForTests } from "@/app/lib/api/tarkov-snapshot";

export const SNAPSHOT_RESOURCES = [
  "items",
  "items_en",
  "tasks",
  "tasks_en",
  "traders",
  "traders_en",
  "barters",
  "crafts",
  "hideout",
  "hideout_en",
  "maps",
  "maps_en",
];

/** Datasets only seasonal PVP has. */
export const SNAPSHOT_SEASON_RESOURCES = ["season", "season_en"];

/**
 * Writes a deployment snapshot of the fixtures for one mode (regular unless `mode` says), fetched `ageMs` ago, as
 * scripts/build-tarkov-snapshot.mjs does, and points the adapter at it. Returns its directory.
 * `validated`: the validation stamp the build recorded on each copy, if any.
 */
export async function writeTarkovSnapshot(
  fixtures: Record<string, unknown>,
  ageMs: number,
  { validated, mode = "regular" }: { validated?: string; mode?: string } = {}
) {
  const dir = await mkdtemp(join(tmpdir(), "tarkov-snapshot-"));
  await mkdir(join(dir, mode));
  const resources: Record<string, unknown> = {};
  for (const resource of SNAPSHOT_RESOURCES) {
    await writeFile(join(dir, mode, `${resource}.json.br`), brotliCompressSync(JSON.stringify(fixtures[resource])));
    resources[`${mode}/${resource}`] = { fetchedAt: Date.now() - ageMs, etag: `"${resource}-1"`, validated };
  }
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ version: 1, builtAt: Date.now() - ageMs, resources }));
  setTarkovSnapshotDirForTests(dir);
  return dir;
}

/** Serve bundled data in place of upstream requests. */
export function serveBundledSnapshot() {
  const dir = resolve("data/tarkov");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const [gameMode, resource] = new URL(String(input)).pathname.split("/").filter(Boolean);
    try {
      return new Response(brotliDecompressSync(readFileSync(join(dir, gameMode, `${resource}.json.br`))), { status: 200 });
    } catch {
      return new Response("missing", { status: 404 });
    }
  });
}
