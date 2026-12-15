import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RETRY_BASE_MS, RETRY_MAX_MS, startKioskPull, STREAM_SILENT_MS } from "@/lib/kiosk-config-pull";

/** A fetch the test settles by hand, in any order. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

function setup(fetches: Array<Promise<unknown>>) {
  const applied: unknown[] = [];
  const calls = { change: 0, settled: 0, fetch: 0 };
  const pull = startKioskPull<unknown>({
    fetchConfig: () => fetches[calls.fetch++] ?? Promise.resolve(null),
    resolve: async (p) => p,
    apply: (c) => applied.push(c),
    onChange: () => calls.change++,
    settled: () => calls.settled++,
  });
  return { pull, applied, calls };
}

describe("startKioskPull", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fetches the config itself when the stream stays silent", async () => {
    const { applied, calls } = setup([Promise.resolve({ v: 1 })]);
    expect(calls.fetch).toBe(0);
    await vi.advanceTimersByTimeAsync(STREAM_SILENT_MS);
    expect(calls.fetch).toBe(1);
    expect(applied).toEqual([{ v: 1 }]);
    expect(calls.settled).toBe(1);
  });

  it("makes no read of its own once the stream has spoken", async () => {
    const { pull, calls } = setup([Promise.resolve({ v: 1 })]);
    pull.message();
    await vi.advanceTimersByTimeAsync(STREAM_SILENT_MS * 2);
    expect(calls.fetch).toBe(1);
  });

  it("settles when the server is unreachable, so the kiosk is not left blank", async () => {
    const down = deferred<unknown>();
    const { calls, applied } = setup([down.promise]);
    await vi.advanceTimersByTimeAsync(STREAM_SILENT_MS);
    down.reject(new Error("offline"));
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toEqual([]);
    expect(calls.settled).toBe(1);
  });

  it("lets the newest read win when a slow older one answers late", async () => {
    const slow = deferred<unknown>();
    const fast = deferred<unknown>();
    const { pull, applied, calls } = setup([slow.promise, fast.promise]);
    await vi.advanceTimersByTimeAsync(STREAM_SILENT_MS); // the timer read starts and hangs
    pull.message(); // a late stream message starts a newer one
    fast.resolve({ v: 2 });
    await vi.advanceTimersByTimeAsync(0);
    slow.resolve({ v: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toEqual([{ v: 2 }]);
    expect(calls.change).toBe(0);
    expect(calls.settled).toBe(1);
  });

  it("counts a changed config as an update, but not a reconnect with the same one", async () => {
    const { pull, calls } = setup([Promise.resolve({ v: 1 }), Promise.resolve({ v: 1 }), Promise.resolve({ v: 2 })]);
    for (let i = 0; i < 3; i++) {
      pull.message();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(calls.change).toBe(1);
  });

  it("does nothing after stop, and the timer never fires", async () => {
    const { pull, calls } = setup([Promise.resolve({ v: 1 })]);
    pull.stop();
    await vi.advanceTimersByTimeAsync(STREAM_SILENT_MS * 2);
    expect(calls.fetch).toBe(0);
  });
});

describe("a repeated version", () => {
  it("reads nothing: a reconnect's first message names the version the kiosk already has", async () => {
    let fetches = 0;
    const pull = startKioskPull({ fetchConfig: async () => (fetches++, { v: 1 }), resolve: async (p) => p, apply: () => {}, onChange: () => {}, settled: () => {} });
    pull.message({ data: '{"rev":3}' });
    pull.message({ data: '{"rev":3}' });
    pull.message({ data: '{"rev":4}' });
    await new Promise((r) => setTimeout(r, 0));
    expect(fetches).toBe(2);
    pull.stop();
  });
});

/** Each fetch is a function so a rejection is created only when the pull asks for it. */
function setupBy(fetches: Array<() => Promise<unknown>>) {
  const applied: unknown[] = [];
  const times: number[] = [];
  const calls = { change: 0, settled: 0, fetch: 0 };
  const pull = startKioskPull<unknown>({
    fetchConfig: () => {
      times.push(Date.now());
      const next = fetches[calls.fetch++];
      return next ? next() : Promise.resolve({ v: "last" });
    },
    resolve: async (p) => p,
    apply: (c) => applied.push(c),
    onChange: () => calls.change++,
    settled: () => calls.settled++,
  });
  return { pull, applied, calls, times };
}
const fail = () => Promise.reject(new Error("offline"));
const ok = (v: unknown) => () => Promise.resolve(v);
const key = (n: number) => ({ data: `{"version":${n}}` });

