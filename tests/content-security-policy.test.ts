import { describe, expect, it } from "vitest";
import { mapConfigs } from "@/app/lib/maps/maps-config";
import { buildContentSecurityPolicy, HSTS_HOST_PATTERN, securityHeaders } from "@/app/lib/security/headers";

describe("content security policy", () => {
  const policy = buildContentSecurityPolicy("production");
  const directives = new Map(policy.split("; ").map((entry) => [entry.split(" ")[0], entry]));

  it("allows scripts from this site, its inline scripts and the Cloudflare beacon, but not inline handlers", () => {
    // Cached pages can't carry a per-request nonce, and Next's inline RSC scripts can't be hashed.
    expect(directives.get("script-src")).toBe("script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com");
    expect(directives.get("script-src-attr")).toBe("script-src-attr 'none'");
    expect(directives.get("connect-src")).toBe("connect-src 'self' https://assets.tarkov.dev https://cloudflareinsights.com");
    expect(policy).not.toContain("nonce");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toContain("va.vercel-scripts.com");
  });

  it("keeps framing, plugins, base URLs and form targets locked down", () => {
    expect(directives.get("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directives.get("object-src")).toBe("object-src 'none'");
    expect(directives.get("base-uri")).toBe("base-uri 'self'");
    expect(directives.get("form-action")).toBe("form-action 'self'");
  });

  it("loads EFT Wiki images in the browser without letting scripts or fetches reach the wiki CDN", () => {
    expect(directives.get("img-src")).toBe("img-src 'self' data: blob: https://assets.tarkov.dev https://maps.tarkov.dev https://static.wikia.nocookie.net");
    const others = Array.from(directives.values()).filter((entry) => !entry.startsWith("img-src "));
    expect(others.some((entry) => entry.includes("wikia"))).toBe(false);
  });

  it("lets every map's tiles load as images and its SVG be fetched, from exact hosts", () => {
    const sources = (name: string) => directives.get(name)!.split(" ").slice(1);
    for (const config of mapConfigs) {
      for (const path of [config.tilePath, ...config.floors.map((floor) => floor.tilePath)]) {
        if (path) expect(sources("img-src"), `${config.key} tiles`).toContain(new URL(path).origin);
      }
      if (config.svgPath) expect(sources("connect-src"), `${config.key} SVG`).toContain(new URL(config.svgPath).origin);
    }
    expect(policy).not.toContain("*");
  });

  it("allows the development compiler and plain HTTP LAN dev servers only outside production", () => {
    const dev = buildContentSecurityPolicy("development");
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).not.toContain("upgrade-insecure-requests");
    expect(policy).toContain("upgrade-insecure-requests");
  });

  it("sends the policy with the other security headers", () => {
    const headers = new Map(securityHeaders("production").map(({ key, value }) => [key, value]));
    expect(headers.get("Content-Security-Policy")).toBe(policy);
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  });

  it("sends HSTS on the production domain only", () => {
    const host = new RegExp(`^${HSTS_HOST_PATTERN}$`);
    expect(host.test("eft-toolset.com")).toBe(true);
    expect(host.test("www.eft-toolset.com")).toBe(true);
    expect(host.test("tarkov-git-branch.vercel.app")).toBe(false);
    expect(host.test("eft-toolset.com.evil.example")).toBe(false);
  });
});
