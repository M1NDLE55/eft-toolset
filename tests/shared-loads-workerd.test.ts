// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";

// In workerd a promise can settle only while the request that created it is alive, which Node can't
// reproduce. One ended request used to leave the item index dead for every later one: "This promise was
// created by a request that has since ended, so it can never settle."

describe("loads shared between requests in workerd", () => {
  let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

  // A new isolate each time, with nothing loaded.
  beforeEach(async () => {
    const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    worker = await unstable_startWorker({
      config: fileURLToPath(new URL("./fixtures/shared-loads-worker.wrangler.jsonc", import.meta.url)),
      compatibilityDate: /"compatibility_date":\s*"([^"]+)"/.exec(config)![1],
      compatibilityFlags: ["nodejs_compat"],
      dev: { server: { hostname: "127.0.0.1", port: 0 }, inspector: false, logLevel: "error" },
    });
    await worker.ready;
  }, 60_000);

  afterEach(async () => {
    await worker?.dispose();
  });

  const ask = async (path: string) => (await worker.fetch(`http://localhost${path}`)).json();
  const end = async (path: string) => (await worker.fetch(`http://localhost${path}`)).text();
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it.each([
    ["the item index", "/index", "deployment"],
    ["the wiki's item pages", "/wiki", "Key"],
  ])("loads %s again when the request loading it ends", async (_name, path, value) => {
    const ended = end(`${path}?endAfter=150`);
    await pause(50);
    // Already waiting when that request ends.
    const waiting = [ask(path), ask(path), ask(path)];
    expect(await ended).toBe("ended");
    expect(await Promise.all(waiting)).toEqual([{ value }, { value }, { value }]);
    // And nothing dead is left for the ones after. Three reads: the one cut short, then both files, once for everyone.
    expect(await ask(path)).toEqual({ value });
    expect(await ask("/reads")).toEqual({ value: 3 });
  }, 60_000);

  it("reads a file once for requests that come together", async () => {
    await Promise.all([ask("/index"), ask("/index"), ask("/index")]);
    expect(await ask("/reads")).toEqual({ value: 2 });
  }, 60_000);

  it("gets back the render slots of visitors who left", async () => {
    await Promise.all(Array.from({ length: 30 }, () => end("/render?endAfter=50&keep")));
    expect(await ask("/render")).toEqual({ value: "rendered" });
  }, 60_000);
});
