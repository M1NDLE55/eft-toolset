import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceSync } from "@/app/components/global/appearance";
import { AppearanceSetting } from "@/app/components/settings/appearance-setting";
import { appearanceScript, applyPalette, BACKGROUND, COMFORT, LEGACY_CONTENT_SCALE_KEY, PALETTE, PALETTES, paletteGradient, STYLE, WIDTH } from "@/app/lib/settings/appearance";
import { setBackground, setComfort, setPalette, setStyle, setWidth } from "@/app/lib/settings/store";
import { isSettingKey, SYNCED_PREFERENCES } from "@/app/lib/sharing/settings-keys";
import { PREFERENCE_STORES } from "@/app/lib/account-sync/settings-sync";
import { BACKUP_STORES, createBackup, parseBackup, applyRestore } from "@/app/lib/storage/backup";
import { readStore } from "@/app/lib/storage/versioned-store";
import { GRADIENT_PALETTES } from "@/app/lib/settings/gradient-palettes";
import { paintTexture } from "@/app/lib/appearance/texture";

const root = document.documentElement;
const SETTINGS = [STYLE, PALETTE, COMFORT, BACKGROUND, WIDTH];
const attributes = () => SETTINGS.map((setting) => root.getAttribute(setting.attribute));
const runScript = () => new Function(appearanceScript())();
const save = (key: string, data: unknown, version = 1) => window.localStorage.setItem(key, JSON.stringify({ version, data }));
const css = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  for (const setting of SETTINGS) root.removeAttribute(setting.attribute);
});

afterEach(() => {
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  for (const setting of SETTINGS) root.removeAttribute(setting.attribute);
  vi.restoreAllMocks();
});

