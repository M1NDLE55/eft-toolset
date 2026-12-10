// Which MCP tool calls Knight may run on its own and which need the user's Accept/Deny first.
// Pure, with no imports, so the agent harness and the chat UI share one policy.
//
//   read      runs without asking: it changes nothing.
//   additive  runs when the user asked for it: it only adds to what they have.
//   confirm   shows a confirmation card: it deletes, overwrites, moves, hides, reshares or
//             lowers something. Unknown tools and argument shapes land here too.

export type ActionClass = "read" | "additive" | "confirm";

export interface ConfirmationCard {
  actionId: string;
  toolName: string;
  args: Record<string, unknown>;
  title: string;
  summary: string;
  impact: string;
  severity: "warning" | "danger";
  targetLabel?: string;
}

export interface PolicyOptions {
  /** Extra bot-layer names, mapped to the MCP tool they call (after normalising, see canonicalToolName). */
  aliases?: Readonly<Record<string, string>>;
}

type Args = Record<string, unknown>;

/** Tools that only read, whatever their arguments (apart from saveTo, see BUILD_TOOLS). */
export const READ_TOOLS = [
  "search_items",
  "get_item",
  "get_item_prices",
  "list_weapons",
  "get_weapon",
  "get_slot_options",
  "get_ammo_options",
  "compare_builds",
  "list_maps",
  "get_map_details",
  "read_raid_plan",
  "lookup_term",
  "get_wiki_page",
  "list_library",
  "list_links",
  "open_link",
  "list_raid_plan_members",
  "create_import_link",
  "get_data_status",
  "list_quests",
  "get_quest",
  "get_quest_progress",
] as const;

/** Build tools that read, unless given saveTo, which overwrites a saved build. */
export const BUILD_TOOLS = ["evaluate_build", "modify_build", "optimize_build"] as const;

/** Tools that only ever add: a new record, a copy, or joining a plan. */
export const ADDITIVE_TOOLS = ["copy_from_link", "join_raid_plan", "duplicate_raid_plan"] as const;

/** Tools that always need confirming. */
export const CONFIRM_TOOLS = ["delete_from_library", "revoke_link", "manage_raid_plan", "report_content", "reset_quest_progress", "set_allow_copy"] as const;

/** Tools whose class depends on their arguments. */
export const CONDITIONAL_TOOLS = ["create_raid_plan", "save_to_library", "share_link", "edit_raid_plan", "update_quest_progress"] as const;

/** Every tool the policy knows by name. */
export const POLICY_TOOL_NAMES: readonly string[] = [
  ...new Set<string>([...READ_TOOLS, ...BUILD_TOOLS, ...ADDITIVE_TOOLS, ...CONFIRM_TOOLS, ...CONDITIONAL_TOOLS]),
];
const KNOWN = new Set(POLICY_TOOL_NAMES);

/** Bot-layer names that differ from the MCP names by more than case or a prefix. */
export const DEFAULT_TOOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  search_item: "search_items",
  item_prices: "get_item_prices",
  wiki: "get_wiki_page",
  glossary: "lookup_term",
  quest_progress: "get_quest_progress",
  data_status: "get_data_status",
});

/**
 * The MCP tool a bot-layer name refers to. Drops a namespace ("mcp__eft__get_item",
 * "functions.get_item", "eft/get_item"), turns camelCase and kebab-case into snake_case, drops an
 * "eft_" prefix when the rest is a known tool, then applies the aliases. Unknown names come back
 * normalised but otherwise unchanged, and classify as confirm.
 */
export function canonicalToolName(name: string, aliases: Readonly<Record<string, string>> = {}): string {
  const last = name.trim().split(/__|[./:]/).filter(Boolean).pop() ?? "";
  let snake = last
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();
  const alias = (value: string) => aliases[value] ?? DEFAULT_TOOL_ALIASES[value];
  if (!KNOWN.has(snake) && !alias(snake) && snake.startsWith("eft_")) snake = snake.slice(4);
  return alias(snake) ?? snake;
}

// Argument helpers

const isArgs = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const nonEmpty = (value: unknown) => (Array.isArray(value) ? value.length > 0 : typeof value === "string" ? value.trim() !== "" : value !== undefined && value !== null);
const has = (args: Args, key: string) => Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined;

// The ops edit_raid_plan and update_quest_progress take, by class: exactly their schemas' op enums
// (account-tools.ts AGENT_OPS, quest-schemas.ts QUEST_OPS; tests/action-policy.test.ts checks).
// An op a tool doesn't take would fail validation, so it confirms like any unknown shape.

