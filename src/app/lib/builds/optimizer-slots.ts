import { RequestSlots } from "@/app/lib/server/request-slots";

// The optimiser is CPU-bound, so only a few runs share an instance with the website. The MCP
// tools and the best-build pages draw from the same allowance.
const MAX_CONCURRENT_OPTIMIZERS = 2;
/** Longer than any run: an MCP tool call, the longest, has 40 seconds (MCP_TOOL_DEADLINE_MS). */
const OPTIMIZER_MAX_HOLD_MS = 60_000;
const slots = new RequestSlots(MAX_CONCURRENT_OPTIMIZERS, OPTIMIZER_MAX_HOLD_MS);
// Page renders waiting for a slot each hold a render slot meanwhile, so only a few may: past that a
// render is busy at once rather than starve the item pages' renders.
const MAX_WAITING = 4;

/** How long a page render waits for a slot before giving up: well inside its render deadline. */
const OPTIMIZER_WAIT_MS = 10_000;

/** Every optimiser slot is taken: the same call can succeed in a moment (MCP tools answer it as retryable "busy"). */
export class OptimizerBusyError extends Error {
  constructor(message = "The optimiser is busy.") {
    super(message);
    this.name = "OptimizerBusyError";
  }
}

/** Takes a slot if one is free. For MCP tools, which answer "busy" rather than wait. */
export function tryAcquireOptimizerSlot() {
  return slots.tryAcquire();
}

/**
 * Takes a slot, waiting for one if needed: a page render (the best-build and Gunsmith pages) has
 * time to wait, and failing at once would answer a burst of page requests with server errors.
 * Rejects with OptimizerBusyError when too many renders are already waiting, or none frees up before
 * the signal aborts. Release it with `releaseOptimizerSlot`.
 */
export async function waitForOptimizerSlot(signal: AbortSignal = AbortSignal.timeout(OPTIMIZER_WAIT_MS)): Promise<void> {
  if (tryAcquireOptimizerSlot()) return;
  if (slots.waiting >= MAX_WAITING) throw new OptimizerBusyError();
  try {
    await slots.acquire(signal);
  } catch {
    throw new OptimizerBusyError();
  }
}

/** Frees a slot and wakes the oldest waiting render to take it. */
export function releaseOptimizerSlot() {
  slots.release();
}