describe("appearance settings", () => {
  it("default to Stash, Rustic, Medium, Solid, Compact", () => {
    expect(readStore(STYLE.store)).toBe("stash");
    expect(readStore(PALETTE.store)).toBe("rustic");
    expect(readStore(COMFORT.store)).toBe("medium");
    expect(readStore(BACKGROUND.store)).toBe("solid");
    expect(readStore(WIDTH.store)).toBe("compact");
  });

  it("have a stylesheet rule for every value other than the default", () => {
    const sheets = ["stash", "steel", "comfort", "width", "gradients", "texture"].map((sheet) => css(`src/app/appearance/${sheet}.css`)).join("\n");
    for (const setting of SETTINGS) {
      for (const value of setting.values.filter((entry) => entry !== setting.defaultValue)) {
        // Stash, the default style, is styled wherever Classic isn't: :root:not([data-style="classic"]).
        expect(sheets).toContain(`[${setting.attribute}="${value}"]`);
      }
    }
    const globals = css("src/app/globals.css");
    for (const sheet of ["stash", "steel", "comfort", "width", "gradients", "texture"]) expect(globals).toContain(`@import "./appearance/${sheet}.css"`);
  });

  it("give every palette, Rustic and Steel too, a gradient, a backdrop and a glass strength", () => {
    const gradients = css("src/app/appearance/gradients.css");
    for (const palette of PALETTES) {
      expect(paletteGradient(palette.id).stops.length).toBeGreaterThan(1);
      // Rustic is the default, with no attribute on <html>: its backdrop sits on :root itself.
      const selector = palette.id === PALETTE.defaultValue ? ":root" : `:root\\[data-palette="${palette.id}"\\]`;
      const rules = Array.from(gradients.matchAll(new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`, "g")), (match) => match[1]).join("");
      expect(rules).toMatch(/--backdrop: linear-gradient\(to bottom,/);
      expect(Number(rules.match(/--glass-through: ([\d.]+);/)?.[1])).toBeGreaterThan(0);
    }
  });

  it("include a set of ten Christmas palettes, each with its own texture drawn over the gradient", () => {
    const christmas = GRADIENT_PALETTES.filter((gradient) => gradient.collection === "christmas");
    expect(christmas).toHaveLength(10);
    expect(new Set(christmas.map((gradient) => gradient.effect)).size).toBe(10);
    const size = 120;
    for (const spec of christmas) {
      let painted: Uint8ClampedArray | undefined;
      const ctx = {
        createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
        putImageData: (image: ImageData) => (painted = image.data),
        fillText: () => {},
      } as unknown as Parameters<typeof paintTexture>[0];
      paintTexture(ctx, spec, size, size);
      // The gradient alone is flat along each row, so a row with more than one colour is texture.
      const textured = Array.from({ length: size }, (_, y) => new Set(Array.from({ length: size }, (_, x) => painted!.slice((y * size + x) * 4, (y * size + x) * 4 + 3).join())).size > 1);
      expect(textured.filter(Boolean).length, spec.id).toBeGreaterThan(size / 4);
    }
  });

  it("persist a choice and fall back to the default for an unknown one", () => {
    setStyle("classic");
    setPalette("steel");
    setComfort("high");
    setBackground("glass");
    setWidth("full");
    expect([readStore(STYLE.store), readStore(PALETTE.store), readStore(COMFORT.store), readStore(BACKGROUND.store), readStore(WIDTH.store)]).toEqual([
      "classic",
      "steel",
      "high",
      "glass",
      "full",
    ]);
    save(STYLE.store.key, "slate");
    save(COMFORT.store.key, "max");
    expect(readStore(STYLE.store)).toBe("stash");
    expect(readStore(COMFORT.store)).toBe("medium");
  });

  it("are backed up, restored and synced with the account", () => {
    for (const [key, setting] of [["settings:style", STYLE], ["settings:palette", PALETTE], ["settings:comfort", COMFORT], ["settings:background", BACKGROUND], ["settings:width", WIDTH]] as const) {
      expect(BACKUP_STORES.some((store) => store.definition.key === setting.store.key)).toBe(true);
      expect(SYNCED_PREFERENCES).toContain(key);
      expect(PREFERENCE_STORES[key]).toBe(setting.store);
    }
    setPalette("steel");
    setComfort("low");
    setBackground("glass");
    setWidth("full");
    const backup = JSON.stringify(createBackup());
    window.localStorage.clear();
    applyRestore(parseBackup(backup), "replace");
    expect(readStore(PALETTE.store)).toBe("steel");
    expect(readStore(COMFORT.store)).toBe("low");
    expect(readStore(BACKGROUND.store)).toBe("glass");
    expect(readStore(WIDTH.store)).toBe("full");
  });

  it("no longer sync content size, though the server still accepts it from older tabs", () => {
    expect(SYNCED_PREFERENCES).not.toContain("settings:content-scale");
    expect(Object.keys(PREFERENCE_STORES)).not.toContain("settings:content-scale");
    expect(BACKUP_STORES.some((store) => store.definition.key === LEGACY_CONTENT_SCALE_KEY)).toBe(false);
    expect(isSettingKey("settings:content-scale")).toBe(true);
  });

  it("match the browser colour to the palette", () => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = "#070707";
    document.head.appendChild(meta);
    applyPalette(root, "steel");
    expect(root.getAttribute("data-palette")).toBe("steel");
    expect(meta.content).toBe("#14181b");
    applyPalette(root, "rustic");
    expect(root.getAttribute("data-palette")).toBeNull();
    expect(meta.content).toBe("#0e0e0e");
  });
});

describe("appearance before first paint", () => {
  it("applies each saved setting", () => {
    setStyle("classic");
    setComfort("low");
    setPalette("yuzu-grove");
    setBackground("glass");
    setWidth("full");
    runScript();
    expect(attributes()).toEqual(["classic", "yuzu-grove", "low", "glass", "full"]);
  });

  it("leaves defaults, unknown values and other versions alone, and keeps going past bad JSON", () => {
    save(STYLE.store.key, "stash");
    save(PALETTE.store.key, "slate");
    save(COMFORT.store.key, "high", 2);
    save(BACKGROUND.store.key, "glitter");
    save(WIDTH.store.key, "huge");
    runScript();
    expect(attributes()).toEqual([null, null, null, null, null]);
    window.localStorage.setItem(STYLE.store.key, "{not json");
    setPalette("steel");
    expect(runScript).not.toThrow();
    expect(attributes()).toEqual([null, "steel", null, null, null]);
  });

  it("does not throw when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(runScript).not.toThrow();
    expect(attributes()).toEqual([null, null, null, null, null]);
  });

  it.each([
    [100, "low"],
    [112.5, "low"],
    [137.5, "high"],
    [150, "high"],
  ] as const)("moves a saved content size of %s%% onto comfort %s, once", (percent, comfort) => {
    save(LEGACY_CONTENT_SCALE_KEY, percent);
    runScript();
    expect(root.getAttribute("data-comfort")).toBe(comfort);
    expect(readStore(COMFORT.store)).toBe(comfort);
    expect(window.localStorage.getItem(LEGACY_CONTENT_SCALE_KEY)).toBeNull();
  });

  it("drops a default, odd or broken content size without changing comfort", () => {
    for (const raw of [JSON.stringify({ version: 1, data: "default" }), JSON.stringify({ version: 1, data: 125 }), "{not json", JSON.stringify({ version: 9, data: 150 })]) {
      window.localStorage.setItem(LEGACY_CONTENT_SCALE_KEY, raw);
      runScript();
      expect(window.localStorage.getItem(LEGACY_CONTENT_SCALE_KEY)).toBeNull();
      expect(window.localStorage.getItem(COMFORT.store.key)).toBeNull();
      expect(root.getAttribute("data-comfort")).toBeNull();
    }
  });

  it("keeps a comfort level already chosen over an old content size", () => {
    setComfort("medium");
    save(LEGACY_CONTENT_SCALE_KEY, 150);
    runScript();
    expect(readStore(COMFORT.store)).toBe("medium");
    expect(root.getAttribute("data-comfort")).toBeNull();
    expect(window.localStorage.getItem(LEGACY_CONTENT_SCALE_KEY)).toBeNull();
  });

  it("renders at a fixed 125% now that content size is gone", () => {
    expect(css("src/app/globals.css")).toMatch(/:root\s*\{[^}]*--content-zoom:\s*1\.25;/);
  });
});

describe("appearance after load", () => {
  it("keeps what the script applied through hydration", async () => {
    setStyle("classic");
    setComfort("high");
    runScript();
    const host = document.createElement("div");
    host.innerHTML = renderToString(<AppearanceSync />);
    document.body.appendChild(host);
    await act(async () => {
      hydrateRoot(host, <AppearanceSync />);
    });
    expect(attributes()).toEqual(["classic", null, "high", null, null]);
  });

  it("applies choices from Settings straight away and saves them", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    act(() =>
      createRoot(host).render(
        <>
          <AppearanceSync />
          <AppearanceSetting />
        </>
      )
    );
    const option = (group: string, name: string) =>
      [...host.querySelectorAll<HTMLButtonElement>(`[aria-labelledby="appearance-${group}"] [role="radio"]`)].find((button) =>
        button.textContent?.startsWith(name)
      )!;
    act(() => option("style", "Classic").click());
    act(() => option("colours", "Steel").click());
    act(() => option("comfort", "High").click());
    expect(attributes()).toEqual(["classic", "steel", "high", null, null]);
    expect(option("background", "Solid").getAttribute("aria-checked")).toBe("true");
    // Steel has its own gradient, so Smoked glass works with it as with the gradient palettes.
    act(() => option("background", "Smoked glass").click());
    expect(attributes()).toEqual(["classic", "steel", "high", "glass", null]);
    expect(option("background", "Smoked glass").getAttribute("aria-checked")).toBe("true");
    act(() => option("colours", "Yuzu grove").click());
    expect(attributes()).toEqual(["classic", "yuzu-grove", "high", "glass", null]);
    expect(readStore(BACKGROUND.store)).toBe("glass");
    act(() => option("background", "Solid").click());
    act(() => option("colours", "Steel").click());
    expect(option("comfort", "High").getAttribute("aria-checked")).toBe("true");
    expect(readStore(COMFORT.store)).toBe("high");
    act(() => option("width", "Full").click());
    expect(root.getAttribute("data-width")).toBe("full");
    expect(readStore(WIDTH.store)).toBe("full");
    act(() => option("width", "Compact").click());
    act(() => option("comfort", "Medium").click());
    act(() => option("style", "Stash").click());
    expect(attributes()).toEqual([null, "steel", null, null, null]);
  });
});
