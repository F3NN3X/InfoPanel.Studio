/**
 * The runner: checks frames once they settle, in batches, and keeps what they found in the cache. It needs a DOM but no React: the
 * page hands it a frame and its zone box; a CLI or a test does the same. `checkAll` mounts and checks a list of frames as a
 * background job, a chunk at a time, with progress, and stops when cancelled. A frame whose check throws or whose mount fails is told
 * as a `frame-error` and counts as done, so one bad frame never holds up its batch or the job.
 */
import { cacheKey, type Cache } from "./cache";
import { DEFAULT_CHECKS, prepareAll, runChecks, type Check, type RunScope } from "./checks";
import { unsettledFindings, type Finding } from "./findings";
import type { Frame } from "./frames";
import { widgetsLoaded } from "@/widgets/lazy-widget";
import { BATCH_MS, CODE_MS, createBatcher, FONTS_MS, fontsReady, MOTION_MS, motionQuiet, SETTLE_MS, within } from "./settle";

export type RunnerEvent =
  | { type: "frame-done"; frame: Frame; findings: Finding[]; cached: boolean }
  | { type: "frame-error"; frame: Frame; error: unknown }
  | { type: "progress"; done: number; total: number };

/** A frame drawn for `checkAll`: its zone box, and how to take it down once it is checked. */
export interface Mounted {
  box: HTMLElement;
  unmount?: () => void;
}

export interface Queued {
  /** What the checks found; undefined when it was cancelled, its box was gone or a check threw (told as `frame-error`). */
  done: Promise<Finding[] | undefined>;
  cancel(): void;
}

export interface Job {
  /** True once every frame was checked or failed (`frame-error`); false when it was cancelled. */
  done: Promise<boolean>;
  cancel(): void;
}

export interface Runner {
  /**
   * Checks the frame once its widget's code is in and its box has settled (`SETTLE_MS`), in a batch with the others settling then; a cached frame at once. A frame
   * already queued (the same cache key) is not checked twice: the second ask shares the first's result, and the work is dropped only
   * once every asker has cancelled.
   */
  enqueue(frame: Frame, box: HTMLElement | (() => HTMLElement | null)): Queued;
  /** Checks the frame's box now, as a batch of one, and caches it. */
  run(frame: Frame, box: HTMLElement): Finding[];
  /** Mounts and checks every frame that is drawn (not under its minimum, not a placeholder), `CHECK_ALL_AT_ONCE` at a time. */
  checkAll(frames: readonly Frame[], mount: (frame: Frame) => Mounted | Promise<Mounted>): Job;
  subscribe(fn: (e: RunnerEvent) => void): () => void;
}

export interface RunnerOptions {
  /** Unset: `DEFAULT_CHECKS`. */
  checks?: readonly Check[];
  cache: Cache<Finding[]>;
  scope: RunScope;
}

/** How many frames `checkAll` has mounted at once: enough to fill a batch, few enough not to draw a whole page. */
export const CHECK_ALL_AT_ONCE = 12;

