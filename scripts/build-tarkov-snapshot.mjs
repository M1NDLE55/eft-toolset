#!/usr/bin/env node
// Writes the tarkov.dev snapshot bundled with each deployment: every dataset the adapter reads,
// for every game mode (PVP, PVE and seasonal PVP), as brotli-compressed JSON in data/tarkov, with a manifest of when each was
// fetched and its validators. A fresh instance starts from these copies instead of waiting on
// tarkov.dev, falls back to them when tarkov.dev can't be reached, and revalidates them with
// If-None-Match, so datasets that haven't changed since the build cost a 304. See
// DATA_ARCHITECTURE.md ("Deployment snapshot").
//
// Each copy is run through the adapter's shape checks (src/app/lib/api/tarkov-validate.ts) and
// stamped with them (scripts/validation-stamp.mjs), so a Worker built from the same checks doesn't
// run them again on its cold start. It also writes each mode's compact item index
// (scripts/item-index.mjs), built from the items and items_en copies, so item search and name
// matching never parse the items file, and its map lookup (scripts/map-lookup.mjs), built from the
// maps and maps_en copies, so item pages never parse the maps file.
//
//   node scripts/build-tarkov-snapshot.mjs              fetch and write data/tarkov
//   node scripts/build-tarkov-snapshot.mjs --out dir    write elsewhere
//   node scripts/build-tarkov-snapshot.mjs --index-only rebuild only the item indexes and map lookups (and
//                                                       check unchecked copies), from the copies on disk
//
// It never fails the build: a dataset that can't be fetched, or fails the checks, keeps the copy
// already on disk, if any, and is otherwise left out (the app then waits for tarkov.dev for it, as
// before). An index or lookup that can't be built keeps the previous one, if any (the app then
// derives one from the full files).

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { validateResourceData } from "../src/app/lib/api/tarkov-validate.ts";
import { buildItemIndex } from "./item-index.mjs";
import { buildMapLookup, MAP_LOOKUP } from "./map-lookup.mjs";
import { validationStamp } from "./validation-stamp.mjs";

// The game modes, as src/components/game-mode/mode.ts lists them.
export const MODES = ["regular", "pve", "pvp-season"];
export const RESOURCES = [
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
/** Datasets tarkov.dev publishes for seasonal PVP only. */
export const SEASON_RESOURCES = ["season", "season_en"];
/** The datasets a mode has. */
export const resourcesOf = (mode) => (mode === "pvp-season" ? [...RESOURCES, ...SEASON_RESOURCES] : RESOURCES);
export const MANIFEST_VERSION = 1;
export const ITEM_INDEX = "item-index";

// TARKOV_UPSTREAM_URL is for local builds against a stand-in (scripts/mcp-load.mjs), as in the app.
const UPSTREAM = ((!process.env.VERCEL && process.env.TARKOV_UPSTREAM_URL) || "https://json.tarkov.dev").replace(/\/+$/, "");
const USER_AGENT = "EFT-Toolset/1.0 (+https://www.eft-toolset.com; https://github.com/M1NDLE55/eft-toolset/issues) snapshot-build";
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;
/** The whole snapshot gives up after this, so a hanging tarkov.dev can't hold up the build. */
const DEADLINE_MS = 120_000;
const CONCURRENCY = 4;
const MAX_BYTES = 32 * 1024 * 1024;

async function fetchResource(mode, resource, deadline) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS && !deadline.aborted; attempt++) {
    try {
      const response = await fetch(`${UPSTREAM}/${mode}/${resource}`, {
        headers: { Accept: "application/json", "Accept-Encoding": "br, gzip", "User-Agent": USER_AGENT },
        signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), deadline]),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > MAX_BYTES) throw new Error("oversized payload");
      const json = JSON.parse(text);
      if (!json || typeof json !== "object" || !("data" in json)) throw new Error("no data field");
      return {
        text,
        data: json.data,
        etag: response.headers.get("etag") ?? undefined,
        lastModified: response.headers.get("last-modified") ?? undefined,
      };
    } catch (error) {
      lastError = error;
      if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 500 * attempt * (0.5 + Math.random())));
    }
  }
  throw lastError ?? new Error("out of time");
}

