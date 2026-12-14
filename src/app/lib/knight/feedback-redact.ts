// Redaction for Knight feedback snapshots: before a rated chat is kept for review, anything in it
// that would let a reviewer open someone's private content, or that names another player, is
// replaced with a marker. Link formats: /s/<code> view and copy links and /join#<code> invites
// (src/app/lib/sharing/server/link-routes.ts, link-code.ts), #p= plan payloads (legacy plan
// share links) and bare link codes in tool arguments and results. Plan members' and link owners'
// display names come from the raid_plan and links tools' results (src/app/lib/mcp/account-tools.ts).

export const SHARE_LINK_MARKER = "[share_link]";
export const INVITE_MARKER = "[invite]";
export const PLAN_PAYLOAD_MARKER = "[plan_payload]";
export const MEMBER_MARKER = "[member]";
export const OWNER_MARKER = "[owner]";

/** A link code: a version character and 20 base64url characters (link-code.ts). */
const CODE_BODY = "[1-9A-Za-z][A-Za-z0-9_-]{20}";
const BARE_CODE = new RegExp(`^${CODE_BODY}$`);
/** /s/<code> (any code-like token, so a mistyped or truncated code goes too). */
const SHARE_PATH = /\/s\/[A-Za-z0-9_-]{4,}/g;
/** /join#<code>, and the older /join?code=<code> form. */
const INVITE_HASH = /\/join#[A-Za-z0-9_-]{4,}/g;
const INVITE_QUERY = /(\/join\?(?:[^#\s"'<>]*&)?code=)[A-Za-z0-9_-]+/g;
/** A plan carried in a link's fragment: everything up to whitespace, a quote or a closing bracket. */
const PLAN_PAYLOAD = /#p=[^\s"'<>)\]]+/g;
/**
 * A link code on its own in free text. English words this long are rare, but to avoid them a
 * token only counts when it mixes upper and lower case with a digit, "-" or "_", as random codes
 * almost always do.
 */
const LOOSE_CODE = new RegExp(`(?<![A-Za-z0-9_-])${CODE_BODY}(?![A-Za-z0-9_-])`, "g");

const CODE_KEYS = /^(?:code|link|links|url|href|share|shareCode|shareLink|shareUrl|linkCode|target)$/i;
const INVITE_KEYS = /^(?:invite|inviteCode|inviteLink|inviteUrl|joinLink|joinUrl)$/i;
const MEMBER_NAME_KEYS = ["name", "displayName"] as const;
const OWNER_KEYS = /^(?:owner|ownerName|ownerDisplayName)$/;
/** The snapshot's own ids (messages, cards, tool calls): kept as they are. */
const ID_KEYS = new Set(["id", "messageId", "ratedMessageId", "actionId", "tool_call_id"]);
/** Tool arguments naming another member (raid_plan manage: set_role, remove_member, transfer). */
const MEMBER_ARG_KEYS = /^(?:member|memberName)$/;

function looksRandom(token: string) {
  return /[A-Z]/.test(token) && /[a-z]/.test(token) && /[0-9_-]/.test(token);
}

/** Free text with every share link, invite, plan payload and stray link code replaced. */
export function redactText(text: string): string {
  if (!text) return text;
  return text
    .replace(PLAN_PAYLOAD, `#p=${PLAN_PAYLOAD_MARKER}`)
    .replace(INVITE_HASH, `/join#${INVITE_MARKER}`)
    .replace(INVITE_QUERY, (_match, prefix: string) => `${prefix}${INVITE_MARKER}`)
    .replace(SHARE_PATH, `/s/${SHARE_LINK_MARKER}`)
    .replace(LOOSE_CODE, (token) => (looksRandom(token) ? SHARE_LINK_MARKER : token));
}

function redactString(value: string, key: string | undefined): string {
  if (key && BARE_CODE.test(value.trim())) {
    if (INVITE_KEYS.test(key)) return INVITE_MARKER;
    if (CODE_KEYS.test(key)) return SHARE_LINK_MARKER;
  }
  if (key && INVITE_KEYS.test(key) && /^[A-Za-z0-9_-]{8,}$/.test(value.trim())) return INVITE_MARKER;
  // A string that is itself JSON (a tool's result, a model's tool arguments) is redacted field by field.
  const trimmed = value.trimStart();
  if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && value.length <= 512 * 1024) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") return JSON.stringify(redactValue(parsed));
    } catch {
      // Not JSON: redacted as text.
    }
  }
  return redactText(value);
}

/**
 * A copy of any JSON value with links, invites, plan payloads and link codes redacted in every
 * string, other members' names replaced in member lists (keeping "you"), and link owners' names
 * replaced. Never changes the input.
 */
export function redactValue<T>(value: T, key?: string): T {
  if (typeof value === "string") {
    if (key && ID_KEYS.has(key)) return value;
    if (key && (MEMBER_ARG_KEYS.test(key) || OWNER_KEYS.test(key)) && value.trim()) return (MEMBER_ARG_KEYS.test(key) ? MEMBER_MARKER : OWNER_MARKER) as T;
    return redactString(value, key) as T;
  }
  if (Array.isArray(value)) {
    const isMembers = key === "members";
    return value.map((entry) => {
      const redacted = redactValue(entry);
      if (isMembers && redacted && typeof redacted === "object" && !Array.isArray(redacted)) {
        const member = redacted as Record<string, unknown>;
        if (member.you !== true) for (const field of MEMBER_NAME_KEYS) if (typeof member[field] === "string") member[field] = MEMBER_MARKER;
      }
      return redacted;
    }) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [field, entry] of Object.entries(value as Record<string, unknown>)) out[field] = redactValue(entry, field);
    return out as T;
  }
  return value;
}
