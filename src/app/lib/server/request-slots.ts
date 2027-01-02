/**
 * A limit on how many requests of this isolate do something at once. A request that ends while it
 * holds a slot never gives it back (the Workers runtime stops it where it is, `finally` included), so
 * a slot counts only for `maxHoldMs`, which must be longer than the work can take.
 */
export class RequestSlots {
  /** When each slot in use was taken, oldest first. */
  private readonly held: number[] = [];
  private readonly queue: Waiter[] = [];

  /** `within`: a wider limit these requests count towards too, so each takes a slot there as well. */
  constructor(private readonly limit: number, private readonly maxHoldMs: number, private readonly within?: RequestSlots) {}

  /** Takes a slot if one is free. */
  tryAcquire(): boolean {
    const now = Date.now();
    while (this.held.length > 0 && now - this.held[0] >= this.maxHoldMs) this.held.shift();
    if (this.held.length >= this.limit || (this.within && !this.within.tryAcquire())) return false;
    this.held.push(now);
    return true;
  }

  /** Gives a slot back. The newest goes, so one whose request has ended stays the oldest and runs out. */
  release() {
    this.held.pop();
    this.within?.release();
    this.wakeNext();
  }

  /** Has the next waiter look for a slot now. */
  wakeNext() {
    this.dropGoneWaiters();
    this.queue.shift()?.wake();
  }

  /** How many requests are waiting in `acquire`. */
  get waiting() {
    this.dropGoneWaiters();
    return this.queue.length;
  }

  /**
   * Takes a slot, waiting in turn for one; rejects when the signal aborts. A waiter is only woken and
   * takes the slot itself, so one whose request has ended never holds a slot. It also looks again every
   * second by its own timer, in case the release it waits for went with the request that held the slot.
   */
  async acquire(signal?: AbortSignal): Promise<void> {
    if (this.tryAcquire()) return;
    const waiter: Waiter = { wake: () => undefined, seenAt: Date.now() };
    this.queue.push(waiter);
    try {
      do {
        await new Promise<void>((resolve, reject) => {
          const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
          };
          const abort = () => {
            done();
            reject(signal!.reason);
          };
          const timer = setTimeout(() => {
            done();
            resolve();
          }, LOOK_AGAIN_MS);
          if (signal?.aborted) return abort();
          signal?.addEventListener("abort", abort, { once: true });
          // Called by the request that released the slot, so it only settles this one's promise.
          waiter.wake = resolve;
          waiter.seenAt = Date.now();
          waiter.done = done;
        });
        waiter.done?.();
        // Beaten to a freed slot: back to the front of the queue.
        if (!this.queue.includes(waiter)) this.queue.unshift(waiter);
      } while (!this.tryAcquire());
    } finally {
      const index = this.queue.indexOf(waiter);
      if (index >= 0) this.queue.splice(index, 1);
    }
  }

  private dropGoneWaiters() {
    const oldest = Date.now() - GONE_AFTER_MS;
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      if (this.queue[index].seenAt < oldest) this.queue.splice(index, 1);
    }
  }
}

interface Waiter {
  wake: () => void;
  /** Clears the waiter's timer and abort listener, in its own request. */
  done?: () => void;
  /** When it last looked for a slot; one that stopped looking belongs to a request that has ended. */
  seenAt: number;
}

const LOOK_AGAIN_MS = 1_000;
const GONE_AFTER_MS = 5_000;
