/**
 * Crawlers that render pages and run their scripts send page views and actions like a visitor would.
 * These checks keep them out of the website stats. MCP tool calls are not filtered here.
 */

/**
 * User-agent tokens that only crawlers, preview fetchers and headless browsers send. "bot" counts only
 * as a whole word, a product token (`Googlebot/2.1`) or inside `compatible; …`, so a phone model such as
 * `CUBOT_X30` in an Android user agent is not caught.
 */
const BOT_USER_AGENT =
  /\bbot\b|[a-z]bot\/|compatible;[^)]*bot|crawler|spider|meta-webindexer|meta-externalagent|meta-externalfetcher|facebookexternalhit|headlesschrome/i;

/** True for a user agent that names a crawler or fetcher. A missing user agent is not treated as one. */
export function isBotUserAgent(userAgent: string | null | undefined) {
  return typeof userAgent === "string" && BOT_USER_AGENT.test(userAgent);
}

interface BotSignals {
  verifiedBotCategory?: unknown;
  botManagement?: { verifiedBot?: unknown };
}

/**
 * True when Cloudflare says the request comes from a verified bot (request.cf.verifiedBotCategory is
 * set, for example "Search Engine Crawler" or "Page Preview", or Bot Management's verifiedBot flag), or
 * its user agent names a crawler.
 */
export function isBotRequest(request: Request) {
  const cf = (request as { cf?: BotSignals }).cf;
  if (typeof cf?.verifiedBotCategory === "string" && cf.verifiedBotCategory !== "") return true;
  if (cf?.botManagement?.verifiedBot === true) return true;
  return isBotUserAgent(request.headers.get("user-agent"));
}
