import { userObject, type DurableBindings } from "@/app/lib/durable/access";
import { DomainError } from "@/app/lib/durable/sql";
import { platform } from "@/app/lib/server/platform";
import { newOperationId } from "@/app/lib/sharing/ids";
import type { LibraryRecord, Mutation, MutationResult } from "@/app/lib/sharing/types";
import { InputError, type ToolContext } from "./context";
import { accountPlanPath } from "@/app/lib/maps/plan-kind";

/** Shared by the account tools and the tools that read account plans and saved builds. */

export function env(): DurableBindings {
  const durable = platform().durable;
  if (!durable) throw new InputError("Accounts aren't available on this server.");
  return durable;
}

export function userOf(context: ToolContext) {
  if (!context.userId) throw new DomainError("forbidden", "Sign in to use your library and shared plans.");
  return context.userId;
}

/** Applies one mutation; conflicts come back as a structured error with both versions (§13). */
export async function mutate(userId: string, mutation: Mutation): Promise<Extract<MutationResult, { status: "applied" }>> {
  const outcome = await userObject(env(), userId).applyMutations([mutation], "mcp");
  if (!outcome.ok) throw new DomainError(outcome.error.code, outcome.error.message, outcome.error.details);
  const [result] = outcome.value;
  if (result.status === "applied") return result;
  if (result.status === "conflict") {
    throw new DomainError("conflict", "It changed since that version: the same fields were edited elsewhere. Show both to the person, or re-apply your change to theirs and retry with its version.", {
      fields: result.fields,
      yours: result.mine,
      theirs: result.theirs,
    });
  }
  throw new DomainError(result.code === "gone" ? "not_found" : result.code, result.message, result.details);
}

export function requestRef(requestId: string | undefined) {
  return requestId ? `mcp-${requestId}` : newOperationId();
}

export function recordUrl(origin: string, record: LibraryRecord) {
  if (record.kind === "build") return `${origin}/gun-builder/${record.id}`;
  if (record.kind === "item_group") return `${origin}/item-groups/${encodeURIComponent(record.name)}`;
  return `${origin}${accountPlanPath(record.id, null)}`;
}

/** A link as callers give it: /s/<code>, /join#<code>, a plan URL, a legacy share link, or a bare code. */
export type ParsedLink =
  | { kind: "share"; code: string }
  | { kind: "invite"; code: string }
  | { kind: "plan"; planId: string }
  | { kind: "legacy-build"; link: string }
  | { kind: "legacy-plan"; link: string }
  | { kind: "code"; code: string };

export function parseLink(input: string): ParsedLink {
  const text = input.trim();
  const code = "([1-9A-Za-z][A-Za-z0-9_-]{20})";
  let match = new RegExp(`/s/${code}(?:[/?#]|$)`).exec(text);
  if (match) return { kind: "share", code: match[1] };
  match = new RegExp(`/join#${code}$`).exec(text);
  if (match) return { kind: "invite" as const, code: match[1] };
  match = /\/(?:raid-planner|maps|briefing)\/p\/([A-Za-z0-9_-]{22})(?:[/?#]|$)/.exec(text);
  if (match) return { kind: "plan", planId: match[1] };
  if (/#b=|\/gun-builder\/share\//.test(text)) return { kind: "legacy-build", link: text };
  if (/#p=|\/(?:raid-planner|maps)\/share\//.test(text)) return { kind: "legacy-plan", link: text };
  if (new RegExp(`^${code}$`).test(text)) return { kind: "code", code: text };
  if (/^[A-Za-z0-9_-]{22}$/.test(text)) return { kind: "plan", planId: text };
  throw new InputError("That isn't a link this site makes: use an /s/ link, an invite (/join#…), a plan URL, or a share link.");
}

const ACCOUNT_PLAN_HELP =
  "Give an account plan's id or its page URL (/maps/p/ or /briefing/p/): list_library lists the user's plans, and create_raid_plan with save: true returns a new one's planId.";

/** What to do instead, for each kind of link that isn't an account plan. */
const NOT_A_PLAN: Record<Exclude<ParsedLink["kind"], "plan">, string> = {
  // create_raid_plan returns one of these unless save is true, so it is the link most often passed here.
  "legacy-plan": "That is a share link: the plan is stored inside the link, not in an account, so it can't be changed live. To edit it, save it to the account with copy_from_link and use the id that returns, or call create_raid_plan again with the changes (save: true also makes it a live plan).",
  share: `That is an /s/ link, which opens a view or copy of a plan, not the plan itself. ${ACCOUNT_PLAN_HELP} To edit someone else's plan, join it with their invite link (join_raid_plan).`,
  code: `That is a link code, not a plan id. ${ACCOUNT_PLAN_HELP}`,
  invite: "That is an invite link: accept it with join_raid_plan, then use the plan id it returns.",
  "legacy-build": "That is a build link, not a raid plan.",
};

export function planIdOf(input: string) {
  let parsed: ParsedLink;
  try {
    parsed = parseLink(input);
  } catch (error) {
    // A plan name or other text: say what an account plan reference looks like, not every link this site makes.
    if (error instanceof InputError) throw new InputError(ACCOUNT_PLAN_HELP);
    throw error;
  }
  if (parsed.kind !== "plan") throw new InputError(NOT_A_PLAN[parsed.kind]);
  return parsed.planId;
}

