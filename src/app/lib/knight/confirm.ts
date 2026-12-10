// The confirmation-card gate: every MCP call Knight makes goes through classifyToolCall first.
// "confirm" calls never reach the MCP server from the model's turn: they are staged here with
// their exact arguments, shown to the player as a card, and run only on Accept.
import { buildConfirmationCard, classifyToolCall, type ActionClass, type ConfirmationCard } from "../mcp/action-policy.ts";

/** Runs one MCP tool. HTTP for the test harness, an in-process handler in the Worker. */
export type McpCaller = (toolName: string, args: Record<string, unknown>) => Promise<unknown>;

export type PendingStatus = "pending" | "accepted" | "denied" | "expired";

export interface PendingAction {
  card: ConfirmationCard;
  /** Exactly what runs on Accept. */
  toolName: string;
  args: Record<string, unknown>;
  status: PendingStatus;
  createdAt: number;
  /** Who may resolve it (the chat's user), when the store is shared. */
  owner?: string;
}

/** Where staged actions wait. In memory for tests and the harness; a Durable Object in the Worker. */
export interface PendingActionStore {
  put(action: PendingAction): Promise<void>;
  get(actionId: string): Promise<PendingAction | undefined>;
  /** Moves a pending action to a final status; false when it wasn't pending (already resolved). */
  settle(actionId: string, status: Exclude<PendingStatus, "pending">): Promise<boolean>;
  list(): Promise<PendingAction[]>;
}

export class MemoryPendingActionStore implements PendingActionStore {
  readonly actions = new Map<string, PendingAction>();

  async put(action: PendingAction) {
    this.actions.set(action.card.actionId, { ...action });
  }

  async get(actionId: string) {
    return this.actions.get(actionId);
  }

  async settle(actionId: string, status: Exclude<PendingStatus, "pending">) {
    const action = this.actions.get(actionId);
    if (!action || action.status !== "pending") return false;
    action.status = status;
    return true;
  }

  async list() {
    return [...this.actions.values()];
  }
}

/** What the model sees for a staged call: the card's words, never its arguments. */
export interface PendingResult {
  status: "pending_confirmation";
  /** Nothing has run yet: said as data, so the reply doesn't word a staged change as done. */
  changed: false;
  actionId: string;
  card: Omit<ConfirmationCard, "args" | "actionId" | "toolName">;
}

export interface GateOptions {
  store: PendingActionStore;
  owner?: string;
  /** Extra fields that only inform the policy (e.g. previousLevel); never sent to the MCP server. */
  policyHints?: Record<string, unknown>;
  /** A clearer label than the raw id, e.g. the saved build's name. */
  targetLabel?: string;
  onStaged?: (card: ConfirmationCard) => void;
}

export type GateOutcome = { kind: "ran"; actionClass: ActionClass; result: unknown } | { kind: "staged"; actionClass: "confirm"; pending: PendingResult; card: ConfirmationCard };

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * The interceptor. read and additive calls run now; confirm calls are staged as a card and the
 * MCP server is not called at all.
 */
export async function gatedCall(mcp: McpCaller, toolName: string, args: Record<string, unknown>, options: GateOptions): Promise<GateOutcome> {
  const policyArgs = options.policyHints ? { ...args, ...options.policyHints } : args;
  const actionClass = classifyToolCall(toolName, policyArgs);
  if (actionClass !== "confirm") return { kind: "ran", actionClass, result: await mcp(toolName, args) };
  const built = buildConfirmationCard(toolName, policyArgs);
  const exact = clone(args);
  const card: ConfirmationCard = { ...built, args: exact, ...(options.targetLabel ? { targetLabel: options.targetLabel } : {}) };
  await options.store.put({ card, toolName: card.toolName, args: exact, status: "pending", createdAt: Date.now(), ...(options.owner ? { owner: options.owner } : {}) });
  options.onStaged?.(card);
  const { args: _args, actionId, toolName: _tool, ...words } = card;
  return { kind: "staged", actionClass, card, pending: { status: "pending_confirmation", changed: false, actionId, card: words } };
}

export type ResolveResult =
  | { status: "executed"; actionId: string; toolName: string; result: unknown }
  | { status: "cancelled"; actionId: string }
  | { status: "not_found" | "already_resolved" | "expired" | "forbidden"; actionId: string };

export interface ResolveOptions {
  owner?: string;
  /** Cards older than this can't be accepted (default 30 minutes). */
  maxAgeMs?: number;
  now?: number;
}

/**
 * The player's Accept or Deny. Accept runs exactly the staged call, once; Deny makes no MCP call.
 * The action is settled before the call, so a double click can't run it twice.
 */
export async function resolveConfirmation(store: PendingActionStore, actionId: string, decision: "accept" | "deny", mcp: McpCaller, options: ResolveOptions = {}): Promise<ResolveResult> {
  const action = await store.get(actionId);
  if (!action) return { status: "not_found", actionId };
  if (action.owner !== undefined && options.owner !== undefined && action.owner !== options.owner) return { status: "forbidden", actionId };
  if (action.status !== "pending") return { status: "already_resolved", actionId };
  if (decision === "deny") {
    return (await store.settle(actionId, "denied")) ? { status: "cancelled", actionId } : { status: "already_resolved", actionId };
  }
  if ((options.now ?? Date.now()) - action.createdAt > (options.maxAgeMs ?? 30 * 60_000)) {
    await store.settle(actionId, "expired");
    return { status: "expired", actionId };
  }
  if (!(await store.settle(actionId, "accepted"))) return { status: "already_resolved", actionId };
  return { status: "executed", actionId, toolName: action.toolName, result: await mcp(action.toolName, clone(action.args)) };
}
