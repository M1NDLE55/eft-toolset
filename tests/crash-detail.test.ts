// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CRASH_NAMES, crashDetail, isCrashName, isCrashSite } from "@/app/lib/usage/crash-detail";

const ORIGIN = "https://www.eft-toolset.com";

/** An error with the given stack, as the browser that threw it wrote it. */
function thrown(name: string, message: string, stack: string) {
  const error = new Error(message);
  error.name = name;
  error.stack = stack;
  return error;
}

describe("a crash's type and place", () => {
  it("reads the first frame of a Chromium stack, below the line that repeats the message", () => {
    const error = thrown(
      "TypeError",
      "Cannot read properties of undefined (reading 'byPerSlot') at https://www.eft-toolset.com/assets/fake-AAAA.js:9:9",
      [
        "TypeError: Cannot read properties of undefined (reading 'byPerSlot') at https://www.eft-toolset.com/assets/fake-AAAA.js:9:9",
        "    at Tables (https://www.eft-toolset.com/assets/index-B3x_kq9-.js:12:34567)",
        "    at renderWithHooks (https://www.eft-toolset.com/assets/react-dom-CmQ9CYMk.js:1:2345)",
      ].join("\n")
    );
    expect(crashDetail(error, ORIGIN)).toEqual({ errorName: "TypeError", errorAt: "index-B3x_kq9-.js:12:34567" });
  });

  it("reads Firefox and Safari stacks, and a frame without a function name", () => {
    expect(crashDetail(thrown("TypeError", "e is undefined", "Tables@https://www.eft-toolset.com/assets/index-B3x_kq9-.js:12:34567\n"), ORIGIN).errorAt).toBe(
      "index-B3x_kq9-.js:12:34567"
    );
    expect(crashDetail(thrown("Error", "x", "Error: x\n    at https://www.eft-toolset.com/assets/item-0awce2bZ.js:1:99"), ORIGIN).errorAt).toBe("item-0awce2bZ.js:1:99");
  });

  it("names a DOM error React met, such as a node another script moved", () => {
    const error = new DOMException("Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.", "NotFoundError");
    Object.defineProperty(error, "stack", { value: "NotFoundError: Failed to execute 'removeChild'\n    at Xc (https://www.eft-toolset.com/assets/index-B3x_kq9-.js:8:100)" });
    expect(crashDetail(error, ORIGIN)).toEqual({ errorName: "NotFoundError", errorAt: "index-B3x_kq9-.js:8:100" });
  });

  it("says extension or other for code that isn't this build's, never its address", () => {
    const at = (url: string) => crashDetail(thrown("TypeError", "x", `TypeError: x\n    at f (${url}:1:2)`), ORIGIN).errorAt;
    expect(at("chrome-extension://abcdefghijklmnop/content.js")).toBe("extension");
    expect(at("moz-extension://1234-5678/inject.js")).toBe("extension");
    expect(at("https://evil.example/assets/index-B3x_kq9-.js")).toBe("other");
    expect(at("https://www.eft-toolset.com/item/some-item")).toBe("other");
    expect(at("https://www.eft-toolset.com/src/app/item/item-hub.tsx")).toBe("other");
    expect(at(`https://www.eft-toolset.com/assets/${"a".repeat(80)}.js`)).toBe("other");
  });

  it("sends nothing of the message, even when it looks like a frame", () => {
    const error = thrown("Error", "bad https://www.eft-toolset.com/assets/x.js:1:2", "Error: bad https://www.eft-toolset.com/assets/x.js:1:2");
    expect(crashDetail(error, ORIGIN)).toEqual({ errorName: "Error", errorAt: "none" });
  });

  it("gives two checked values for whatever was thrown", () => {
    expect(crashDetail("thrown string", ORIGIN)).toEqual({ errorName: "unnamed", errorAt: "none" });
    expect(crashDetail(null, ORIGIN)).toEqual({ errorName: "unnamed", errorAt: "none" });
    expect(crashDetail({ name: "MyOwnError: with words" }, ORIGIN)).toEqual({ errorName: "other", errorAt: "none" });
    const hostile = new Proxy({}, { get: () => { throw new Error("no"); } });
    expect(crashDetail(hostile, ORIGIN)).toEqual({ errorName: "unnamed", errorAt: "none" });
    for (const value of [crashDetail(new RangeError("x"), ORIGIN), crashDetail({ name: 42, stack: 7 }, ORIGIN)]) {
      expect(isCrashName(value.errorName)).toBe(true);
      expect(isCrashSite(value.errorAt)).toBe(true);
    }
  });

  it("checks values from a beacon: the closed names, and a script position or one of three words", () => {
    for (const name of CRASH_NAMES) expect(isCrashName(name)).toBe(true);
    expect(isCrashName("TypeError: x is not a function")).toBe(false);
    for (const site of ["index-B3x_kq9-.js:12:34567", "extension", "other", "none"]) expect(isCrashSite(site)).toBe(true);
    for (const site of ["index.js", "index.js:1", "/assets/index.js:1:2", "index.js:1:2 secret", "someone@example.com", "a b.js:1:2", 7]) {
      expect(isCrashSite(site)).toBe(false);
    }
  });
});
