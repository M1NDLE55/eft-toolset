/** Max prompt length carried in a `/knight?q=...` handoff URL (fits well inside `safeReturnPath`'s 512-byte cap). */
export const KNIGHT_ASK_MAX_CHARS = 240;

function cleanPrompt(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, KNIGHT_ASK_MAX_CHARS);
}

/**
 * Builds an internal `/knight` link that either opens Knight, prefills the composer (`q`),
 * or sends the question immediately once the chat is ready (`q` + `send=1`).
 */
export function askKnightHref(prompt?: string, options?: { send?: boolean }): string {
  const cleaned = cleanPrompt(prompt);
  if (!cleaned) return "/knight";
  const params = new URLSearchParams({ q: cleaned });
  if (options?.send) params.set("send", "1");
  return `/knight?${params.toString()}`;
}

/** Parses `?q=...&send=1` from `window.location.search`. Returns null when no prompt is present. */
export function parseKnightAskParams(search: string): { prompt: string; autoSend: boolean } | null {
  const params = new URLSearchParams(search);
  const prompt = cleanPrompt(params.get("q"));
  if (!prompt) return null;
  return { prompt, autoSend: params.get("send") === "1" };
}
