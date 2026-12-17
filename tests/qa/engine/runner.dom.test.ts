// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheKey, createCache } from "@/qa/engine/cache";
import { DEFAULT_CHECKS, type Check, type RunScope } from "@/qa/engine/checks";
import type { Finding } from "@/qa/engine/findings";
import type { Frame } from "@/qa/engine/frames";
import { DEFAULT_PANEL } from "@/qa/engine/panel";
import { CHECK_ALL_AT_ONCE, createRunner, type RunnerEvent } from "@/qa/engine/runner";
import { BATCH_MS, CODE_MS, FONTS_MS, MOTION_MS, SETTLE_MS } from "@/qa/engine/settle";
import { lazyWidget } from "@/widgets/lazy-widget";

const scope: RunScope = { look: "", variant: "", data: "fixtures", build: "test" };
const frameOf = (key: string, patch: Partial<Frame> = {}): Frame => ({
  key,
  widget: key.split("@")[0],
  canvas: "sizes",
  span: { cols: 2, rows: 1 },
  px: { w: 158, h: 87 },
  cell: { w: 73, h: 87 },
  panel: DEFAULT_PANEL,
  below: false,
  ...patch,
});
const boxOf = () => document.body.appendChild(document.createElement("div"));

/** A check that finds one note-like finding per box and records what it saw, with a prepare that records each batch. */
function spyCheck(throwsOn = "") {
  const batches: HTMLElement[][] = [];
  const seen: string[] = [];
  const check: Check = Object.assign(
    (_box: HTMLElement, { frame }: { frame: Frame }): Finding[] => {
      if (frame.key === throwsOn) throw new Error(`broken ${frame.key}`);
      seen.push(frame.key);
      return [{ id: `x-${frame.key}`, kind: "overflow", severity: "error", widget: frame.widget, frameKey: frame.key, title: "t" }];
    },
    {
      prepare: (boxes: HTMLElement[]) => {
        batches.push(boxes);
        return () => {};
      },
    }
  );
  return { check, batches, seen };
}

