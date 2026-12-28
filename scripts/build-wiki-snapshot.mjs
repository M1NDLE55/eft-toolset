// Rebuilds data/wiki from the wiki's published dump, and with --top-up brings it up to date from the live wiki; options in DATA_ARCHITECTURE.md.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import SevenZip from "7z-wasm";
import { updateImageCredits } from "./wiki-image-credits.mjs";
import { buildSnapshotFromPages, isNewer, readDumpPages } from "./wiki-snapshot.mjs";
import { topUpPages } from "./wiki-topup.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "wiki");
const DEFAULT_URL = "https://s3.amazonaws.com/wikia_xml_dumps/e/es/escapefromtarkov_gamepedia_pages_current.xml.7z";
const TOP_UP = process.argv.includes("--top-up");
const USER_AGENT = TOP_UP
  ? "wiki-snapshot-top-up/1.0"
  : "EFT-Toolset/1.0 (+https://www.eft-toolset.com; https://github.com/M1NDLE55/eft-toolset/issues)";

function option(name) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

async function readJson(name) {
  try {
    return JSON.parse(await readFile(join(OUT, name), "utf8"));
  } catch {
    return null;
  }
}

const readManifest = () => readJson("manifest.json");

/** Records who uploaded each quest image; --no-credits, or an API that can't be read, keeps the existing credits. */
async function writeImageCredits(images, offline) {
  const result = await updateImageCredits(images, {
    existing: await readJson("image-credits.json"),
    offline,
    userAgent: USER_AGENT,
  });
  await writeFile(join(OUT, "image-credits.json"), `${JSON.stringify(result.file, null, 2)}\n`);
  for (const warning of result.warnings) console.warn(warning);
  if (result.fetched) {
    const credited = Object.values(result.file.images).filter((entry) => entry.uploader).length;
    console.log(`Credited ${credited} of ${images.length} images; licence ${JSON.stringify(result.licence)}.`);
    if (result.missing.length > 0) console.warn(`No file page for: ${result.missing.join(", ")}`);
    for (const { file, built, api } of result.mismatches) console.warn(`URL differs for ${file}: built ${built}, API ${api}`);
  }
}

/** Counts a top-up must not lower: pages only go missing when something went wrong. */
const COUNTS = ["pages", "redirects", "leftOut", "itemPages", "itemIds"];

/** The dump's snapshot topped up from the live wiki. Quest pages show only pictures the dump's had, whose credits are known. */
async function buildTopUp(dumpPages, base, source) {
  const { pages, topUp, added, changed } = await topUpPages(dumpPages, { userAgent: USER_AGENT });
  const built = buildSnapshotFromPages(pages, source, { topUp, knownImages: new Set(base.images.map((image) => image.file)) });
  console.log(`Since revision ${topUp.afterRevision}: ${added.length} new pages, ${changed.length} changed.`);
  // tarkov.dev may not have these yet: WIKI_QUESTS in src/app/lib/quests/wiki-quests.ts shows the ones named there.
  const kinds = new Map(JSON.parse(built.files.get("index.json")).pages.map((page) => [page.title, page.kind]));
  for (const title of added.filter((entry) => kinds.get(entry) === "quest")) console.log(`New quest page: ${title}`);
  for (const { title, reason } of topUp.heldBack) console.warn(`Kept the dump's version (or left out) "${title}": ${reason}`);
  for (const title of topUp.gone) console.warn(`No longer on the wiki, kept from the dump: "${title}"`);
  const drops = [
    ...COUNTS.map((name) => [name, base.manifest[name], built.manifest[name]]),
    ...Object.entries(base.manifest.kinds).map(([kind, count]) => [`${kind} pages`, count, built.manifest.kinds[kind] ?? 0]),
  ].filter(([, before, after]) => after < before);
  if (drops.length > 0 && !process.argv.includes("--allow-fewer")) {
    throw new Error(`Fewer than the dump has: ${drops.map(([name, before, after]) => `${name} ${before} to ${after}`).join(", ")}. Look into it, then pass --allow-fewer.`);
  }
  return built;
}

async function check(url, manifest) {
  const response = await fetch(url, { method: "HEAD", headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`HEAD ${url}: HTTP ${response.status}`);
  const published = {
    lastModified: response.headers.get("last-modified"),
    bytes: Number(response.headers.get("content-length")),
  };
  console.log(JSON.stringify({ newer: isNewer(manifest, published), published, current: manifest?.source ?? null }));
}

async function download(url, directory) {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  const path = join(directory, basename(new URL(url).pathname));
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
  return { path, lastModified: response.headers.get("last-modified") };
}

async function unpack(archive, directory) {
  const sevenZip = await SevenZip({ print: () => {}, printErr: (line) => console.error(line) });
  sevenZip.FS.mkdir("/work");
  sevenZip.FS.mount(sevenZip.NODEFS, { root: directory }, "/work");
  sevenZip.FS.chdir("/work");
  sevenZip.callMain(["x", "-y", "-ounpacked", basename(archive)]);
  const names = (await readdir(join(directory, "unpacked"))).filter((name) => name.endsWith(".xml"));
  if (names.length !== 1) throw new Error(`Expected one .xml in ${archive}, found ${names.length}`);
  return join(directory, "unpacked", names[0]);
}

async function main() {
  const manifest = await readManifest();
  const url = option("--url") ?? manifest?.source?.url ?? DEFAULT_URL;
  if (process.argv.includes("--check")) return check(url, manifest);

  const work = await mkdtemp(join(tmpdir(), "wiki-dump-"));
  try {
    let input = option("--file");
    if (input && !input.endsWith(".7z")) throw new Error("--file takes the dump as published, a .7z file.");
    let lastModified = null;
    if (input) {
      // Keep the archive's own folder untouched: unpack a copy.
      const copy = join(work, basename(input));
      await writeFile(copy, await readFile(input));
      input = copy;
    } else {
      ({ path: input, lastModified } = await download(url, work));
    }
    const bytes = await readFile(input);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    lastModified ??= option("--last-modified") ?? (manifest?.source?.sha256 === sha256 ? manifest.source.lastModified : null);
    const xmlPath = await unpack(input, work);
    const source = { url, file: basename(new URL(url).pathname), bytes: bytes.length, sha256, ...(lastModified ? { lastModified } : {}) };
    const dumpPages = readDumpPages(await readFile(xmlPath, "utf8"));
    const base = buildSnapshotFromPages(dumpPages, source);
    const { files, manifest: built } = TOP_UP ? await buildTopUp(dumpPages, base, source) : base;
    await rm(join(OUT, "pages"), { recursive: true, force: true });
    await rm(join(OUT, "items"), { recursive: true, force: true });
    for (const [path, json] of files) {
      await mkdir(dirname(join(OUT, path)), { recursive: true });
      await writeFile(join(OUT, path), json);
    }
    // A top-up shows no picture the dump's pages didn't, so the credits of the same dump still cover it.
    await writeImageCredits(base.images, process.argv.includes("--no-credits") || (TOP_UP && manifest?.source?.sha256 === sha256));
    console.log(
      `Wrote ${built.pages} pages (${built.pageBytes.toLocaleString("en-US")} bytes), ${built.itemPages} item pages (${built.itemPageBytes.toLocaleString("en-US")} bytes), ${built.redirects} redirects, ${built.leftOut} left-out titles, ${built.questImages} quest images on ${built.questPagesWithImages} pages; snapshot of ${built.snapshotDate}.`
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await main();
