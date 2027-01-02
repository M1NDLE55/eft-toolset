// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestSlots } from "@/app/lib/server/request-slots";
import { isLoading, loadedValue, shareLoad, type LoadCell } from "@/app/lib/server/shared-load";

// What needs the Workers runtime is in shared-loads-workerd.test.ts.

const never = () => new Promise<string>(() => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("shareLoad", () => {
  it("runs once for callers that come together, and keeps the value", async () => {
    const cell: LoadCell<string> = {};
    const start = vi.fn(async () => "index");
    expect(await Promise.all([shareLoad(cell, "x", start), shareLoad(cell, "x", start)])).toEqual(["index", "index"]);
    expect(await shareLoad(cell, "x", start)).toBe("index");
    expect(start).toHaveBeenCalledTimes(1);
    expect(loadedValue(cell)).toBe("index");
  });

  it("keeps nothing when told not to", async () => {
    const cell: LoadCell<string> = {};
    const start = vi.fn(async () => "prices");
    await shareLoad(cell, "x", start, { keep: false });
    expect(cell.load).toBeUndefined();
    await shareLoad(cell, "x", start, { keep: false });
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("gives a failure to everyone waiting, once, and lets the next caller try again", async () => {
    const cell: LoadCell<string> = {};
    const start = vi.fn().mockRejectedValueOnce(new Error("502")).mockResolvedValue("index");
    const both = await Promise.allSettled([shareLoad(cell, "x", start), shareLoad(cell, "x", start)]);
    expect(both.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(await shareLoad(cell, "x", start)).toBe("index");
  });

  it("starts one new load for everyone when the request running it was aborted", async () => {
    const cell: LoadCell<string> = {};
    const aborted = Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    const own = shareLoad(cell, "x", () => aborted);
    const start = vi.fn(async () => "builds");
    const others = [shareLoad(cell, "x", start), shareLoad(cell, "x", start)];
    await expect(own).rejects.toThrow("aborted");
    expect(await Promise.all(others)).toEqual(["builds", "builds"]);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("stops waiting for a stalled load at the limit, and not before", async () => {
    const cell: LoadCell<string> = {};
    void shareLoad(cell, "x", never, { abandonAfterMs: 1_000 });
    const start = vi.fn(async () => "index");
    const waiting = [shareLoad(cell, "x", start, { abandonAfterMs: 1_000 }), shareLoad(cell, "x", start, { abandonAfterMs: 1_000 })];
    await vi.advanceTimersByTimeAsync(999);
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await Promise.all(waiting)).toEqual(["index", "index"]);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("uses a load it gave up on that finishes before its replacement", async () => {
    const cell: LoadCell<string> = {};
    let finish!: (value: string) => void;
    void shareLoad(cell, "x", () => new Promise<string>((resolve) => (finish = resolve)), { abandonAfterMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_000);
    void shareLoad(cell, "x", never, { abandonAfterMs: 1_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(isLoading(cell)).toBe(true);
    finish("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(loadedValue(cell)).toBe("late");
  });
});

describe("RequestSlots", () => {
  it("frees a slot nobody gave back once its time is up, and wakes nobody twice", async () => {
    const slots = new RequestSlots(1, 5_000);
    expect(slots.tryAcquire()).toBe(true);
    const waiting = slots.acquire();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(slots.waiting).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await waiting;
    expect(slots.waiting).toBe(0);
    expect(slots.tryAcquire()).toBe(false);
  });

  it("counts a slot towards the wider limit too, and gives both back", () => {
    const all = new RequestSlots(2, 5_000);
    const some = new RequestSlots(1, 5_000, all);
    expect(some.tryAcquire()).toBe(true);
    expect(some.tryAcquire()).toBe(false);
    expect(all.tryAcquire()).toBe(true);
    expect(all.tryAcquire()).toBe(false);
    some.release();
    expect(all.tryAcquire()).toBe(true);
    expect(some.tryAcquire()).toBe(false);
  });
});