function setup(throwsOn = "") {
  const spy = spyCheck(throwsOn);
  const cache = createCache<Finding[]>();
  const runner = createRunner({ checks: [spy.check], cache, scope });
  const events: RunnerEvent[] = [];
  runner.subscribe((e) => events.push(e));
  return { ...spy, cache, runner, events };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("qa engine runner", () => {
  it("checks a frame once it has settled, not before", async () => {
    const { runner, seen } = setup();
    const q = runner.enqueue(frameOf("A@2x1"), boxOf());
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(["A@2x1"]);
    expect((await q.done)?.[0].frameKey).toBe("A@2x1");
  });

  it("counts the settle from when the widget's code is in, so an empty zone is not read as the widget", async () => {
    let land!: (m: { default: () => null }) => void;
    const Slow = lazyWidget(() => new Promise<{ default: () => null }>((r) => (land = r)));
    void Slow.preload();
    const { runner, seen } = setup();
    runner.enqueue(frameOf("A@2x1"), boxOf());
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(seen).toEqual([]);
    land({ default: () => null });
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual(["A@2x1"]);
  });

  it("reads a frame whose widget's code never comes after a while, and says so; a code file that fails holds nothing up", async () => {
    const Failed = lazyWidget(() => Promise.reject(new Error("gone")));
    await Failed.preload().catch(() => {});
    let land!: (m: { default: () => null }) => void;
    void lazyWidget(() => new Promise<{ default: () => null }>((r) => (land = r))).preload();
    const { runner } = setup();
    const q = runner.enqueue(frameOf("A@2x1"), boxOf());
    await vi.advanceTimersByTimeAsync(CODE_MS + SETTLE_MS);
    expect((await q.done)?.map((x) => x.kind)).toEqual(["overflow", "unsettled"]);
    land({ default: () => null });
    await vi.advanceTimersByTimeAsync(0);
  });

  it("waits for a font face still loading when the frame has settled, so it is not read in a fallback's metrics", async () => {
    let land!: () => void;
    const ready = new Promise<void>((r) => (land = r));
    Object.defineProperty(document, "fonts", { value: { ready }, configurable: true });
    try {
      const { runner, seen } = setup();
      runner.enqueue(frameOf("A@2x1"), boxOf());
      await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
      expect(seen).toEqual([]);
      land();
      await vi.advanceTimersByTimeAsync(BATCH_MS);
      expect(seen).toEqual(["A@2x1"]);
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  it("waits for a pack's motion running in the frame to stop, so it is read at rest", async () => {
    const { runner, seen } = setup();
    const box = boxOf();
    const glitch = box.appendChild(document.createElement("span"));
    glitch.setAttribute("data-mo-glitch", "");
    runner.enqueue(frameOf("A@2x1"), box);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(seen).toEqual([]);
    glitch.removeAttribute("data-mo-glitch");
    await vi.advanceTimersByTimeAsync(50 + BATCH_MS);
    expect(seen).toEqual(["A@2x1"]);
  });

  it("waits for a card's arrival to finish, read off its animations as its attribute stays, and not for a pack's endless pulse in it", async () => {
    const { runner, seen } = setup();
    const body = boxOf().appendChild(document.createElement("div"));
    body.setAttribute("data-mo-arrive", "clip");
    const lamp = body.appendChild(document.createElement("span"));
    const pulse = { animationName: "pack-lamp", effect: { target: lamp } };
    let arriving = true;
    // happy-dom runs no CSS animations: the ones the browser would list
    Object.assign(body, { getAnimations: () => [...(arriving ? [{ animationName: "app-mo-clip", effect: { target: body } }] : []), pulse] });
    runner.enqueue(frameOf("A@2x1"), body.parentElement as HTMLElement);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(seen).toEqual([]);
    arriving = false;
    await vi.advanceTimersByTimeAsync(50 + BATCH_MS);
    expect(seen).toEqual(["A@2x1"]);
  });

  it("reads a frame whose fonts never load after the cap, with a finding that says so, so the job is never held up", async () => {
    Object.defineProperty(document, "fonts", { value: { ready: new Promise<void>(() => {}) }, configurable: true });
    try {
      const { runner, seen } = setup();
      const q = runner.enqueue(frameOf("A@2x1"), boxOf());
      await vi.advanceTimersByTimeAsync(SETTLE_MS - BATCH_MS + FONTS_MS - 1);
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(1 + BATCH_MS);
      expect(seen).toEqual(["A@2x1"]);
      const found = await q.done;
      expect(found?.map((f) => f.title)).toEqual(["t", "Read before it settled"]);
      expect(found?.[1]).toMatchObject({ kind: "unsettled", severity: "info", detail: "a font face still loading after 5 s" });
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  it("reads a frame whose motion never stops after the cap even with Date fixed (as the tools fix it), with a finding that says so", async () => {
    vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const { runner, seen } = setup();
      const box = boxOf();
      box.appendChild(document.createElement("span")).setAttribute("data-mo-glitch", "");
      const q = runner.enqueue(frameOf("A@2x1"), box);
      await vi.advanceTimersByTimeAsync(SETTLE_MS - BATCH_MS + MOTION_MS - 50);
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(50 + BATCH_MS);
      expect(seen).toEqual(["A@2x1"]);
      expect((await q.done)?.[1]).toMatchObject({ title: "Read before it settled", detail: "a pack's motion still running after 10 s" });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps no frame read before it settled in the cache, so it is checked again when it is drawn again", async () => {
    const { runner, seen, cache, events } = setup();
    const box = boxOf();
    const glitch = box.appendChild(document.createElement("span"));
    glitch.setAttribute("data-mo-glitch", "");
    const frame = frameOf("A@2x1");
    const first = runner.enqueue(frame, box);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + MOTION_MS);
    expect((await first.done)?.map((f) => f.kind)).toEqual(["overflow", "unsettled"]);
    expect(cache.get(cacheKey(frame, scope))).toBeUndefined();
    glitch.removeAttribute("data-mo-glitch");
    const again = runner.enqueue(frame, box);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toEqual(["A@2x1", "A@2x1"]);
    expect((await again.done)?.map((f) => f.kind)).toEqual(["overflow"]);
    expect(cache.get(cacheKey(frame, scope))).toHaveLength(1);
    expect(events.filter((e) => e.type === "frame-done").map((e) => e.type === "frame-done" && e.cached)).toEqual([false, false]);
  });

  it("tells a frame whose box cannot be read while it settles as a frame-error, and is done with it", async () => {
    const { runner, events } = setup();
    const q = runner.enqueue(frameOf("A@2x1"), () => {
      throw new Error("gone");
    });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await q.done).toBeUndefined();
    expect(events.map((e) => e.type)).toEqual(["frame-error"]);
  });

  it("stops waiting on a dropped frame's motion", async () => {
    const { runner, seen } = setup();
    const box = boxOf();
    box.appendChild(document.createElement("span")).setAttribute("data-mo-glitch", "");
    const q = runner.enqueue(frameOf("A@2x1"), box);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    q.cancel();
    await vi.advanceTimersByTimeAsync(50);
    expect(vi.getTimerCount()).toBe(0);
    expect(seen).toEqual([]);
  });

  it("checks the frames that settle together in one batch, prepared once", async () => {
    const { runner, seen, batches } = setup();
    const boxes = [boxOf(), boxOf(), boxOf()];
    runner.enqueue(frameOf("A@1x1"), boxes[0]);
    await vi.advanceTimersByTimeAsync(BATCH_MS / 2);
    runner.enqueue(frameOf("B@1x1"), boxes[1]);
    runner.enqueue(frameOf("C@1x1"), () => boxes[2]);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toEqual(["A@1x1", "B@1x1", "C@1x1"]);
    expect(batches).toEqual([boxes]);
  });

  it("stores what it found, tells frame-done, and answers a second ask from the cache", async () => {
    const { runner, seen, events, cache } = setup();
    const frame = frameOf("A@2x1");
    runner.enqueue(frame, boxOf());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(cache.get(cacheKey(frame, scope))).toHaveLength(1);
    expect(events).toEqual([{ type: "frame-done", frame, findings: [expect.objectContaining({ frameKey: "A@2x1" })], cached: false }]);
    const again = runner.enqueue(frame, boxOf());
    expect(await again.done).toHaveLength(1);
    expect(seen).toEqual(["A@2x1"]);
    expect(events[1]).toMatchObject({ type: "frame-done", cached: true });
  });

  it("checks a frame again under another scope (a Look) sharing the cache", async () => {
    const spy = spyCheck();
    const cache = createCache<Finding[]>();
    const frame = frameOf("A@2x1");
    createRunner({ checks: [spy.check], cache, scope }).enqueue(frame, boxOf());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    createRunner({ checks: [spy.check], cache, scope: { ...scope, look: "cyberspec" } }).enqueue(frame, boxOf());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(spy.seen).toEqual(["A@2x1", "A@2x1"]);
    expect(cache.size).toBe(2);
  });

  it("drops a cancelled frame before and after it has settled", async () => {
    const { runner, seen } = setup();
    const early = runner.enqueue(frameOf("A@1x1"), boxOf());
    early.cancel();
    expect(await early.done).toBeUndefined();
    const late = runner.enqueue(frameOf("B@1x1"), boxOf());
    await vi.advanceTimersByTimeAsync(SETTLE_MS - BATCH_MS);
    late.cancel();
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    expect(await late.done).toBeUndefined();
    expect(seen).toEqual([]);
  });

  it("finds nothing for a box that is gone when the batch runs", async () => {
    const { runner, seen } = setup();
    const q = runner.enqueue(frameOf("A@1x1"), () => null);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await q.done).toBeUndefined();
    expect(seen).toEqual([]);
  });

  it("runs a box now with run, as a batch of one", () => {
    const { runner, batches, cache } = setup();
    const box = boxOf();
    expect(runner.run(frameOf("A@1x1"), box)).toHaveLength(1);
    expect(batches).toEqual([[box]]);
    expect(cache.size).toBe(1);
  });
});

describe("qa engine runner: in flight", () => {
  it("checks a frame asked twice before it settles once, and both asks get the result", async () => {
    const { runner, seen, events } = setup();
    const frame = frameOf("A@2x1");
    const box = boxOf();
    const first = runner.enqueue(frame, box);
    await vi.advanceTimersByTimeAsync(SETTLE_MS / 2);
    const second = runner.enqueue(frame, box);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toEqual(["A@2x1"]);
    expect(events.filter((e) => e.type === "frame-done")).toHaveLength(1);
    expect(await second.done).toEqual(await first.done);
  });

  it("keeps the work while one asker is left, and drops it once all have cancelled", async () => {
    const { runner, seen } = setup();
    const frame = frameOf("A@2x1");
    const a = runner.enqueue(frame, boxOf());
    const b = runner.enqueue(frame, boxOf());
    a.cancel();
    expect(await a.done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toEqual(["A@2x1"]);
    expect(await b.done).toHaveLength(1);
    const c = runner.enqueue(frameOf("B@2x1"), boxOf());
    const d = runner.enqueue(frameOf("B@2x1"), boxOf());
    c.cancel();
    d.cancel();
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toEqual(["A@2x1"]);
    expect(await d.done).toBeUndefined();
  });

  it("tells a check that throws as frame-error and still checks the rest of its batch", async () => {
    const { runner, seen, events } = setup("B@1x1");
    const qs = ["A@1x1", "B@1x1", "C@1x1"].map((k) => runner.enqueue(frameOf(k), boxOf()));
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toEqual(["A@1x1", "C@1x1"]);
    expect(await Promise.all(qs.map((q) => q.done))).toEqual([expect.any(Array), undefined, expect.any(Array)]);
    expect(events.filter((e) => e.type === "frame-error")).toEqual([{ type: "frame-error", frame: frameOf("B@1x1"), error: new Error("broken B@1x1") }]);
  });
});

describe("qa engine runner: check all", () => {
  it("mounts and checks every drawn frame with progress, and unmounts each", async () => {
    const { runner, seen, events } = setup();
    const frames = [frameOf("A@2x1"), frameOf("A@1x1", { below: true }), frameOf("B@zone:x", { canvas: "screen", placeholder: true }), frameOf("C@2x1")];
    const unmounted: string[] = [];
    const job = runner.checkAll(frames, (f) => ({ box: boxOf(), unmount: () => unmounted.push(f.key) }));
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await job.done).toBe(true);
    expect(seen).toEqual(["A@2x1", "C@2x1"]);
    expect(unmounted).toEqual(["A@2x1", "C@2x1"]);
    expect(events.filter((e) => e.type === "progress")).toEqual([
      { type: "progress", done: 0, total: 2 },
      { type: "progress", done: 1, total: 2 },
      { type: "progress", done: 2, total: 2 },
    ]);
  });

  it("takes a chunk at a time and mounts nothing it has cached", async () => {
    const { runner, seen, cache } = setup();
    const frames = Array.from({ length: CHECK_ALL_AT_ONCE + 2 }, (_, i) => frameOf(`W${i}@1x1`));
    cache.set(cacheKey(frames[0], scope), []);
    const mount = vi.fn(async () => ({ box: boxOf() }));
    const job = runner.checkAll(frames, mount);
    await vi.advanceTimersByTimeAsync(0);
    expect(mount).toHaveBeenCalledTimes(CHECK_ALL_AT_ONCE - 1);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(mount).toHaveBeenCalledTimes(CHECK_ALL_AT_ONCE + 1);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await job.done).toBe(true);
    expect(seen).toHaveLength(CHECK_ALL_AT_ONCE + 1);
  });

  it("stops when cancelled before a batch has run: no frame checked, the next chunk never mounted", async () => {
    const { runner, seen, events } = setup();
    const frames = Array.from({ length: CHECK_ALL_AT_ONCE * 2 }, (_, i) => frameOf(`W${i}@1x1`));
    let up = 0;
    const mount = vi.fn(() => (up++, { box: boxOf(), unmount: () => up-- }));
    const job = runner.checkAll(frames, mount);
    await vi.advanceTimersByTimeAsync(SETTLE_MS / 2);
    job.cancel();
    expect(await job.done).toBe(false);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    expect(mount).toHaveBeenCalledTimes(CHECK_ALL_AT_ONCE);
    expect(up).toBe(0);
    expect(seen).toEqual([]);
    expect(events.filter((e) => e.type === "progress")).toEqual([{ type: "progress", done: 0, total: frames.length }]);
  });

  it("stops when cancelled after the first chunk: that chunk checked, the second dropped, the third never mounted", async () => {
    const { runner, seen, events } = setup();
    const frames = Array.from({ length: CHECK_ALL_AT_ONCE * 3 }, (_, i) => frameOf(`W${i}@1x1`));
    let up = 0;
    const mount = vi.fn(() => (up++, { box: boxOf(), unmount: () => up-- }));
    const job = runner.checkAll(frames, mount);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(seen).toHaveLength(CHECK_ALL_AT_ONCE);
    expect(mount).toHaveBeenCalledTimes(CHECK_ALL_AT_ONCE * 2);
    job.cancel();
    expect(await job.done).toBe(false);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    expect(mount).toHaveBeenCalledTimes(CHECK_ALL_AT_ONCE * 2);
    expect(seen).toHaveLength(CHECK_ALL_AT_ONCE);
    expect(up).toBe(0);
    const progress = events.filter((e) => e.type === "progress");
    expect(progress.at(-1)).toEqual({ type: "progress", done: CHECK_ALL_AT_ONCE, total: frames.length });
  });

  it("counts a frame whose check throws as done, tells it, and finishes the job", async () => {
    const { runner, seen, events } = setup("B@1x1");
    const unmounted: string[] = [];
    const job = runner.checkAll(["A@1x1", "B@1x1", "C@1x1"].map((k) => frameOf(k)), (f) => ({ box: boxOf(), unmount: () => unmounted.push(f.key) }));
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await job.done).toBe(true);
    expect(seen).toEqual(["A@1x1", "C@1x1"]);
    expect(unmounted.sort()).toEqual(["A@1x1", "B@1x1", "C@1x1"]);
    expect(events.filter((e) => e.type === "frame-error").map((e) => e.type === "frame-error" && e.frame.key)).toEqual(["B@1x1"]);
    expect(events.filter((e) => e.type === "progress").at(-1)).toEqual({ type: "progress", done: 3, total: 3 });
  });

  it("counts a frame whose mount fails as done, tells it, and goes on to the next chunk", async () => {
    const { runner, seen, events } = setup();
    const frames = Array.from({ length: CHECK_ALL_AT_ONCE + 1 }, (_, i) => frameOf(`W${i}@1x1`));
    const job = runner.checkAll(frames, async (f) => {
      if (f.key === "W1@1x1") throw new Error("no mount");
      return { box: boxOf() };
    });
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(await job.done).toBe(true);
    expect(seen).toHaveLength(CHECK_ALL_AT_ONCE);
    expect(seen).not.toContain("W1@1x1");
    expect(seen).toContain(`W${CHECK_ALL_AT_ONCE}@1x1`);
    expect(events.filter((e) => e.type === "frame-error")).toEqual([{ type: "frame-error", frame: frames[1], error: new Error("no mount") }]);
    expect(events.filter((e) => e.type === "progress").at(-1)).toEqual({ type: "progress", done: frames.length, total: frames.length });
  });
});

describe("qa engine default checks", () => {
  it("reads an empty state from a real box, and no theme flags without a Look", () => {
    const runner = createRunner({ checks: DEFAULT_CHECKS, cache: createCache(), scope });
    const box = boxOf();
    box.innerHTML = '<div data-wp-empty="">No data yet</div>';
    const found = runner.run(frameOf("A@2x1"), box);
    expect(found.filter((f) => f.kind === "empty")).toEqual([expect.objectContaining({ detail: "No data yet", frameKey: "A@2x1" })]);
    expect(found.some((f) => f.kind === "flag")).toBe(false);
  });
});
