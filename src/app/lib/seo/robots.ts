import { SITE_ORIGIN } from "@/app/lib/site";

/**
 * Search engines and AI search and answer products, which find, cite and send visitors. Claude-User and
 * Perplexity-User fetch a page when a person asks; they were already allowed by `*`. Google-Extended is a
 * robots.txt token, not a crawler: it also controls grounding in Gemini Apps, so blocking it stops Gemini citing
 * the site.
 */
export const ALLOWED_BOTS = ["Googlebot", "Bingbot", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Perplexity-User", "Claude-SearchBot", "Claude-User", "Google-Extended"];

/**
 * AI training crawlers, SEO tools and search engines with no audience here (Baiduspider, PetalBot), which crawl in
 * bulk and send no one. meta-externalagent is Meta's training crawler and meta-webindexer its indexer, which renders
 * pages in bulk and sends no visitors; Meta's link-preview fetchers (meta-externalfetcher, facebookexternalhit) stay
 * under `*`.
 */
export const BLOCKED_BOTS = ["GPTBot", "CCBot", "Bytespider", "ClaudeBot", "AhrefsBot", "SemrushBot", "MJ12bot", "DotBot", "meta-externalagent", "meta-webindexer", "Baiduspider", "PetalBot"];

export interface RobotsRules {
  rules: { userAgent: string | string[]; allow?: string; disallow?: string | string[] }[];
  sitemap: string;
}

/** Shared links, invites and members' plan pages: unlisted, never indexed (§16.1). */
export const PRIVATE_PATHS = ["/s/", "/join", "/maps/p/", "/briefing/p/"];

export default function robots(): RobotsRules {
  return {
    rules: [
      { userAgent: ALLOWED_BOTS, allow: "/", disallow: PRIVATE_PATHS },
      { userAgent: BLOCKED_BOTS, disallow: "/" },
      { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  };
}

/** robots.txt as the site has always served it. */
export function robotsTxt(rules: RobotsRules = robots()) {
  const groups = rules.rules.map((rule) =>
    [
      ...[rule.userAgent].flat().map((agent) => `User-Agent: ${agent}`),
      ...(rule.allow ? [`Allow: ${rule.allow}`] : []),
      ...[rule.disallow ?? []].flat().map((path) => `Disallow: ${path}`),
    ].join("\n")
  );
  return `${groups.join("\n\n")}\n\nSitemap: ${rules.sitemap}\n`;
}