/** edit_raid_plan ops: adding confirms nothing; moving, deleting, rewriting, hiding or renaming does. */
export const RAID_PLAN_OPS = {
  additive: ["add_waypoint", "add_drawing", "add_note", "show_layer", "add_quest"],
  confirm: ["move_waypoint", "delete_waypoint", "delete_drawing", "move_note", "set_note_color", "set_note_text", "delete_note", "hide_layer", "rename", "remove_quest"],
} as const;

/** update_quest_progress ops; set_level and set_faction depend on their values (see opClass). */
export const QUEST_PROGRESS_OPS = {
  additive: ["complete", "tick_objective"],
  confirm: ["uncomplete", "untick_objective"],
  conditional: ["set_level", "set_faction"],
} as const;

const ADDITIVE_PLAN_OPS = new Set<string>(RAID_PLAN_OPS.additive);
const ADDITIVE_QUEST_OPS = new Set<string>(QUEST_PROGRESS_OPS.additive);

interface Op {
  op: string;
  fields: Args;
}

/** A call's ops array, each op's name normalised ("tickObjective" is tick_objective). */
function opsFrom(list: unknown): Op[] {
  if (!Array.isArray(list)) return [];
  return list.map((entry) => {
    const fields = isArgs(entry) ? entry : {};
    const name = str(fields.op)
      ?.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/[-\s]+/g, "_")
      .toLowerCase();
    return { op: name ?? "", fields };
  });
}

/**
 * A field from the op, else from the call. The server takes level and faction only on the op;
 * previousLevel and previousFaction (or currentLevel, currentFaction) are hints a caller that
 * knows the user's progress may add (the server ignores them).
 */
function field(op: Op, args: Args, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(op.fields, key) ? op.fields[key] : args[key];
}

/** Clearing the level (null), or lowering it from a known level, confirms; setting or raising it doesn't. */
function levelLowers(op: Op, args: Args) {
  const level = op.fields.level;
  if (typeof level !== "number" || !Number.isFinite(level)) return true; // cleared or unreadable
  const previous = field(op, args, "previousLevel") ?? field(op, args, "currentLevel");
  return typeof previous === "number" && previous > level;
}

/** Clearing the faction (null), or changing it from a known faction, confirms; setting it first doesn't. */
function factionChanges(op: Op, args: Args) {
  const faction = str(op.fields.faction);
  if (!faction) return true; // cleared or unreadable
  const previous = str(field(op, args, "previousFaction") ?? field(op, args, "currentFaction"));
  return previous !== undefined && previous.toLowerCase() !== faction.toLowerCase();
}

type OpTool = "edit_raid_plan" | "update_quest_progress";

function opClass(tool: OpTool, op: Op, args: Args): Exclude<ActionClass, "read"> {
  if (tool === "edit_raid_plan") return ADDITIVE_PLAN_OPS.has(op.op) ? "additive" : "confirm";
  if (op.op === "set_level") return levelLowers(op, args) ? "confirm" : "additive";
  if (op.op === "set_faction") return factionChanges(op, args) ? "confirm" : "additive";
  return ADDITIVE_QUEST_OPS.has(op.op) ? "additive" : "confirm";
}

/** A batch runs on its own only when every op in it would; an empty or missing batch confirms. */
function batchClass(tool: OpTool, ops: Op[], args: Args): ActionClass {
  if (ops.length === 0) return "confirm";
  return ops.every((op) => opClass(tool, op, args) === "additive") ? "additive" : "confirm";
}

function isEditorInvite(args: Args) {
  return args.access === "invite" && args.role !== "viewer";
}

function groupUpdateIsAddOnly(args: Args) {
  return nonEmpty(args.add) && !nonEmpty(args.remove) && !has(args, "items") && !has(args, "name") && !has(args, "build");
}

/** Whether a call may run on its own (read, additive) or needs the user's Accept first (confirm). */
export function classifyToolCall(toolName: string, args: Args = {}, options: PolicyOptions = {}): ActionClass {
  const tool = canonicalToolName(toolName, options.aliases);
  const input = isArgs(args) ? args : {};
  if ((BUILD_TOOLS as readonly string[]).includes(tool)) return nonEmpty(input.saveTo) ? "confirm" : "read";
  if ((READ_TOOLS as readonly string[]).includes(tool)) return "read";
  if ((ADDITIVE_TOOLS as readonly string[]).includes(tool)) return "additive";
  switch (tool) {
    case "create_raid_plan":
      return input.save === true ? "additive" : "read";
    case "save_to_library":
      if (!has(input, "id")) return "additive";
      return input.type === "item_group" && groupUpdateIsAddOnly(input) ? "additive" : "confirm";
    case "share_link":
      return isEditorInvite(input) ? "confirm" : "additive";
    case "edit_raid_plan":
    case "update_quest_progress":
      return batchClass(tool, opsFrom(input.ops), input);
  }
  return "confirm"; // CONFIRM_TOOLS and every unknown tool
}

