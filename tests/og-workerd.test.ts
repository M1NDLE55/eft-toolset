// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";

// The share image renderer runs only in the Worker, and it broke there while every Node test passed:
// satori 0.33's text shaper (harfbuzzjs) read self.location.href on load, which workerd doesn't have,
// so each quest share image failed with "Cannot read properties of undefined (reading 'href')".
// This renders one image in workerd, on the site's compatibility date.

describe("share image renderer in workerd", () => {
  let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

  beforeAll(async () => {
    const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const compatibilityDate = /"compatibility_date":\s*"([^"]+)"/.exec(config)![1];
    worker = await unstable_startWorker({
      config: fileURLToPath(new URL("./fixtures/og-worker.wrangler.jsonc", import.meta.url)),
      compatibilityDate,
      compatibilityFlags: ["nodejs_compat"],
      dev: { server: { hostname: "127.0.0.1", port: 0 }, inspector: false, logLevel: "error" },
    });
    await worker.ready;
  }, 60_000);

  afterAll(async () => {
    await worker?.dispose();
  });

  it("renders a PNG", async () => {
    const font = await readFile(new URL("../data/fonts/Inter-Regular.ttf", import.meta.url));
    const response = await worker.fetch("http://localhost/", { method: "POST", body: font });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(1, 4)].map((byte) => String.fromCharCode(byte)).join("")).toBe("PNG");
  }, 60_000);
});
