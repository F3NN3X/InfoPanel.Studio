import type { Finding, Frame, Job } from "@/qa/engine";

/** A frame the runner checked, and what it found. */
export interface Checked {
  frame: Frame;
  findings: Finding[];
}

/**
 * Where a frame's result is kept: its key, and a zone's layout too (two templates can give a placement the same id, so a switch of layout
 * must never show the last one's pins). The Panel and page are the scope's and the key's.
 */
export const storeKey = (f: Pick<Frame, "key" | "layout">): string => (f.layout === undefined ? f.key : `${f.layout}|${f.key}`);

/**
 * What the runner told for one scope (a Panel, Look and data), by `storeKey`: the list's dots, the findings and `__qa2.findings()` read
 * it. A Check all tells hundreds of frames, so the page hears of them at most every `TELL_MS`.
 */
export interface FoundStore {
  set(frame: Frame, findings: Finding[]): void;
  /** Forgets the frames `match` names (a widget whose content changed), so they read as not checked until they are again. */
  drop(match: (frame: Frame) => boolean): void;
  /** The frames checked so far: the same map until the next change (`useSyncExternalStore` reads it). */
  get(): ReadonlyMap<string, Checked>;
  subscribe(fn: () => void): () => void;
}

export const TELL_MS = 50;

export function createFound(): FoundStore {
  let checked: ReadonlyMap<string, Checked> = new Map();
  const listeners = new Set<() => void>();
  let due: ReturnType<typeof setTimeout> | undefined;
  const tell = () => {
    if (due !== undefined) return;
    due = setTimeout(() => {
      due = undefined;
      for (const fn of listeners) fn();
    }, TELL_MS);
  };
  return {
    set(frame, findings) {
      checked = new Map(checked).set(storeKey(frame), { frame, findings });
      tell();
    },
    drop(match) {
      const kept = [...checked].filter(([, c]) => !match(c.frame));
      if (kept.length === checked.size) return;
      checked = new Map(kept);
      tell();
    },
    get: () => checked,
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
}

export interface JobProgress {
  done: number;
  total: number;
}

/**
 * The one Check all job, owned by the scope that started it (its runner). A new scope drops the old job at once, so its progress and its
 * end never reach the new one; asking again while it runs joins it.
 */
export interface JobSlot {
  /** Runs `job` for `owner` (its progress starts at 0 of `total`), or joins the one `owner` runs; true once every frame was checked. */
  start(owner: unknown, start: () => Job, total: number): Promise<boolean>;
  progress(owner: unknown, done: number, total: number): void;
  /** Cancels the job, whoever owns it. */
  cancel(): void;
  /** The job's progress, if `owner` runs one. */
  state(owner: unknown): JobProgress | null;
}

export function createJobSlot(changed: () => void): JobSlot {
  let current: { owner: unknown; done: Promise<boolean>; cancel: () => void; progress: JobProgress } | null = null;
  const drop = () => {
    current?.cancel();
    current = null;
    changed();
  };
  return {
    start(owner, start, total) {
      const running = current;
      if (running && running.owner === owner) return running.done;
      if (running) drop();
      const job = start();
      const entry = { owner, done: job.done, cancel: job.cancel, progress: { done: 0, total } };
      entry.done = job.done.finally(() => {
        if (current !== entry) return;
        current = null;
        changed();
      });
      current = entry;
      changed();
      return entry.done;
    },
    progress(owner, done, total) {
      const running = current;
      if (!running || running.owner !== owner) return;
      running.progress = { done, total };
      changed();
    },
    cancel: () => current && drop(),
    state: (owner) => {
      const running = current;
      return running && running.owner === owner ? running.progress : null;
    },
  };
}

/** Whether the page can check yet (what the caller sets it by: the Panel, the Look, the saved screens, the server's widgets), and a wait for it that gives up after `ms`. */
export interface ReadyGate {
  set(ready: boolean): void;
  wait(ms: number): Promise<void>;
}

export function createReadyGate(): ReadyGate {
  let ready = false;
  const waiting = new Set<() => void>();
  return {
    set(next) {
      ready = next;
      if (!ready) return;
      for (const fn of waiting) fn();
      waiting.clear();
    },
    wait: (ms) =>
      ready
        ? Promise.resolve()
        : new Promise((resolve, reject) => {
            const go = () => {
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(() => {
              waiting.delete(go);
              reject(new Error(`not ready after ${ms} ms: the Panel, the Look, the saved screens or the server's widgets have not loaded`));
            }, ms);
            waiting.add(go);
          }),
  };
}