// Confirmation cards

const TYPE_LABEL: Record<string, string> = { build: "saved build", item_group: "item group", raid_plan: "raid plan", plan: "raid plan" };
const typeLabel = (value: unknown) => TYPE_LABEL[str(value) ?? ""] ?? "item";
// gameMode defaults to regular (PvP) where a tool has a default.
const modeLabel = (value: unknown) => (value === "pve" ? "PvE" : value === "pvp-season" ? "seasonal PvP" : "PvP");
const quote = (value: unknown) => {
  const text = str(value);
  return text ? `"${text.length > 80 ? `${text.slice(0, 77)}...` : text}"` : undefined;
};
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const countOf = (value: unknown) => (Array.isArray(value) ? value.length : nonEmpty(value) ? 1 : 0);

/** A stable id for the same call, so a re-sent card replaces the first rather than stacking. */
function stableId(toolName: string, args: Args) {
  const text = `${toolName}:${stableJson(args)}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `act_${(hash >>> 0).toString(36)}`;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isArgs(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

type CardText = Pick<ConfirmationCard, "title" | "summary" | "impact" | "severity"> & { targetLabel?: string };

const OP_PHRASES: Record<string, [string, string]> = {
  move_waypoint: ["move", "waypoint"],
  move_note: ["move", "note"],
  delete_waypoint: ["delete", "waypoint"],
  delete_drawing: ["delete", "drawing"],
  delete_note: ["delete", "note"],
  set_note_text: ["rewrite", "note"],
  set_note_color: ["recolour", "note"],
  hide_layer: ["hide", "layer"],
  remove_quest: ["remove", "quest"],
  add_waypoint: ["add", "waypoint"],
  add_drawing: ["add", "drawing"],
  add_note: ["add", "note"],
  show_layer: ["show", "layer"],
  add_quest: ["add", "quest"],
  complete: ["complete", "quest"],
  uncomplete: ["reopen", "quest"],
  tick_objective: ["tick", "objective"],
  untick_objective: ["untick", "objective"],
};

/** "Add 1 waypoint, delete 2 notes": each op changes one thing. */
function describeOps(ops: Op[]) {
  const counts = new Map<string, number>();
  for (const op of ops) {
    let key = op.op;
    if (op.op === "rename") key = `rename the plan to ${quote(op.fields.name) ?? "a new name"}`;
    else if (op.op === "set_level") {
      const level = op.fields.level;
      key = typeof level === "number" ? `set level to ${level}` : "clear the level";
    } else if (op.op === "set_faction") {
      const faction = str(op.fields.faction);
      key = faction ? `set faction to ${faction}` : "clear the faction";
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const parts = [...counts].map(([key, count]) => {
    const phrase = OP_PHRASES[key];
    if (phrase) return `${phrase[0]} ${plural(count, phrase[1])}`;
    return /^[a-z_]+$/.test(key) ? `${key.replace(/_/g, " ")}${count > 1 ? ` ×${count}` : ""}` : key;
  });
  const text = parts.join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : "No recognised changes";
}

function raidPlanCard(args: Args): CardText {
  const ops = opsFrom(args.ops);
  const risky = ops.filter((op) => opClass("edit_raid_plan", op, args) === "confirm");
  const kinds = new Set(risky.map((op) => op.op));
  const deletes = risky.some((op) => op.op.startsWith("delete_") || op.op === "remove_quest");
  const only = (op: string) => kinds.size === 1 && kinds.has(op);
  const title = only("remove_quest")
    ? "Remove quest from shared raid briefing"
    : only("rename")
      ? "Rename raid plan"
      : only("hide_layer")
        ? "Hide map layer on raid plan"
        : [...kinds].every((op) => op.startsWith("move_"))
          ? "Move items on raid plan"
          : [...kinds].every((op) => op.startsWith("delete_"))
            ? "Delete from raid plan"
            : "Change raid plan";
  return {
    title,
    summary: ops.length ? describeOps(ops) : "An edit with no recognisable ops.",
    impact: deletes
      ? "Removes things from the plan for every member; they will need to be added again."
      : "Changes what every member of the plan sees.",
    severity: deletes ? "danger" : "warning",
    targetLabel: str(args.plan),
  };
}

function questProgressCard(args: Args): CardText {
  const ops = opsFrom(args.ops);
  const risky = ops.filter((op) => opClass("update_quest_progress", op, args) === "confirm");
  const kinds = new Set(risky.map((op) => op.op));
  const mode = modeLabel(args.gameMode);
  let title = `Change ${mode} quest progress`;
  if (kinds.size === 1) {
    const [kind] = kinds;
    const op = risky[0];
    if (kind === "uncomplete") title = "Mark quests as not completed";
    else if (kind === "untick_objective") title = "Untick quest objectives";
    else if (kind === "set_level") title = typeof op.fields.level === "number" ? "Lower PMC level" : "Clear PMC level";
    else if (kind === "set_faction") title = str(op.fields.faction) ? "Change faction" : "Clear faction";
  }
  return {
    title,
    summary: `${describeOps(ops)} (${mode}).`,
    impact: "Quests and objectives that depend on this progress may show as locked again.",
    severity: "warning",
  };
}

function libraryUpdateCard(args: Args): CardText {
  const target = quote(args.name) ?? str(args.id);
  if (args.type !== "item_group") {
    return {
      title: "Overwrite saved build",
      summary: `Replace saved build ${str(args.id) ?? ""}`.trim() + (quote(args.name) ? ` and name it ${quote(args.name)}.` : " with this build."),
      impact: "The saved build's parts and ammo are replaced; anyone with its share link sees the new version.",
      severity: "warning",
      targetLabel: target,
    };
  }
  const changes = [
    has(args, "items") ? `replace its items with ${plural(countOf(args.items), "item")}` : undefined,
    nonEmpty(args.remove) ? `remove ${plural(countOf(args.remove), "item")}` : undefined,
    nonEmpty(args.add) ? `add ${plural(countOf(args.add), "item")}` : undefined,
    has(args, "name") ? `rename it to ${quote(args.name)}` : undefined,
  ].filter(Boolean) as string[];
  const title = has(args, "items")
    ? "Replace item group contents"
    : nonEmpty(args.remove)
      ? "Remove items from group"
      : has(args, "name")
        ? "Rename item group"
        : "Update item group";
  const summary = changes.length ? `${changes.join(", ")}.` : "Update the item group.";
  return {
    title,
    summary: summary[0].toUpperCase() + summary.slice(1),
    impact: has(args, "items") || nonEmpty(args.remove) ? "Items left out of the group are dropped from it." : "Changes the saved item group.",
    severity: "warning",
    targetLabel: str(args.id),
  };
}

function manageCard(args: Args): CardText {
  const plan = str(args.plan);
  const member = quote(args.member) ?? "a member";
  switch (args.action) {
    case "delete":
      return { title: "Delete raid plan for everyone", summary: "Delete this raid plan.", impact: "Every member loses it, and its links stop working. This can't be undone.", severity: "danger", targetLabel: plan };
    case "remove_member":
      return { title: "Remove member from raid plan", summary: `Remove ${member} from the plan.`, impact: "They lose access until they're invited again.", severity: "danger", targetLabel: plan };
    case "transfer":
      return { title: "Transfer raid plan ownership", summary: `Make ${member} the owner.`, impact: "You stay on as an editor, and the new owner can remove you or delete the plan.", severity: "danger", targetLabel: plan };
    case "leave":
      return { title: "Leave raid plan", summary: "Leave this raid plan.", impact: "You lose access. If you're the last member, the plan is deleted.", severity: "danger", targetLabel: plan };
    case "set_role":
      return { title: "Change member role", summary: `Make ${member} ${args.role === "editor" ? "an editor" : args.role === "viewer" ? "a viewer" : "a different role"}.`, impact: args.role === "editor" ? "Editors can change and delete anything on the plan." : "Viewers can no longer change the plan.", severity: "warning", targetLabel: plan };
    case "set_allow_copy":
      return allowCopyCard("raid_plan", args.allowCopy, plan);
    case "rename":
      return { title: "Rename raid plan", summary: `Rename the plan to ${quote(args.name) ?? "a new name"}.`, impact: "Every member sees the new name.", severity: "warning", targetLabel: plan };
  }
  return { title: "Change raid plan settings", summary: `Run "${str(args.action) ?? "an unknown action"}" on the plan.`, impact: "Changes the plan for every member.", severity: "warning", targetLabel: plan };
}

function allowCopyCard(type: unknown, allowCopy: unknown, target: string | undefined): CardText {
  const label = typeLabel(type);
  return allowCopy === false
    ? { title: `Stop copies of ${label}`, summary: `Turn off copying for this ${label}.`, impact: "Its copy links act as view links from now on; copies already made stay.", severity: "warning", targetLabel: target }
    : { title: `Allow copies of ${label}`, summary: `Let anyone with a copy link save their own copy of this ${label}.`, impact: "Copies can't be taken back once made.", severity: "warning", targetLabel: target };
}

function cardText(tool: string, args: Args): CardText {
  if ((BUILD_TOOLS as readonly string[]).includes(tool) && nonEmpty(args.saveTo)) {
    const saveTo = isArgs(args.saveTo) ? args.saveTo : {};
    return {
      title: "Overwrite saved build",
      summary: `Save the result of ${tool.replace(/_/g, " ")} over saved build ${str(saveTo.id) ?? ""}`.trim() + ".",
      impact: "The saved build's parts and ammo are replaced; anyone with its share link sees the new version.",
      severity: "warning",
      targetLabel: str(saveTo.id),
    };
  }
  switch (tool) {
    case "delete_from_library": {
      const label = typeLabel(args.type);
      return args.type === "raid_plan"
        ? { title: "Delete raid plan", summary: "Delete this raid plan, or leave it if you don't own it.", impact: "If you own it, it's deleted for every member and its links stop working.", severity: "danger", targetLabel: str(args.id) }
        : { title: `Delete ${label}`, summary: `Delete this ${label} from your library.`, impact: "Its share links stop working. An edit from another device within 30 days would restore it.", severity: "danger", targetLabel: str(args.id) };
    }
    case "revoke_link": {
      const invite = /\/join|#/.test(str(args.link) ?? "");
      return {
        title: invite ? "Revoke invite link" : "Revoke share link",
        summary: `Revoke ${str(args.link) ?? "this link"}.`,
        impact: invite ? "The invite stops working; people who already joined stay members." : "Anyone opening the link sees nothing; you'd need to share a new link.",
        severity: "warning",
        targetLabel: str(args.link),
      };
    }
    case "manage_raid_plan":
      return manageCard(args);
    case "save_to_library":
      return libraryUpdateCard(args);
    case "share_link":
      return {
        title: "Invite an editor to raid plan",
        summary: `Create an invite link${args.role === "editor" ? " for an editor" : " (role not given)"}${typeof args.maxUses === "number" ? `, usable ${plural(args.maxUses, "time")}` : ""}.`,
        impact: "Whoever opens it can change and delete anything on the plan.",
        severity: "warning",
        targetLabel: str(args.id),
      };
    case "edit_raid_plan":
      return raidPlanCard(args);
    case "update_quest_progress":
      return questProgressCard(args);
    case "reset_quest_progress": {
      const mode = modeLabel(args.gameMode);
      return {
        title: `Reset all ${mode} quest progress`,
        summary: `Clear every completed quest and ticked objective for ${mode}.`,
        impact: `Your ${mode} level, faction and quest progress are wiped. This can't be undone.`,
        severity: "danger",
      };
    }
    case "set_allow_copy":
      return allowCopyCard(args.type, args.allowCopy, str(args.id));
    case "report_content":
      return {
        title: "Report content",
        summary: `Report ${str(args.plan) ? "this raid plan" : "this link"} as ${str(args.reason)?.replace(/_/g, " ") ?? "a problem"}.`,
        impact: "Sends a report for review. The owner isn't told who reported it.",
        severity: "warning",
        targetLabel: str(args.plan) ?? str(args.link),
      };
  }
  if (KNOWN.has(tool)) {
    return { title: `Run ${tool.replace(/_/g, " ")}`, summary: "Run this action.", impact: "Knight would normally run this without asking.", severity: "warning" };
  }
  return {
    title: "Run unrecognised action",
    summary: `Run "${tool || "unnamed tool"}", which Knight doesn't recognise.`,
    impact: "Knight can't tell what this changes, so it asks first.",
    severity: "warning",
  };
}

/** The Accept/Deny card for a call; meant for calls classifyToolCall marks confirm. */
export function buildConfirmationCard(toolName: string, args: Args, actionId?: string, options: PolicyOptions = {}): ConfirmationCard {
  const tool = canonicalToolName(toolName, options.aliases);
  const input = isArgs(args) ? args : {};
  const { targetLabel, ...text } = cardText(tool, input);
  return {
    actionId: actionId ?? stableId(tool, input),
    toolName: tool,
    args: input,
    ...text,
    ...(targetLabel ? { targetLabel } : {}),
  };
}