describe("a failed read", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("retries by itself and shows the config without a new save", async () => {
    const { pull, applied, calls } = setupBy([fail, ok({ v: 1 })]);
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(1);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(calls.fetch).toBe(2);
    expect(applied).toEqual([{ v: 1 }]);
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(calls.fetch).toBe(2);
    pull.stop();
  });

  it("keys 1, 1, 2 with the first fetch failing: the repeat reads again, then 2 reads", async () => {
    const { pull, applied, calls } = setupBy([fail, ok({ v: 1 }), ok({ v: 2 })]);
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(0);
    pull.message(key(1)); // a reconnect repeats the key the kiosk never got
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(2);
    expect(applied).toEqual([{ v: 1 }]);
    pull.message(key(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(3);
    expect(applied).toEqual([{ v: 1 }, { v: 2 }]);
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect(calls.fetch).toBe(3); // the repeat cancelled the pending retry
    pull.stop();
  });

  it("settles on the first failure so the local copy mounts, once", async () => {
    const { pull, calls } = setupBy([fail, fail, ok({ v: 1 })]);
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS * 4);
    expect(calls.settled).toBe(1);
    pull.stop();
  });

  it("ignores an old response that lands after version 2", async () => {
    const slow = deferred<unknown>();
    const { pull, applied, calls } = setupBy([() => slow.promise, ok({ v: 2 })]);
    pull.message(key(1));
    pull.message(key(2));
    await vi.advanceTimersByTimeAsync(0);
    slow.resolve({ v: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toEqual([{ v: 2 }]);
    expect(calls.change).toBe(0);
    pull.stop();
  });

  it("does not retry for an old read that fails after version 2", async () => {
    const slow = deferred<unknown>();
    const { pull, calls } = setupBy([() => slow.promise, ok({ v: 2 })]);
    pull.message(key(1));
    pull.message(key(2));
    await vi.advanceTimersByTimeAsync(0);
    slow.reject(new Error("late"));
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(calls.fetch).toBe(2);
    pull.stop();
  });

  it("reads once for a key repeated while its request is in flight", async () => {
    const slow = deferred<unknown>();
    const { pull, applied, calls } = setupBy([() => slow.promise]);
    pull.message(key(1));
    pull.message(key(1));
    pull.message(key(1));
    expect(calls.fetch).toBe(1);
    slow.resolve({ v: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toEqual([{ v: 1 }]);
    pull.stop();
  });

  it("draws nothing more after a success: a repeat, or a new key with the same config", async () => {
    const { pull, applied, calls } = setupBy([ok({ v: 1 }), ok({ v: 1 })]);
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(0);
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(1);
    pull.message(key(2)); // a settings-only save: new key, same layout
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(2);
    expect(applied).toEqual([{ v: 1 }]);
    expect(calls.change).toBe(0);
    pull.stop();
  });

  it("does no work after stop, with a retry pending or a request running", async () => {
    const slow = deferred<unknown>();
    const a = setupBy([fail]);
    a.pull.message(key(1));
    await vi.advanceTimersByTimeAsync(0);
    a.pull.stop();
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(a.calls.fetch).toBe(1);
    const b = setupBy([() => slow.promise]);
    b.pull.message(key(1));
    b.pull.stop();
    slow.reject(new Error("late"));
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 2);
    expect(b.calls.fetch).toBe(1);
    expect(b.calls.settled).toBe(0);
  });

  it("backs off to a cap and never storms", async () => {
    const { pull, calls, times } = setupBy(Array.from({ length: 20 }, () => fail));
    const start = Date.now();
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 12);
    const gaps = times.slice(1, 8).map((t, i) => t - times[i]);
    expect(gaps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    const lastGap = times[times.length - 1] - times[times.length - 2];
    expect(lastGap).toBe(RETRY_MAX_MS);
    expect(calls.fetch).toBeLessThanOrEqual(2 + Math.ceil((RETRY_MAX_MS * 12) / RETRY_MAX_MS) + 4);
    expect(times[0]).toBe(start);
    pull.stop();
  });

  it("a new key cancels the old retry and starts the backoff over", async () => {
    const { pull, calls } = setupBy([fail, fail, ok({ v: 2 }), fail, ok({ v: 3 })]);
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS); // second failure, next wait 2 s
    expect(calls.fetch).toBe(2);
    pull.message(key(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(3);
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect(calls.fetch).toBe(3);
    pull.message(key(3)); // fails, retries after the base wait
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.fetch).toBe(4);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(calls.fetch).toBe(5);
    pull.stop();
  });

  it("retries the silent fallback read too", async () => {
    const { calls, applied } = setupBy([fail, ok({ v: 1 })]);
    await vi.advanceTimersByTimeAsync(STREAM_SILENT_MS + RETRY_BASE_MS);
    expect(calls.fetch).toBe(2);
    expect(applied).toEqual([{ v: 1 }]);
  });

  it("retries when apply throws, and applies the same config on the retry", async () => {
    let attempts = 0;
    const applied: unknown[] = [];
    const pull = startKioskPull<unknown>({
      fetchConfig: async () => ({ v: 1 }),
      resolve: async (p) => p,
      apply: (c) => {
        attempts++;
        if (attempts === 1) throw new Error("storage full");
        applied.push(c);
      },
      onChange: () => {},
      settled: () => {},
    });
    pull.message(key(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(applied).toEqual([]);
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS);
    expect(attempts).toBe(2);
    expect(applied).toEqual([{ v: 1 }]);
    pull.stop();
  });
});
