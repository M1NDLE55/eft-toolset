// Where a page crash happened, for the Worker's logs. A `crash` page error says nothing more than
// the page it happened on, so one that doesn't happen again can't be found. This adds two values a
// visitor can't put words into: the error's type, from a closed list, and the place in the site's
// own code that threw it (a script file of this build, with line and column), checked to have that
// shape. Never the error's message or anything else from its stack. The browser works them out
// (crashDetail) and the server checks them again (isCrashName, isCrashSite) before logging them; they
// aren't written to the usage stats. Imported by the browser and the server, so it imports nothing.

/** The error types a crash is told apart by: the language's own, and the DOM's that React can meet. */
export const CRASH_NAMES = [
  "Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError", "AggregateError",
  "NotFoundError", "HierarchyRequestError", "InvalidStateError", "InvalidCharacterError", "NotSupportedError",
  "SecurityError", "QuotaExceededError", "DataCloneError", "AbortError",
  // A name outside this list, or something thrown that has none (a string, null).
  "other", "unnamed",
] as const;
export type CrashName = (typeof CRASH_NAMES)[number];

/**
 * A crash's place: `<script>.js:<line>:<column>` in this build's /assets/ (map it with a source map
 * of the deploy's build), `extension` for a browser extension's script, `other` for any other
 * script (an inline one, another site's, the dev server's), `none` without a stack to read.
 */
export type CrashSite = string;

const SITE = /^[A-Za-z0-9_.-]{1,64}\.js:\d{1,7}:\d{1,7}$/;
const SITE_WORDS = new Set(["extension", "other", "none"]);
const EXTENSION_SCHEMES = new Set(["chrome-extension:", "moz-extension:", "safari-extension:", "safari-web-extension:"]);
/** A stack line's script and position, as V8 (`at f (url:1:2)`), Firefox and Safari (`f@url:1:2`) write them. */
const FRAME = /([a-z][a-z0-9+.-]*:\/\/[^\s()]+):(\d+):(\d+)\)?\s*$/i;

export function isCrashName(value: unknown): value is CrashName {
  return typeof value === "string" && (CRASH_NAMES as readonly string[]).includes(value);
}

export function isCrashSite(value: unknown): value is CrashSite {
  return typeof value === "string" && value.length <= 64 && (SITE_WORDS.has(value) || SITE.test(value));
}

function crashName(name: unknown): CrashName {
  if (typeof name !== "string" || name === "") return "unnamed";
  return isCrashName(name) && name !== "other" && name !== "unnamed" ? name : "other";
}

/** The first frame of the stack: below V8's first line, which repeats the name and message. */
function crashSite(error: { name?: unknown; message?: unknown; stack?: unknown }, origin: string): CrashSite {
  let stack = typeof error.stack === "string" ? error.stack : "";
  const name = typeof error.name === "string" ? error.name : "";
  const message = typeof error.message === "string" ? error.message : "";
  const head = message ? `${name}: ${message}` : name;
  if (head && stack.startsWith(head)) stack = stack.slice(head.length);
  for (const line of stack.split("\n")) {
    const frame = FRAME.exec(line);
    if (!frame) continue;
    let url: URL;
    try {
      url = new URL(frame[1]);
    } catch {
      return "other";
    }
    if (EXTENSION_SCHEMES.has(url.protocol)) return "extension";
    const file = /^\/assets\/([^/]+\.js)$/.exec(url.pathname)?.[1];
    const site = `${file}:${frame[2]}:${frame[3]}`;
    return url.origin === origin && file && isCrashSite(site) ? site : "other";
  }
  return "none";
}

/**
 * A crash's type and place, worked out in the browser. Total, like pageErrorKind: whatever was
 * thrown, the answer is two values that pass the server's checks.
 */
export function crashDetail(error: unknown, origin: string): { errorName: CrashName; errorAt: CrashSite } {
  if (typeof error !== "object" || error === null) return { errorName: "unnamed", errorAt: "none" };
  try {
    const fields = error as { name?: unknown; message?: unknown; stack?: unknown };
    return { errorName: crashName(fields.name), errorAt: crashSite(fields, origin) };
  } catch {
    // A getter that throws, a revoked proxy: nothing to read.
    return { errorName: "unnamed", errorAt: "none" };
  }
}
