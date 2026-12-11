import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Knight's replies as React elements: a small Markdown subset (paragraphs, headings, bold, italic,
 * inline code, fenced code, lists, simple tables, quotes and links), built without any HTML string,
 * so nothing in a reply can inject markup. Links only ever point at https: (or a local dev server
 * while developing, or a path on this site); anything else (javascript:, data:, …) stays plain text.
 * Long share links (a build, a briefing, an import) show a short label so their payload never
 * stretches the chat. Pure functions: safe to call in render.
 */

export interface KnightMarkdownOptions {
  /** Let http://localhost links through (a local dev server). Defaults to the dev build. */
  allowLocalhost?: boolean;
}

const DEV = typeof import.meta !== "undefined" && Boolean(import.meta.env?.DEV);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SITE_HOST = /(?:^|\.)eft-toolset\.com$/;

/** The href a link may use, or null when it must stay plain text. */
export function safeHref(raw: string, options: KnightMarkdownOptions = {}): string | null {
  const href = raw.trim();
  if (!href) return null;
  // A path on this site (never protocol-relative "//host" or "/\host").
  if (href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/\\")) return href;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol === "https:") return url.href;
  const allowLocalhost = options.allowLocalhost ?? DEV;
  const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
  if (url.protocol === "http:" && allowLocalhost && (LOCAL_HOSTS.has(url.hostname) || (currentOrigin && url.origin === currentOrigin))) {
    return url.href;
  }
  return null;
}

/** Whether a link points at EFT Toolset itself (or this dev server / a path here). */
function isSiteLink(href: string): boolean {
  if (href.startsWith("/")) return true;
  try {
    const url = new URL(href);
    const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
    return SITE_HOST.test(url.hostname) || LOCAL_HOSTS.has(url.hostname) || (DEV && Boolean(currentOrigin) && url.origin === currentOrigin);
  } catch {
    return false;
  }
}

/**
 * A short label for a site link whose URL would make a poor label: share links carry their whole
 * payload in the URL, which can run to thousands of characters. Null for links that read fine.
 */
export function compactLinkLabel(href: string): string | null {
  if (!isSiteLink(href)) return null;
  const { pathname, hash } = new URL(href, "https://www.eft-toolset.com");
  if (/^#b=/.test(hash) || pathname.startsWith("/gun-builder/share/")) return "Open build in Gun Builder";
  if (pathname.startsWith("/briefing/p/") || (pathname.startsWith("/briefing") && /^#p=/.test(hash))) return "Open Raid Briefing";
  if (pathname.startsWith("/maps/p/") || pathname.startsWith("/maps/share/") || pathname.startsWith("/raid-planner/share/") || /^#p=/.test(hash)) {
    return "Open map plan";
  }
  if (pathname === "/data" && hash.length > 1) return "Open Backup & Import";
  if (pathname.startsWith("/item-groups/") && hash.length > 1) return "Open item group";
  if (pathname.startsWith("/s/")) return "Open shared link";
  return null;
}

const MAX_URL_LABEL = 56;

/** How a URL reads as its own label: host and path, shortened if long. */
export function urlLabel(href: string): string {
  const compact = compactLinkLabel(href);
  if (compact) return compact;
  let text = href;
  try {
    const url = new URL(href, "https://www.eft-toolset.com");
    const host = href.startsWith("/") ? "" : url.host.replace(/^www\./, "");
    text = `${host}${url.pathname === "/" ? "" : url.pathname}${url.search}${url.hash}`;
    try {
      text = decodeURI(text);
    } catch {
      // Keep the encoded form.
    }
  } catch {
    // Not a URL; show it as given.
  }
  return text.length > MAX_URL_LABEL ? `${text.slice(0, MAX_URL_LABEL - 1)}…` : text;
}

const looksLikeUrl = (text: string) => /^(?:https?:\/\/|www\.)\S+$/i.test(text.trim());

// ---------------------------------------------------------------------------------------------
// Inline

const linkClass =
  "text-accent-hi underline decoration-accent-dim underline-offset-2 [overflow-wrap:anywhere] hover:text-ink-title hover:decoration-accent focus-visible:outline-2 focus-visible:outline-accent";
const chipClass =
  "inline-flex max-w-full items-center gap-1 border border-accent-line bg-accent-wash px-1.5 py-px align-baseline text-xs font-bold uppercase tracking-widest text-accent-hi no-underline transition-colors hover:border-accent hover:text-ink-title focus-visible:outline-2 focus-visible:outline-accent";

/** Trailing characters a bare URL picks up from the sentence around it. */
function splitBareUrl(match: string): [url: string, rest: string] {
  let url = match;
  let rest = "";
  for (;;) {
    const last = url.at(-1);
    if (!last) break;
    if (/[.,;:!?'"*_]/.test(last)) {
      rest = last + rest;
      url = url.slice(0, -1);
      continue;
    }
    // A closing bracket the URL didn't open belongs to the sentence: "(see https://…)".
    if (last === ")" && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
      rest = last + rest;
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return [url, rest];
}

function renderLink(label: ReactNode | null, rawHref: string, key: string, options: KnightMarkdownOptions, fallback: ReactNode): ReactNode {
  const href = safeHref(rawHref, options);
  if (!href) return <span key={key}>{fallback}</span>;
  const compact = compactLinkLabel(href);
  // The model's own label, unless it is the URL again (or there is none).
  const useOwnLabel = label !== null;
  if (!useOwnLabel && compact) {
    return (
      <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={chipClass} title={compact}>
        {compact}
        <span aria-hidden>↗</span>
      </a>
    );
  }
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {useOwnLabel ? label : urlLabel(href)}
    </a>
  );
}

// Inline code, markdown links, bare URLs, bold, italic. One pass, left to right; bold and link
// labels are parsed again for what they contain.
const INLINE =
  /(`+)([^`\n]+?)\1|\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)|(https?:\/\/[^\s<>"'`\]]+)|\*\*(?=\S)([^\n]+?)(?<=\S)\*\*|__(?=\S)([^\n]+?)(?<=\S)__|(?<![*\w])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![*\w])|(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![\w_])|~~(?=\S)([^\n]+?)(?<=\S)~~/g;

export function renderInline(text: string, options: KnightMarkdownOptions = {}, keyPrefix = "i", inLink = false): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  const pushText = (value: string) => {
    if (value) out.push(value);
  };
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    pushText(text.slice(last, start));
    last = start + match[0].length;
    const key = `${keyPrefix}-${index++}`;
    const [whole, , code, linkLabel, linkHref, bareUrl, bold, boldAlt, italic, italicAlt, strike] = match;
    if (code !== undefined) {
      out.push(
        <code key={key} className="border border-line-2 bg-well px-1 py-px font-mono text-[0.9em] text-accent-hi [overflow-wrap:anywhere]">
          {code}
        </code>
      );
    } else if (inLink && (linkLabel !== undefined || bareUrl !== undefined)) {
      // No link inside a link's label.
      pushText(whole);
    } else if (linkLabel !== undefined && linkHref !== undefined) {
      const label = looksLikeUrl(linkLabel) ? null : renderInline(linkLabel, options, `${key}l`, true);
      out.push(renderLink(label, linkHref, key, options, label ?? linkLabel));
    } else if (bareUrl !== undefined) {
      const [url, rest] = splitBareUrl(bareUrl);
      out.push(renderLink(null, url, key, options, url));
      pushText(rest);
    } else if (bold !== undefined || boldAlt !== undefined) {
      out.push(
        <strong key={key} className="font-bold text-ink-strong">
          {renderInline(bold ?? boldAlt ?? "", options, key, inLink)}
        </strong>
      );
    } else if (italic !== undefined || italicAlt !== undefined) {
      out.push(
        <em key={key} className="italic">
          {renderInline(italic ?? italicAlt ?? "", options, key, inLink)}
        </em>
      );
    } else if (strike !== undefined) {
      out.push(
        <s key={key} className="text-ink-muted">
          {renderInline(strike, options, key, inLink)}
        </s>
      );
    } else {
      pushText(whole);
    }
  }
  pushText(text.slice(last));
  return out;
}

/** Lines of a paragraph, with their line breaks kept. */
function renderLines(lines: string[], options: KnightMarkdownOptions, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) out.push(<br key={`${key}-br${index}`} />);
    out.push(...renderInline(line, options, `${key}-${index}`));
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Blocks

type ListItem = { lines: string[] };

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "table"; header: string[]; align: ("left" | "right" | "center" | null)[]; rows: string[][] }
  | { kind: "hr" };

const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w+-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const indentOf = (line: string) => (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ").length;
const isBlank = (line: string) => line.trim() === "";

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    LIST_ITEM.test(line) ||
    HR.test(line) ||
    QUOTE.test(line) ||
    (line.includes("|") && next !== undefined && TABLE_SEPARATOR.test(next) && next.includes("-"))
  );
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1];
      const closes = (row: string) => {
        const trimmed = row.trim();
        return trimmed.length >= marker.length && [...trimmed].every((char) => char === marker[0]);
      };
      const body: string[] = [];
      i++;
      // An unclosed fence (a reply still streaming) runs to the end.
      while (i < lines.length && !closes(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ kind: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map((cell) => {
        const left = cell.startsWith(":");
        const right = cell.endsWith(":");
        return left && right ? "center" : right ? "right" : left ? "left" : null;
      });
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes("|")) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ kind: "table", header, align, rows });
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        body.push(lines[i].match(QUOTE)?.[1] ?? "");
        i++;
      }
      blocks.push({ kind: "quote", lines: body });
      continue;
    }

    const item = line.match(LIST_ITEM);
    if (item) {
      const baseIndent = indentOf(line);
      const ordered = /\d/.test(item[2]);
      const list: Block & { kind: "list" } = { kind: "list", ordered, start: ordered ? Number.parseInt(item[2], 10) : 1, items: [] };
      let current: ListItem | null = null;
      while (i < lines.length) {
        const row = lines[i];
        if (isBlank(row)) {
          // A blank line inside a list continues it only if more of the list follows.
          const next = lines.slice(i + 1).find((candidate) => !isBlank(candidate));
          if (next === undefined) break;
          const nextItem = next.match(LIST_ITEM);
          if ((nextItem && indentOf(next) === baseIndent && /\d/.test(nextItem[2]) === ordered) || (indentOf(next) > baseIndent && current)) {
            if (current && indentOf(next) > baseIndent) current.lines.push("");
            i++;
            continue;
          }
          break;
        }
        const rowItem = row.match(LIST_ITEM);
        const indent = indentOf(row);
        if (rowItem && indent <= baseIndent + 1 && indent >= baseIndent) {
          if (/\d/.test(rowItem[2]) !== ordered) break;
          current = { lines: [rowItem[3]] };
          list.items.push(current);
          i++;
          continue;
        }
        if (rowItem && indent < baseIndent) break;
        if (current && (indent > baseIndent || !startsBlock(row, lines[i + 1]))) {
          // A nested list or continuation: keep it relative to the item, parsed again below.
          current.lines.push(indent > baseIndent ? row.slice(Math.min(indent, baseIndent + 2)) : row.trim());
          i++;
          continue;
        }
        break;
      }
      blocks.push(list);
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && !isBlank(lines[i]) && (paragraph.length === 0 || !startsBlock(lines[i], lines[i + 1]))) {
      paragraph.push(lines[i].trim());
      i++;
    }
    blocks.push({ kind: "p", lines: paragraph });
  }
  return blocks;
}

