// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setPlatform } from "@/app/lib/server/platform";
import { isBotRequest, isBotUserAgent } from "@/app/lib/usage/bots";
import { resetUsageKeys } from "@/app/lib/usage/identity";
import { recordRequestUsage, type UsageDataPoint } from "@/app/lib/usage/record";

const BROWSERS = {
  chromeWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36",
  chrome109: "Mozilla/5.0 (Windows NT 6.1; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36",
  cubotAndroid: "Mozilla/5.0 (Linux; Android 11; CUBOT_X30 Build/RP1A.200720.011) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  safariMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  safariIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  firefox: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  firefoxWindows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 Edg/145.0.0.0",
};

const BOTS = {
  metaWebindexer:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))",
  metaWebindexerBare: "meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  facebookexternalhit: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  googlebotRenderer:
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  bingbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36",
  ahrefs: "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
  baiduspider: "Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)",
  headless: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/145.0.0.0 Safari/537.36",
};

function request(userAgent?: string, cf?: object) {
  const made = new Request("https://www.eft-toolset.com/api/usage", { headers: userAgent ? { "User-Agent": userAgent } : {} });
  if (cf) Object.defineProperty(made, "cf", { value: cf });
  return made;
}

describe("the bot filter", () => {
  it("lets real browsers through", () => {
    for (const [name, userAgent] of Object.entries(BROWSERS)) {
      expect(isBotUserAgent(userAgent), name).toBe(false);
      expect(isBotRequest(request(userAgent, { country: "GB", verifiedBotCategory: "" })), name).toBe(false);
    }
  });

  it("does not treat a missing user agent as a bot", () => {
    expect(isBotUserAgent(null)).toBe(false);
    expect(isBotRequest(request())).toBe(false);
  });

  it("catches crawlers and preview fetchers by user agent", () => {
    for (const [name, userAgent] of Object.entries(BOTS)) {
      expect(isBotUserAgent(userAgent), name).toBe(true);
      expect(isBotRequest(request(userAgent)), name).toBe(true);
    }
  });

  it("trusts Cloudflare's verified-bot signals even when the user agent looks like a browser", () => {
    expect(isBotRequest(request(BROWSERS.chromeWindows, { verifiedBotCategory: "Page Preview" }))).toBe(true);
    expect(isBotRequest(request(BROWSERS.chromeWindows, { botManagement: { verifiedBot: true, score: 1 } }))).toBe(true);
    expect(isBotRequest(request(BROWSERS.chromeWindows, { botManagement: { verifiedBot: false, score: 90 } }))).toBe(false);
  });
});

describe("server-side website events", () => {
  let written: UsageDataPoint[];
  let pending: Promise<unknown>[];

  beforeEach(() => {
    written = [];
    pending = [];
    setPlatform({ writeUsage: (point) => void written.push(point), trustedClientIpHeader: "cf-connecting-ip", waitUntil: (promise) => void pending.push(promise) });
    resetUsageKeys();
  });

  afterEach(() => {
    setPlatform();
  });

  it("are recorded for people and skipped for bots", async () => {
    recordRequestUsage(request(BROWSERS.firefox), { name: "link.create" });
    recordRequestUsage(request(BOTS.metaWebindexer), { name: "link.create" });
    recordRequestUsage(request(BROWSERS.safariMac, { verifiedBotCategory: "Search Engine Crawler" }), { name: "link.create" });
    await Promise.all(pending);
    expect(written).toHaveLength(1);
  });
});