async function writeAtomic(file, contents) {
  await writeFile(`${file}.tmp`, contents);
  await rename(`${file}.tmp`, file);
}

async function readManifest(out) {
  try {
    const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8"));
    return manifest?.version === MANIFEST_VERSION && manifest.resources ? manifest : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} out
 * @param {Pick<Console, "info" | "warn">} [log]
 */
export async function buildSnapshot(out, log = console) {
  const previous = await readManifest(out);
  const stamp = await validationStamp();
  const resources = {};
  const jobs = MODES.flatMap((mode) => resourcesOf(mode).map((resource) => ({ mode, resource })));
  let failed = 0;
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  async function run({ mode, resource }) {
    const key = `${mode}/${resource}`;
    try {
      if (deadline.aborted) throw new Error("out of time");
      const fetchedAt = Date.now();
      const { text, data, etag, lastModified } = await fetchResource(mode, resource, deadline);
      // The adapter's own shape checks: a copy that fails them is treated as one that couldn't be fetched.
      if (!validateResourceData(resource, data)) throw new Error("failed the shape checks");
      const raw = Buffer.from(text);
      const compressed = brotliCompressSync(raw, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length },
      });
      await mkdir(join(out, mode), { recursive: true });
      await writeAtomic(join(out, mode, `${resource}.json.br`), compressed);
      resources[key] = { fetchedAt, etag, lastModified, bytes: raw.length, compressedBytes: compressed.length, validated: stamp };
    } catch (error) {
      failed += 1;
      const kept = previous?.resources?.[key];
      if (kept) resources[key] = kept;
      log.warn(`tarkov snapshot: ${key} ${kept ? "kept the previous copy" : "left out"} (${error?.message ?? error})`);
    }
  }
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) await run(queue.shift());
    })
  );
  await stampKeptCopies(out, resources, stamp, log);
  await buildItemIndexes(out, resources, previous, log);
  await buildMapLookups(out, resources, previous, log);
  const manifest = await writeManifest(out, resources, Date.now());
  const total = Object.values(resources).reduce((sum, entry) => sum + entry.compressedBytes, 0);
  const indexes = MODES.filter((mode) => resources[`${mode}/${ITEM_INDEX}`]).length;
  const lookups = MODES.filter((mode) => resources[`${mode}/${MAP_LOOKUP}`]).length;
  log.info(
    `tarkov snapshot: ${Object.keys(resources).length - indexes - lookups}/${jobs.length} datasets, ${indexes}/${MODES.length} item indexes and ${lookups}/${MODES.length} map lookups, ${(total / 1e6).toFixed(2)} MB compressed${failed ? `, ${failed} not fetched` : ""}`
  );
  return manifest;
}

/**
 * Rebuilds only the item indexes and map lookups from the snapshot already in `out`, without
 * fetching anything, and checks any copy the current shape checks haven't.
 * @param {string} out
 * @param {Pick<Console, "info" | "warn">} [log]
 */
export async function rebuildItemIndexes(out, log = console) {
  const previous = await readManifest(out);
  if (!previous) {
    log.warn(`tarkov snapshot: no manifest in ${out}, so no item index`);
    return null;
  }
  const resources = { ...previous.resources };
  await stampKeptCopies(out, resources, await validationStamp(), log);
  await buildItemIndexes(out, resources, previous, log);
  await buildMapLookups(out, resources, previous, log);
  // The datasets are the same as before, so the snapshot keeps its build time.
  return writeManifest(out, resources, previous.builtAt);
}

/** A dataset copy in `out`, parsed: its data field. */
async function readCopy(out, mode, resource) {
  return JSON.parse(brotliDecompressSync(await readFile(join(out, mode, `${resource}.json.br`))).toString("utf8")).data;
}

/**
 * Runs the shape checks on copies kept from an earlier build that weren't checked by these checks,
 * and stamps those that pass. One that fails is left unstamped, so the adapter checks it (and
 * refuses it) as before.
 */