const alignClass = { left: "text-left", right: "text-right", center: "text-center" } as const;

function renderBlocks(blocks: Block[], options: KnightMarkdownOptions, keyPrefix: string, tight = false): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}${index}`;
    switch (block.kind) {
      case "p":
        return tight ? (
          <span key={key} className="block">
            {renderLines(block.lines, options, key)}
          </span>
        ) : (
          <p key={key}>{renderLines(block.lines, options, key)}</p>
        );
      case "heading":
        return (
          <p
            key={key}
            role="heading"
            aria-level={Math.min(6, block.level + 2)}
            className={cn(
              "font-bold uppercase tracking-widest",
              block.level <= 2 ? "text-xs text-accent-hi" : "text-2xs text-accent"
            )}
          >
            {renderInline(block.text, options, key)}
          </p>
        );
      case "hr":
        return <hr key={key} className="border-line-2" />;
      case "code":
        return (
          <pre key={key} className="max-w-full overflow-x-auto border border-line-2 bg-well px-3 py-2 font-mono text-xs leading-relaxed text-ink-strong">
            <code data-lang={block.lang || undefined}>{block.text}</code>
          </pre>
        );
      case "quote":
        return (
          <blockquote key={key} className="flex flex-col gap-2 border-l-2 border-accent-line-2 pl-3 text-ink-mid">
            {renderBlocks(parseBlocks(block.lines.join("\n")), options, `${key}q`)}
          </blockquote>
        );
      case "table":
        return (
          <div key={key} className="max-w-full overflow-x-auto border border-line-2">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-raised">
                <tr>
                  {block.header.map((cell, column) => (
                    <th
                      key={column}
                      scope="col"
                      className={cn(
                        "border-b border-line-2 px-2.5 py-1.5 text-3xs font-bold uppercase tracking-widest whitespace-nowrap text-ink-muted",
                        alignClass[block.align[column] ?? "left"]
                      )}
                    >
                      {renderInline(cell, options, `${key}h${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-b border-line last:border-b-0 even:bg-raised/40">
                    {block.header.map((_, column) => (
                      <td
                        key={column}
                        className={cn("px-2.5 py-1.5 align-top tabular-nums text-ink-body", alignClass[block.align[column] ?? "left"])}
                      >
                        {renderInline(row[column] ?? "", options, `${key}r${rowIndex}c${column}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "list": {
        const items = block.items.map((item, itemIndex) => {
          const children = parseBlocks(item.lines.join("\n"));
          const itemKey = `${key}-${itemIndex}`;
          return (
            <li key={itemKey} className="pl-1 marker:text-accent-dim">
              <div className="flex flex-col gap-1.5">{renderBlocks(children, options, `${itemKey}-`, true)}</div>
            </li>
          );
        });
        return block.ordered ? (
          <ol key={key} start={block.start === 1 ? undefined : block.start} className="flex list-decimal flex-col gap-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={key} className="flex list-[square] flex-col gap-1 pl-5">
            {items}
          </ul>
        );
      }
    }
  });
}

export function renderKnightMarkdown(source: string, options: KnightMarkdownOptions = {}): ReactNode[] {
  return renderBlocks(parseBlocks(source), options, "b");
}

/** A reply rendered as Markdown. */
export function KnightMarkdown({ text, className, allowLocalhost }: { text: string; className?: string; allowLocalhost?: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2.5 [overflow-wrap:anywhere]", className)}>
      {renderKnightMarkdown(text, allowLocalhost === undefined ? {} : { allowLocalhost })}
    </div>
  );
}
