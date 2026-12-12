import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PANEL, planSizes, type Job } from "@/qa/engine";
import { createFound, createJobSlot, createReadyGate, storeKey, TELL_MS } from "@/qa/page/store";

/** A Check all job that ends when told. */
function fakeJob() {
  let end!: (all: boolean) => void;
  const job: Job & { end: (all: boolean) => void; cancelled: boolean } = {
    done: new Promise<boolean>((r) => (end = r)),
    cancel: vi.fn(() => {
      job.cancelled = true;
      end(false);
    }),
    end: (all) => end(all),
    cancelled: false,
  };
  return job;
}

describe("qa page found store", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps each frame's findings, a new map per change, and tells once per burst", () => {
    const store = createFound();
    const heard = vi.fn();
    store.subscribe(heard);
    const [a, b] = planSizes({ id: "W" }, DEFAULT_PANEL, [[1, 1], [2, 1]]);
    const before = store.get();
    store.set(a, []);
    store.set(b, []);
    expect(store.get()).not.toBe(before);
    expect([...store.get().keys()]).toEqual(["W@1x1", "W@2x1"]);
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TELL_MS);
    expect(heard).toHaveBeenCalledTimes(1);
    const same = store.get();
    expect(store.get()).toBe(same);
  });

  it("keeps a zone by its layout too, so two layouts' zones with one placement id never share a result", () => {
    const [f] = planSizes({ id: "Cpu" }, DEFAULT_PANEL, [[2, 1]]);
    const zone = { ...f, key: "Cpu@zone:Cpu-1-1", canvas: "screen" as const };
    const store = createFound();
    store.set({ ...zone, layout: "cores" }, []);
    expect(store.get().has(storeKey({ ...zone, layout: "cores" }))).toBe(true);
    expect(store.get().has(storeKey({ ...zone, layout: "streaming" }))).toBe(false);
  });

  it("forgets only the frames it is told to, and keeps its map when none match", () => {
    const store = createFound();
    const [pkg] = planSizes({ id: "plugin.me.test" }, DEFAULT_PANEL, [[2, 1]]);
    const [cpu] = planSizes({ id: "Cpu" }, DEFAULT_PANEL, [[2, 1]]);
    store.set(pkg, []);
    store.set(cpu, []);
    const before = store.get();
    store.drop((f) => f.widget === "Clock");
    expect(store.get()).toBe(before);
    store.drop((f) => f.widget === "plugin.me.test");
    expect([...store.get().keys()]).toEqual([storeKey(cpu)]);
  });
});

describe("qa page Check all job", () => {
  it("starts at 0 of its frames, follows its progress and ends as its own", async () => {
    const changed = vi.fn();
    const slot = createJobSlot(changed);
    const job = fakeJob();
    const done = slot.start("scope-a", () => job, 12);
    expect(slot.state("scope-a")).toEqual({ done: 0, total: 12 });
    slot.progress("scope-a", 5, 12);
    expect(slot.state("scope-a")).toEqual({ done: 5, total: 12 });
    expect(slot.start("scope-a", () => fakeJob(), 12)).toBe(done);
    job.end(true);
    expect(await done).toBe(true);
    expect(slot.state("scope-a")).toBeNull();
  });

  it("drops the old scope's job at once: its progress and its end never reach the new one", async () => {
    const slot = createJobSlot(() => {});
    const old = fakeJob();
    const oldDone = slot.start("scope-a", () => old, 10);
    expect(slot.state("scope-b")).toBeNull();
    const next = fakeJob();
    slot.start("scope-b", () => next, 4);
    expect(old.cancelled).toBe(true);
    slot.progress("scope-a", 9, 10);
    expect(slot.state("scope-b")).toEqual({ done: 0, total: 4 });
    expect(await oldDone).toBe(false);
    expect(slot.state("scope-b")).toEqual({ done: 0, total: 4 });
    slot.cancel();
    expect(next.cancelled).toBe(true);
    expect(slot.state("scope-b")).toBeNull();
  });
});

describe("qa page ready gate", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for the page to be ready, and says so when it never is", async () => {
    const gate = createReadyGate();
    const waited = gate.wait(1000);
    gate.set(true);
    await expect(waited).resolves.toBeUndefined();
    await expect(gate.wait(1000)).resolves.toBeUndefined();
    gate.set(false);
    const never = gate.wait(1000);
    vi.advanceTimersByTime(1000);
    await expect(never).rejects.toThrow(/not ready/);
  });
});