export function createRunner({ checks = DEFAULT_CHECKS, cache, scope }: RunnerOptions): Runner {
  const listeners = new Set<(e: RunnerEvent) => void>();
  const emit = (e: RunnerEvent) => {
    for (const fn of listeners) fn(e);
  };
  const batcher = createBatcher(() => (boxes) => {
    try {
      return prepareAll(checks, boxes, scope);
    } catch {
      // the checks read for themselves unprepared (`cardPalette` reads a card it was not given): slower, the same result
      return () => {};
    }
  });

  /** The checks on a box whose batch is prepared; stored and told. A frame read before it settled (`also`) is not stored: drawn again, it is checked again. */
  const check = (frame: Frame, box: HTMLElement, also: readonly Finding[] = []): Finding[] => {
    const findings = [...runChecks(checks, box, { ...scope, frame }), ...also];
    if (!also.length) cache.set(cacheKey(frame, scope), findings);
    emit({ type: "frame-done", frame, findings, cached: false });
    return findings;
  };

  const run = (frame: Frame, box: HTMLElement): Finding[] => {
    const undo = prepareAll(checks, [box], scope);
    try {
      return check(frame, box);
    } finally {
      undo();
    }
  };

  /** The work queued for a cache key, until it is done or dropped, and how many asks hold it. */
  const inFlight = new Map<string, { done: Promise<Finding[] | undefined>; holders: number; drop: () => void }>();

  /** The settle and batch of one frame; done with what it found, or undefined (dropped, box gone, a check threw). */
  const queue = (key: string, frame: Frame, read: () => HTMLElement | null) => {
    let resolve!: (f: Finding[] | undefined) => void;
    const done = new Promise<Finding[] | undefined>((r) => (resolve = r));
    let unqueue: (() => void) | undefined;
    let dropped = false;
    // settled, then the faces still loading (a pack's font, first used by this frame; slow on a loaded machine) have landed and no pack
    // motion runs in it: a frame read in a fallback face's metrics, or mid-glitch, would report what the kiosk draws at rest never does.
    // Each wait is capped; a frame past a cap is read as it is, with a finding that says so, so no frame holds its job up for good
    const settled = async (code: boolean) => {
      let fonts: boolean;
      let still: boolean;
      try {
        fonts = await fontsReady();
        still = await motionQuiet(read, { stop: () => dropped });
      } catch (error) {
        if (dropped) return;
        inFlight.delete(key);
        emit({ type: "frame-error", frame, error });
        return resolve(undefined);
      }
      if (dropped) return;
      const waits = [...(code ? [] : [`a widget's code still loading after ${CODE_MS / 1000} s`]), ...(fonts ? [] : [`a font face still loading after ${FONTS_MS / 1000} s`]), ...(still ? [] : [`a pack's motion still running after ${MOTION_MS / 1000} s`])];
      unqueue = batcher.whenSettled(read, () => {
        inFlight.delete(key);
        const el = read();
        if (!el) return resolve(undefined);
        try {
          resolve(check(frame, el, unsettledFindings(frame, waits)));
        } catch (error) {
          emit({ type: "frame-error", frame, error });
          resolve(undefined);
        }
      });
    };
    // the settle counts from when the widget is there: its code comes as a file of its own, which can take longer than the settle on a
    // slow machine, and until then its zone draws nothing
    let settle: ReturnType<typeof setTimeout> | undefined;
    const begin = (code: boolean) => {
      if (!dropped) settle = setTimeout(() => void settled(code), SETTLE_MS - BATCH_MS);
    };
    const coming = widgetsLoaded();
    if (coming) void within(coming, CODE_MS).then(begin);
    else begin(true);
    const work = {
      done,
      holders: 0,
      drop: () => {
        dropped = true;
        inFlight.delete(key);
        clearTimeout(settle);
        unqueue?.();
        resolve(undefined);
      },
    };
    inFlight.set(key, work);
    return work;
  };

  const enqueue = (frame: Frame, box: HTMLElement | (() => HTMLElement | null)): Queued => {
    const key = cacheKey(frame, scope);
    const hit = cache.get(key);
    if (hit) {
      emit({ type: "frame-done", frame, findings: hit, cached: true });
      return { done: Promise.resolve(hit), cancel: () => {} };
    }
    const work = inFlight.get(key) ?? queue(key, frame, typeof box === "function" ? box : () => box);
    work.holders++;
    let leave!: () => void;
    const left = new Promise<undefined>((r) => (leave = () => r(undefined)));
    let cancelled = false;
    return {
      done: Promise.race([work.done, left]),
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        leave();
        if (--work.holders === 0) work.drop();
      },
    };
  };

  const checkAll = (frames: readonly Frame[], mount: (frame: Frame) => Mounted | Promise<Mounted>): Job => {
    const todo = frames.filter((f) => !f.below && !f.placeholder);
    const running = new Set<Queued>();
    let cancelled = false;
    let finished = 0;
    const one = async (frame: Frame) => {
      let m: Mounted | undefined;
      try {
        if (cache.has(cacheKey(frame, scope))) {
          await enqueue(frame, () => null).done;
        } else {
          m = await mount(frame);
          if (cancelled) return;
          const q = enqueue(frame, m.box);
          running.add(q);
          await q.done;
          running.delete(q);
        }
      } catch (error) {
        if (!cancelled) emit({ type: "frame-error", frame, error });
      } finally {
        m?.unmount?.();
      }
      if (!cancelled) emit({ type: "progress", done: ++finished, total: todo.length });
    };
    const done = (async () => {
      emit({ type: "progress", done: 0, total: todo.length });
      for (let i = 0; i < todo.length && !cancelled; i += CHECK_ALL_AT_ONCE) await Promise.all(todo.slice(i, i + CHECK_ALL_AT_ONCE).map(one));
      return !cancelled;
    })();
    return {
      done,
      cancel: () => {
        cancelled = true;
        for (const q of running) q.cancel();
      },
    };
  };

  return {
    enqueue,
    run,
    checkAll,
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
}
