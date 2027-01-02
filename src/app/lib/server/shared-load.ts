import { sharedAcrossRequests } from "./platform";

/**
 * Work one request starts and others in the same isolate use: a file read once, a refresh in flight,
 * a computed page.
 *
 * In the Workers runtime a promise belongs to the request that created it. That request can end first:
 * its visitor leaves, or waitUntil, which keeps it alive for at most 30 seconds more, runs out. Its
 * work then stops where it was, and the promise can never settle: awaiting it throws in every other
 * request, and its own catch and finally never run to clear it away. So a load is kept in a cell with
 * its outcome noted beside the promise:
 * - once it has settled, callers take the outcome and never touch another request's promise;
 * - a promise that rejects with no outcome noted belonged to a request that ended, so the next caller
 *   starts the load again, in its own request, and everyone else joins that one;
 * - the same goes for a load that has run longer than `abandonAfterMs`, or that failed only because
 *   the request running it was aborted.
 */
export interface LoadCell<T> {
  load?: SharedLoad<T>;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

interface SharedLoad<T> {
  promise: Promise<T>;
  startedAt: number;
  outcome?: Outcome<T>;
}

export interface ShareOptions {
  /** How old an unfinished load may be before a caller stops waiting for it and starts another. */
  abandonAfterMs?: number;
  /** Whether a loaded value stays in the cell for later callers. A failure never does. */
  keep?: boolean;
}

/** For reads that take well under a second; it leaves a page render (15 seconds) time for a second try. */
const DEFAULT_ABANDON_MS = 10_000;
/** For work that may rightly take many seconds: as long as waitUntil can keep the request doing it alive. */
export const LONG_LOAD_MS = 30_000;

type Joined<T> = Outcome<T> | { abandoned: "request ended" | "request aborted" | "stalled" };

/** The cell's value: loaded already, from the load in progress, or from one started now. */
export async function shareLoad<T>(
  cell: LoadCell<T>,
  label: string,
  start: () => Promise<T>,
  { abandonAfterMs = DEFAULT_ABANDON_MS, keep = true }: ShareOptions = {}
): Promise<T> {
  for (;;) {
    const load = cell.load;
    if (!load) return begin(cell, start, keep).promise;
    const joined = load.outcome ?? (await join(load, abandonAfterMs));
    if ("abandoned" in joined) {
      // Another caller may have replaced it already; then that load is the one to join.
      if (cell.load === load) {
        cell.load = undefined;
        console.warn("Shared load started again", { load: label, reason: joined.abandoned, ms: Date.now() - load.startedAt });
      }
      continue;
    }
    if (joined.ok) return joined.value;
    throw joined.error;
  }
}

/** Whether a load is running (or its request ended and nobody has noticed yet). */
export function isLoading(cell: LoadCell<unknown>): boolean {
  return cell.load !== undefined && cell.load.outcome === undefined;
}

/** The value the cell holds, if its load has finished. */
export function loadedValue<T>(cell: LoadCell<T>): T | undefined {
  const outcome = cell.load?.outcome;
  return outcome?.ok ? outcome.value : undefined;
}

function begin<T>(cell: LoadCell<T>, start: () => Promise<T>, keep: boolean): SharedLoad<T> {
  const load = { startedAt: Date.now() } as SharedLoad<T>;
  load.promise = sharedAcrossRequests(
    (async () => start())().then(
      (value) => {
        load.outcome = { ok: true, value };
        // One given up on that finished after all still counts, unless its replacement finished first.
        if (keep && isLoading(cell)) cell.load = load;
        else if (!keep && cell.load === load) cell.load = undefined;
        return value;
      },
      (error: unknown) => {
        load.outcome = { ok: false, error };
        if (cell.load === load) cell.load = undefined;
        throw error;
      }
    )
  );
  cell.load = load;
  return load;
}

async function join<T>(load: SharedLoad<T>, abandonAfterMs: number): Promise<Joined<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      load.promise,
      // This request's own timer: the one that runs the load may have none left.
      new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.max(0, load.startedAt + abandonAfterMs - Date.now())))),
    ]);
    return load.outcome ?? { abandoned: "stalled" };
  } catch {
    const { outcome } = load;
    if (!outcome) return { abandoned: "request ended" };
    return !outcome.ok && isAbort(outcome.error) ? { abandoned: "request aborted" } : outcome;
  } finally {
    clearTimeout(timer);
  }
}

/** The running request's own deadline or disconnect; upstream timeouts arrive as errors of their own. */
function isAbort(error: unknown) {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}
