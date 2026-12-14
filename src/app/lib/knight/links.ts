// Links in tool results and replies: the model never copies a long share link (it gets a
// {{build_link_N}} / {{plan_link_N}} placeholder instead), and a reply may only carry URLs a tool
// actually returned. Plain code, no imports: runs in the Worker and in Node.

export const SITE = "https://www.eft-toolset.com";

/** A local dev server's origin, which development results link to. */
const DEV_ORIGIN = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?=[/?#"'\s)\]]|$)/g;
export const URL_PATTERN = /https?:\/\/[^\s)\]<>"'`]+/g;
const PLACEHOLDER_KEY = /^\{\{(build|plan|import)_link_(\d+)\}\}$/;
const PLACEHOLDER = /\{\{(build|plan|import)_link_(\d+)\}\}/g;
/**
 * Any {{<kind>_link_N}}, including kinds no tool hands out: the model sometimes invents one by
 * analogy ({{group_link_1}} after saving an item group). Those are never filled, only removed.
 */
export const ANY_PLACEHOLDER = /\{\{\s*[a-z]+(?:_[a-z]+)*_link_\d+\s*\}\}/gi;

/** Hosts whose links may reach the player: the site itself and the sources it credits. */
const TRUSTED_HOSTS = [/^(?:.+\.)?eft-toolset\.com$/, /^escapefromtarkov\.fandom\.com$/, /^(?:.+\.)?tarkov\.dev$/];

export function rewriteDevOrigins(text: string, site = SITE): string {
  return text.replace(DEV_ORIGIN, site);
}

export function trustedHost(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && TRUSTED_HOSTS.some((host) => host.test(hostname));
  } catch {
    return false;
  }
}

/** Trailing punctuation a URL picks up at the end of a sentence. */
export const trimUrl = (url: string) => url.replace(/[.,;:!?]+$/, "");

export type LinkKind = "build" | "plan" | "import";

/** A link too long (or too fragile) for the model to copy: build, plan or import payload links. */
export function longLinkKind(url: string): LinkKind | null {
  if (/\/gun-builder\/share\/|#b=/.test(url)) return "build";
  if (/\/(?:maps|raid-planner)\/share\/|#p=/.test(url)) return "plan";
  if (/\/data#/.test(url)) return "import";
  return null;
}

/** Per-chat link state: placeholders handed to the model and URLs tools returned. */
export class LinkBook {
  readonly links = new Map<string, string>();
  readonly trusted = new Set<string>();
  private readonly counts: Record<LinkKind, number> = { build: 0, plan: 0, import: 0 };
  readonly site: string;

  constructor(site = SITE) {
    this.site = site;
  }

  /** The placeholder for a URL, reusing one already handed out for the same URL. */
  placeholder(kind: LinkKind, url: string): string {
    for (const [key, value] of this.links) if (value === url && key.startsWith(`{{${kind}_`)) return key;
    const key = `{{${kind}_link_${++this.counts[kind]}}}`;
    this.links.set(key, url);
    return key;
  }

  trust(url: string) {
    const clean = trimUrl(url);
    if (trustedHost(clean) || clean === this.site || clean.startsWith(`${this.site}/`)) this.trusted.add(clean);
  }

  /** Placeholders the model sent back in tool arguments, turned back into the real links. */
  resolveArgs<T>(value: T): T {
    if (typeof value === "string") return value.replace(PLACEHOLDER, (match) => this.links.get(match) ?? match) as T;
    if (Array.isArray(value)) return value.map((entry) => this.resolveArgs(entry)) as T;
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, this.resolveArgs(entry)])) as T;
    }
    return value;
  }

  /** Restore exact keys in one pass. Older threads infer the last build from the largest suffix. */
  restore(placeholders: unknown, trusted: unknown): string | undefined {
    let latest: { index: number; url: string } | undefined;
    for (const entry of Array.isArray(placeholders) ? placeholders : []) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "string") continue;
      const [key, url] = entry;
      const match = PLACEHOLDER_KEY.exec(key);
      if (!match) continue;
      const kind = match[1] as LinkKind;
      const index = Number(match[2]);
      if (!Number.isSafeInteger(index)) continue;
      this.links.set(key, url);
      this.counts[kind] = Math.max(this.counts[kind], index);
      if (kind === "build" && url.includes("/gun-builder/") && (!latest || index > latest.index)) latest = { index, url };
    }
    if (Array.isArray(trusted)) for (const url of trusted) if (typeof url === "string") this.trust(url);
    return latest?.url;
  }
}

/**
 * The model's text as the player sees it: URLs no tool returned are removed (a markdown link keeps
 * its label), then placeholders become the real links. Unknown placeholders drop with their link.
 */
export function renderLinks(text: string, book: LinkBook): { text: string; swapped: number; stripped: string[] } {
  const stripped: string[] = [];
  const allowed = (url: string) => {
    const clean = trimUrl(rewriteDevOrigins(url, book.site));
    return book.trusted.has(clean) || clean === book.site || clean === `${book.site}/`;
  };
  let out = rewriteDevOrigins(text, book.site);
  // Markdown links first, so their label survives.
  out = out.replace(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (match, label: string, url: string) => {
    if (allowed(url)) return match;
    stripped.push(url);
    return label;
  });
  out = out.replace(URL_PATTERN, (url) => {
    if (allowed(url)) return url;
    stripped.push(url);
    return "";
  });
  let swapped = 0;
  out = out.replace(PLACEHOLDER, (match) => {
    const url = book.links.get(match);
    if (!url) return match;
    swapped++;
    return url;
  });
  // Placeholders nothing filled (or of a kind no tool makes): drop the whole markdown link, then any bare one.
  out = out.replace(/\[[^\]]*\]\(\s*\{\{\s*[a-z]+(?:_[a-z]+)*_link_\d+\s*\}\}\s*\)/gi, "").replace(ANY_PLACEHOLDER, "");
  out = out
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: out, swapped, stripped };
}
