// The page's side of scripted widgets: one worker for every scripted widget on the page (worker.ts), loaded on first use. Each
// placement mounts, sends its readings and box, and subscribes to its tree. Steps are batched per widget kind and flushed once
// per microtask, so a sensor message that reaches forty placements costs one message to the worker and one back. Only the
// readings that changed since a placement's last step are sent.
import type { Answer, Box, FromWorker, Op, ToWorker } from "./protocol";
import { checkTree, type Tree } from "./schema";

/** What a placement shows: nothing yet, its checked tree, or why it can't run. */
export type Shown = { state: "loading" } | { state: "tree"; tree: Tree } | { state: "fault"; message: string };

type Settings = Record<string, string | number | boolean>;

interface Placement {
  kind: string;
  shown: Shown;
  listeners: Set<() => void>;
  sent: Record<string, string>;
  box?: Box;
}

interface Kind {
  ready: boolean;
  fault?: string;
  queue: Op[];
  seq: number;
  /** The guest's time per batch, last few (the budget readout and the bench). */
  ms: number[];
}

class ScriptedHost {
  private worker: Worker | undefined;
  private readonly kinds = new Map<string, Kind>();
  private readonly placements = new Map<string, Placement>();
  private flushQueued = false;
  private nextId = 0;

  private post(m: ToWorker) {
    if (!this.worker) {
      this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "scripted-widgets" });
      this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    }
    this.worker.postMessage(m);
  }

  /** Load a widget kind's source once; later calls with the same kind reuse it. */
  load(kind: string, source: string) {
    if (this.kinds.has(kind)) return;
    this.kinds.set(kind, { ready: false, queue: [], seq: 0, ms: [] });
    this.post({ type: "load", kind, source });
  }

  mount(kind: string, settings: Settings): string {
    const id = `p${++this.nextId}`;
    this.placements.set(id, { kind, shown: { state: "loading" }, listeners: new Set(), sent: {} });
    this.enqueue(kind, { k: "mount", id, settings });
    return id;
  }

  unmount(id: string) {
    const p = this.placements.get(id);
    if (!p) return;
    this.placements.delete(id);
    this.enqueue(p.kind, { k: "unmount", id });
  }

  /** New readings, box or settings for a placement: only what changed is sent. */
  update(id: string, data: Record<string, string>, box: Box | undefined, settings?: Settings) {
    const p = this.placements.get(id);
    if (!p) return;
    let delta: Record<string, string> | undefined;
    for (const key in data) {
      if (p.sent[key] !== data[key]) {
        delta ??= {};
        delta[key] = data[key];
        p.sent[key] = data[key];
      }
    }
    const boxChanged = box && (!p.box || p.box.size !== box.size || p.box.w !== box.w || p.box.h !== box.h);
    if (boxChanged) p.box = box;
    if (!delta && !boxChanged && !settings) return;
    this.enqueue(p.kind, { k: "update", id, now: Date.now(), ...(delta ? { data: delta } : null), ...(boxChanged ? { box } : null), ...(settings ? { settings } : null) });
  }

  subscribe(id: string, listener: () => void): () => void {
    const p = this.placements.get(id);
    p?.listeners.add(listener);
    return () => p?.listeners.delete(listener);
  }

  shown(id: string): Shown {
    return this.placements.get(id)?.shown ?? { state: "loading" };
  }

  /** The guest's last batch times for a kind, ms (the bench reads them). */
  timings(kind: string): number[] {
    return this.kinds.get(kind)?.ms ?? [];
  }

  private enqueue(kind: string, op: Op) {
    const k = this.kinds.get(kind);
    if (!k) return;
    k.queue.push(op);
    if (this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => this.flush());
  }

  private flush() {
    this.flushQueued = false;
    for (const [kind, k] of this.kinds) {
      if (!k.ready || k.queue.length === 0) continue;
      const ops = k.queue;
      k.queue = [];
      this.post({ type: "batch", kind, seq: ++k.seq, ops });
    }
  }

  private show(p: Placement, shown: Shown) {
    p.shown = shown;
    for (const l of p.listeners) l();
  }

  private receive(m: FromWorker) {
    const k = this.kinds.get(m.kind);
    if (!k) return;
    if (m.type === "loaded") {
      if (m.fault) {
        k.fault = m.fault;
        for (const p of this.placements.values()) if (p.kind === m.kind) this.show(p, { state: "fault", message: `The widget's code stopped: ${m.fault}` });
        return;
      }
      k.ready = true;
      this.flush();
      return;
    }
    k.ms.push(m.ms);
    if (k.ms.length > 120) k.ms.shift();
    if (m.fault) {
      k.ready = false;
      k.fault = m.fault;
      for (const p of this.placements.values()) if (p.kind === m.kind) this.show(p, { state: "fault", message: `The widget's code stopped: ${m.fault}` });
      return;
    }
    for (const [id, answer] of Object.entries(m.answers) as [string, Answer][]) {
      const p = this.placements.get(id);
      if (!p) continue;
      if ("error" in answer) {
        this.show(p, { state: "fault", message: answer.error });
        continue;
      }
      const tree = checkTree(answer.tree);
      this.show(p, "refused" in tree ? { state: "fault", message: `The widget's view was refused: ${tree.refused}` } : { state: "tree", tree });
    }
  }
}

export const scriptedHost = new ScriptedHost();
