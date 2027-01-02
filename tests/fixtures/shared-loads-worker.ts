// A minimal Worker around the loads item and best-build pages share, for tests/shared-loads-workerd.test.ts.
// Each route starts or joins one; `?endAfter=<ms>` answers after that long with the work unfinished,
// which ends the request, as the runtime ends one whose visitor left and whose waitUntil ran out.
// `&keep` leaves it its waitUntil, as just after the visitor left.
import { brotliCompressSync } from "node:zlib";
import { loadItemIndex } from "@/app/lib/api/item-index";
import { readForRender } from "@/app/lib/api/server-render";
import { installWorkerPlatform, withExecutionContext } from "@/app/lib/server/worker-platform";
import { findItemWikiPage } from "@/app/lib/wiki/snapshot";
import { ITEM_INDEX_VERSION } from "../../scripts/item-index.mjs";

const ID = "5c1d0d6d86f7744bb2683e1f";
const FILE_MS = 300;
const stamp = { fetchedAt: 1 };
const index = { version: ITEM_INDEX_VERSION, types: [], calibers: [], handbook: [], categories: [], items: [], source: { items: stamp, items_en: stamp } };
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const files: Record<string, Uint8Array> = {
  "tarkov/manifest.json": json({ version: 1, builtAt: 1, resources: { "regular/item-index": stamp } }),
  "tarkov/regular/item-index.json.br": brotliCompressSync(json(index)),
  "wiki/item-ids.json": json({ [ID]: "pages/key.json" }),
  "wiki/pages/key.json": json({ title: "Key" }),
};

let reads = 0;
const ASSETS = {
  async fetch(request: Request) {
    reads += 1;
    await new Promise((resolve) => setTimeout(resolve, FILE_MS));
    const file = files[new URL(request.url).pathname.replace("/_data/", "")];
    return file ? new Response(file as Uint8Array<ArrayBuffer>) : new Response(null, { status: 404 });
  },
};
installWorkerPlatform({ ASSETS } as unknown as Env);

const routes: Record<string, () => Promise<unknown>> = {
  "/index": async () => (await loadItemIndex("regular", null))?.source,
  "/wiki": async () => (await findItemWikiPage(ID))?.title,
  // A render of its own data, which takes as long as a file.
  "/render": () => readForRender("Test page", () => new Promise((resolve) => setTimeout(() => resolve("rendered"), FILE_MS))),
  "/reads": async () => reads,
};

export default {
  async fetch(request: Request, _env: unknown, ctx: ExecutionContext) {
    const url = new URL(request.url);
    const endAfter = url.searchParams.get("endAfter");
    const keep = endAfter === null || url.searchParams.has("keep");
    const context = { waitUntil: (work: Promise<unknown>) => void (keep && ctx.waitUntil(work)) } as unknown as ExecutionContext;
    const work = withExecutionContext(context, routes[url.pathname]);
    if (endAfter !== null) {
      work.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, Number(endAfter)));
      return new Response("ended");
    }
    try {
      return Response.json({ value: (await work) ?? null });
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 500 });
    }
  },
};