async function stampKeptCopies(out, resources, stamp, log) {
  for (const mode of MODES) {
    for (const resource of resourcesOf(mode)) {
      const entry = resources[`${mode}/${resource}`];
      if (!entry || entry.validated === stamp) continue;
      delete entry.validated;
      try {
        if (validateResourceData(resource, await readCopy(out, mode, resource))) entry.validated = stamp;
        else log.warn(`tarkov snapshot: ${mode}/${resource} kept from an earlier build fails the shape checks`);
      } catch (error) {
        log.warn(`tarkov snapshot: ${mode}/${resource} couldn't be checked (${error?.message ?? error})`);
      }
    }
  }
}

/** Writes each mode's item index from its items and items_en copies in `out`, and records it in `resources`. */
async function buildItemIndexes(out, resources, previous, log) {
  for (const mode of MODES) {
    const key = `${mode}/${ITEM_INDEX}`;
    delete resources[key];
    try {
      const items = resources[`${mode}/items`];
      const translations = resources[`${mode}/items_en`];
      if (!items || !translations) throw new Error("no items copy");
      const read = (resource) => readCopy(out, mode, resource);
      const source = {
        items: { fetchedAt: items.fetchedAt, etag: items.etag },
        items_en: { fetchedAt: translations.fetchedAt, etag: translations.etag },
      };
      const index = buildItemIndex(await read("items"), await read("items_en"));
      const raw = Buffer.from(JSON.stringify({ ...index, source }));
      const compressed = brotliCompressSync(raw, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length },
      });
      await writeAtomic(join(out, mode, `${ITEM_INDEX}.json.br`), compressed);
      resources[key] = {
        // The older of its two sources, as a read of both would report.
        fetchedAt: Math.min(items.fetchedAt, translations.fetchedAt),
        bytes: raw.length,
        compressedBytes: compressed.length,
        ...source,
      };
    } catch (error) {
      const kept = previous?.resources?.[key];
      if (kept) resources[key] = kept;
      log.warn(`tarkov snapshot: ${key} ${kept ? "kept the previous copy" : "left out"} (${error?.message ?? error})`);
    }
  }
}

/** Writes each mode's map lookup (scripts/map-lookup.mjs) from its maps and maps_en copies in `out`, and records it in `resources`. */
async function buildMapLookups(out, resources, previous, log) {
  for (const mode of MODES) {
    const key = `${mode}/${MAP_LOOKUP}`;
    delete resources[key];
    try {
      const maps = resources[`${mode}/maps`];
      const translations = resources[`${mode}/maps_en`];
      if (!maps || !translations) throw new Error("no maps copy");
      const source = {
        maps: { fetchedAt: maps.fetchedAt, etag: maps.etag },
        maps_en: { fetchedAt: translations.fetchedAt, etag: translations.etag },
      };
      const lookup = buildMapLookup(await readCopy(out, mode, "maps"), await readCopy(out, mode, "maps_en"));
      const raw = Buffer.from(JSON.stringify({ ...lookup, source }));
      const compressed = brotliCompressSync(raw, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length },
      });
      await writeAtomic(join(out, mode, `${MAP_LOOKUP}.json.br`), compressed);
      resources[key] = {
        fetchedAt: Math.min(maps.fetchedAt, translations.fetchedAt),
        bytes: raw.length,
        compressedBytes: compressed.length,
        ...source,
      };
    } catch (error) {
      const kept = previous?.resources?.[key];
      if (kept) resources[key] = kept;
      log.warn(`tarkov snapshot: ${key} ${kept ? "kept the previous copy" : "left out"} (${error?.message ?? error})`);
    }
  }
}

async function writeManifest(out, resources, builtAt) {
  const sorted = Object.fromEntries(Object.entries(resources).sort(([a], [b]) => a.localeCompare(b)));
  const manifest = { version: MANIFEST_VERSION, builtAt, resources: sorted };
  await mkdir(out, { recursive: true });
  await writeAtomic(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = process.argv.indexOf("--out");
  const out = index > 0 ? process.argv[index + 1] : join(process.cwd(), "data", "tarkov");
  const build = process.argv.includes("--index-only") ? rebuildItemIndexes : buildSnapshot;
  await build(out).catch((error) => {
    console.warn(`tarkov snapshot: skipped (${error?.message ?? error})`);
  });
}
