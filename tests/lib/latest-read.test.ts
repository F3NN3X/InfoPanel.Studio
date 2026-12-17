// A store's list while something on the page lacks what it holds (lib/latest-read.ts `needed`): asked for again until it can be read, at a
// falling rate, one request at a time, and by nobody once it is there or nobody needs it. The order of reads is tested with the packages.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_MAX_MS, fetchInTime, latestRead, READ_MAX_MS, RETRY_MAX_MS, RETRY_MS } from "@/lib/latest-read";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A list whose answer the test gives, and when it was asked for. */
function made(now: () => Promise<string[]>) {
  const asked: number[] = [];
  const start = Date.now();
  const store = latestRead<string[]>(
    () => {
      asked.push(Date.now() - start);
      return now();
    },
    [],
    (v) => v,
    (v) => v.includes("held"),
  );
  return { asked, store };
}

describe("a list something on the page needs", () => {
  it("is asked for again at a falling rate while it can't be read, and no more once it can", async () => {
    let answer: () => Promise<string[]> = () => Promise.reject(new Error("503"));
    const { asked, store } = made(() => answer());
    await store.get();
    const heard = vi.fn();
    store.subscribe(heard);
    const stops = [store.needed(), store.needed()];
    await vi.advanceTimersByTimeAsync(120_000);
    const gaps = asked.slice(1).map((t, k) => t - asked[k]);
    expect(gaps.slice(0, 5)).toEqual([RETRY_MS, 2 * RETRY_MS, 4 * RETRY_MS, RETRY_MAX_MS, RETRY_MAX_MS]);
    expect(Math.max(...gaps)).toBe(RETRY_MAX_MS);
    expect(heard, "nothing has changed").not.toHaveBeenCalled();

    answer = async () => ["a"];
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect([store.value(), store.unread(), heard.mock.calls.length]).toEqual([["a"], false, 1]);
    expect(vi.getTimerCount()).toBe(0);

    // the next outage starts at the short wait again
    answer = () => Promise.reject(new Error("503"));
    await store.refresh();
    const from = asked.length;
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(asked).toHaveLength(from + 1);
    for (const stop of stops) stop();
    expect(vi.getTimerCount(), "nobody needs it").toBe(0);
  });

  it("is asked for again while an entry can't be read, and not when it is whole or nobody needs it", async () => {
    let answer = ["held"];
    const { asked, store } = made(async () => answer);
    await store.get();
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
    expect(asked, "no one needs it").toHaveLength(1);
    const stop = store.needed();
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(asked).toHaveLength(2);
    answer = ["a"];
    await vi.advanceTimersByTimeAsync(2 * RETRY_MS);
    expect(asked).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(RETRY_MAX_MS * 4);
    expect(asked).toHaveLength(3);
    stop();
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for a read that is still out instead of asking beside it", async () => {
    const out: ((v: string[]) => void)[] = [];
    let fails = true;
    const { asked, store } = made(() => (fails ? Promise.reject(new Error("503")) : new Promise((r) => out.push(r))));
    await store.get();
    fails = false;
    const stop = store.needed();
    await vi.advanceTimersByTimeAsync(READ_MAX_MS);
    expect(asked).toHaveLength(2);
    out[0](["a"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.value()).toEqual(["a"]);
    stop();
  });

  it("gives a read that never ends up, says so, and asks again, one request at a time", async () => {
    const out: { answer: (v: string[]) => void; signal?: AbortSignal }[] = [];
    const store = latestRead<string[]>((signal) => new Promise((answer) => out.push({ answer, signal })), [], (v) => v);
    const first = store.poll();
    const timer = setInterval(() => void store.poll(), RETRY_MAX_MS);
    await vi.advanceTimersByTimeAsync(READ_MAX_MS - 1);
    expect([out.length, store.unread()]).toEqual([1, false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toEqual([]);
    expect([store.unread(), out[0].signal?.aborted]).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(4 * READ_MAX_MS);
    expect(out.length).toBeGreaterThan(3);
    expect(out.length).toBeLessThan(7);
    expect(out.filter((r) => !r.signal?.aborted).length, "requests still out").toBeLessThan(2);
    clearInterval(timer);
    // an answer that comes after all that changes nothing
    const now = store.refresh();
    out[0].answer(["late"]);
    await vi.advanceTimersByTimeAsync(0);
    expect([store.value(), store.unread()]).toEqual([[], true]);
    out.at(-1)!.answer(["a"]);
    expect(await now).toEqual(["a"]);
    expect(store.unread()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("calls who lacks a file of an entry after each good read at the same rate, though the list itself is whole", async () => {
    const { asked, store } = made(async () => ["a"]);
    await store.get();
    const again = vi.fn();
    const stop = store.needed(again);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect([asked.length, again.mock.calls.length]).toEqual([2, 1]);
    await vi.advanceTimersByTimeAsync(2 * RETRY_MS);
    expect(again).toHaveBeenCalledTimes(2);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("fetchInTime", () => {
  let signal: AbortSignal | undefined;
  /** A server whose answer starts after `ms`. */
  const answersAfter = (ms: number) =>
    vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
      signal = init.signal!;
      return new Promise((answer, no) => {
        signal!.addEventListener("abort", () => no(signal!.reason));
        setTimeout(() => answer(new Response("x")), ms);
      });
    });
  afterEach(() => vi.unstubAllGlobals());

  it("waits for a slow answer, and leaves its download alone", async () => {
    answersAfter(20_000);
    const asked = fetchInTime("/x", {});
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await asked).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * ANSWER_MAX_MS);
    expect(signal?.aborted).toBe(false);
  });

  it("gives up one whose answer doesn't start, or whose own signal says so", async () => {
    answersAfter(10 * ANSWER_MAX_MS);
    const hung = expect(fetchInTime("/x", {})).rejects.toThrow("No answer");
    await vi.advanceTimersByTimeAsync(ANSWER_MAX_MS);
    await hung;
    const newer = new AbortController();
    const dropped = expect(fetchInTime("/x", { signal: newer.signal })).rejects.toThrow();
    newer.abort();
    await dropped;
  });

  it("works in a browser without AbortSignal.any or AbortSignal.timeout, and leaves no timer or listener behind", async () => {
    const own = new AbortController();
    const [on, off] = [vi.spyOn(own.signal, "addEventListener"), vi.spyOn(own.signal, "removeEventListener")];
    const had = { any: AbortSignal.any, timeout: AbortSignal.timeout };
    Object.assign(AbortSignal, { any: undefined, timeout: undefined });
    try {
      answersAfter(1000);
      const asked = fetchInTime("/x", { signal: own.signal });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await (await asked).text()).toBe("x");
    } finally {
      Object.assign(AbortSignal, had);
    }
    expect(vi.getTimerCount()).toBe(0);
    expect(off.mock.calls.map(([type, heard]) => [type, heard])).toEqual(on.mock.calls.map(([type, heard]) => [type, heard]));
    own.abort();
    expect(signal?.aborted, "a later one is not this read's").toBe(false);
  });

  it("lets a started download take longer than the answer may, and ends one that never does", async () => {
    let last: (() => void) | undefined;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      const body = new ReadableStream({
        start(to) {
          init.signal!.addEventListener("abort", () => to.error(init.signal!.reason));
          to.enqueue(new Uint8Array([97]));
          last = () => to.close();
        },
      });
      return new Response(body, { status: 201, headers: { "X-Word": "kept" } });
    });
    const slow = fetchInTime("/x", {}).then(async (res) => [res.status, res.headers.get("X-Word"), await res.text()]);
    await vi.advanceTimersByTimeAsync(3 * ANSWER_MAX_MS);
    last!();
    expect(await slow).toEqual([201, "kept", "a"]);
    const stalled = expect(fetchInTime("/x", {}).then((res) => res.text())).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(READ_MAX_MS);
    await stalled;
    expect(vi.getTimerCount()).toBe(0);
  });
});
