// The page's side of scripted widgets: one worker for every scripted widget on the page (worker.ts), loaded on first use. Each
// placement mounts, sends its readings and box, its events and its ticks, and subscribes to its tree. Steps are batched per
// widget kind and flushed once per microtask, so a sensor message that reaches forty placements costs one message to the worker
// and one back. Only the readings that changed since a placement's last step are sent.
//
// What a placement's code asks for (`widget.act`, `widget.command`) waits here until its page listens (`onAct`), and goes in
// order, a few at a time. A command that can't be sent (nobody listened in time, too many waiting) is answered with an error, so
// a reply handler always hears back.
//
// A kind's console lines (the last `LIMITS.logLines`) and its faults are kept for the widget's page in the studio.
import { mountWidgetCss, scopeWidgetCss } from "./css-scope";
import { type Answer, type Offers, type Request, type Box, type EventPayload, type FromWorker, LIMITS, type LogLine, type Op, type Settings, type Sources, type Connections, type ToWorker } from "./protocol";
import { checkTree, type Handler, type Tree } from "./schema";

/** What a placement shows: nothing yet, its checked tree, or why it can't run. */
export type Shown = { state: "loading" } | { state: "tree"; tree: Tree } | { state: "fault"; message: string };

interface Placement {
  kind: string;
  settings: Settings;
  shown: Shown;
  listeners: Set<() => void>;
  sent: Record<string, string>;
  box?: Box;
  timer?: ReturnType<typeof setInterval>;
  /** What its code asked for (`widget.act`, `widget.command`) that its page hasn't taken yet, oldest first, with when. */
  waiting: { request: Request; at: number }[];
  /** The next try at handing `waiting` over: the next few, or the oldest's expiry. */
  deliverTimer?: ReturnType<typeof setTimeout>;
}

/** A kind's source, as a package gives it. */
export interface KindSource {
  /** `widget.js`. */
  source: string;
  /** `view.css`, scoped to the kind's boxes (css-scope.ts). */
  css?: string;
  /** Where the package's files are served, ending in `/` (images and markup's `<img>`). */
  assetBase?: string;
}

interface Kind {
  ready: boolean;
  fault?: string;
  queue: Op[];
  seq: number;
  /** The guest's time per batch, last few (the budget readout and the bench). */
  ms: number[];
  log: LogLine[];
  assetBase: string;
  cssIssues: string[];
  logListeners: Set<() => void>;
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

  /** Load a widget kind once; later calls with the same kind and source reuse it, a new source reloads it (Load unpacked). */
  load(kind: string, k: KindSource) {
    const known = this.kinds.get(kind) as (Kind & { source?: string }) | undefined;
    if (known && known.source === k.source) return;
    const entry: Kind & { source?: string } = {
      ready: false,
      queue: known?.queue ?? [],
      seq: known?.seq ?? 0,
      ms: [],
      log: known?.log ?? [],
      assetBase: k.assetBase ?? "/",
      cssIssues: [],
      logListeners: known?.logListeners ?? new Set(),
      source: k.source,
    };
    if (k.css) {
      const scoped = scopeWidgetCss(kind, k.css, k.assetBase);
      if ("css" in scoped) mountWidgetCss(kind, scoped.css);
      else entry.cssIssues = scoped.issues;
    }
    this.kinds.set(kind, entry);
    this.post({ type: "load", kind, source: k.source });
    if (known) {
      // A reload: every placement of the kind mounts again in the new guest, keeping its box and readings.
      for (const [id, p] of this.placements) {
        if (p.kind !== kind) continue;
        this.clearTimer(p);
        this.enqueue(kind, { k: "mount", id, settings: p.settings });
        this.enqueue(kind, { k: "update", id, data: { ...p.sent }, box: p.box, now: Date.now() });
      }
    }
  }

  mount(kind: string, settings: Settings): string {
    const id = `p${++this.nextId}`;
    this.placements.set(id, { kind, settings, shown: { state: "loading" }, listeners: new Set(), sent: {}, waiting: [] });
    this.enqueue(kind, { k: "mount", id, settings });
    return id;
  }

  unmount(id: string) {
    const p = this.placements.get(id);
    if (!p) return;
    this.clearTimer(p);
    if (p.deliverTimer !== undefined) clearTimeout(p.deliverTimer);
    // nobody is left to answer: what it asked for and its page never took goes with it
    p.waiting = [];
    this.offered.delete(id);
    this.placements.delete(id);
    this.enqueue(p.kind, { k: "unmount", id });
  }

  /** A package's route answers for a placement (its connection's `data`), sent as they come. */
  sources(id: string, sources: Sources, connections?: Connections) {
    const p = this.placements.get(id);
    if (p) this.enqueue(p.kind, { k: "update", id, now: Date.now(), sources, ...(connections ? { connections } : null) });
  }

  /**
   * Told of the actions and commands a placement's code asked for (`widget.act`, `widget.command`), for its widget to run. What
   * the code asked for before anyone listened waits for this (`LIMITS.requestsWaiting`, each up to `requestWaitMs`) and comes
   * now, in order; at most `requestsPerStep` at a time, the rest a moment later.
   */
  onAct(id: string, fn: (acts: Request[]) => void): () => void {
    this.actors.set(id, fn);
    this.deliver(id);
    return () => void (this.actors.get(id) === fn && this.actors.delete(id));
  }
  private actors = new Map<string, (acts: Request[]) => void>();

  /** Told of the options a placement offered for its dynamic settings (`widget.offer`); the last ones offered come at once. */
  onOffers(id: string, fn: (offers: Offers) => void): () => void {
    this.offerers.set(id, fn);
    const last = this.offered.get(id);
    if (last) fn(last);
    return () => void (this.offerers.get(id) === fn && this.offerers.delete(id));
  }
  private offerers = new Map<string, (offers: Offers) => void>();
  /** Each placement's options offered so far, by setting (a later offer for a setting replaces it). */
  private offered = new Map<string, Offers>();

  /** Queues what a placement's step asked for and hands over what its page can take now. */
  private ask(id: string, p: Placement, requests: Request[]) {
    const at = Date.now();
    for (const request of requests) {
      if (p.waiting.length >= LIMITS.requestsWaiting) this.refuse(id, p, request, `more than ${LIMITS.requestsWaiting} actions and commands are waiting to be sent`);
      else p.waiting.push({ request, at });
    }
    this.deliver(id);
  }

  /**
   * Hands a placement's waiting requests to its page, oldest first: at most `requestsPerStep` now, the rest after `everyMinMs`.
   * With no page listening, they wait; one that waited `requestWaitMs` is refused, so a command always hears back.
   */
  private deliver(id: string) {
    const p = this.placements.get(id);
    if (!p) return;
    if (p.deliverTimer !== undefined) clearTimeout(p.deliverTimer);
    p.deliverTimer = undefined;
    const now = Date.now();
    while (p.waiting.length && now - p.waiting[0].at >= LIMITS.requestWaitMs) {
      const { request } = p.waiting.shift()!;
      this.refuse(id, p, request, `nothing took it in ${LIMITS.requestWaitMs / 1000} s`);
    }
    if (!p.waiting.length) return;
    const actor = this.actors.get(id);
    if (!actor) {
      p.deliverTimer = setTimeout(() => this.deliver(id), Math.max(0, p.waiting[0].at + LIMITS.requestWaitMs - now));
      return;
    }
    actor(p.waiting.splice(0, LIMITS.requestsPerStep).map((w) => w.request));
    if (p.waiting.length) p.deliverTimer = setTimeout(() => this.deliver(id), LIMITS.everyMinMs);
  }

  /** A request that can't be sent: a command's reply handler hears why, and the widget's console says so. */
  private refuse(id: string, p: Placement, request: Request, why: string) {
    const name = "command" in request ? request.command : request.action;
    const k = this.kinds.get(p.kind);
    if (k) this.addLog(k, [{ level: "warn", text: `${"command" in request ? "command" : "action"} ${name} wasn't sent: ${why}`.slice(0, LIMITS.logChars), at: Date.now() }]);
    if ("command" in request && request.reply) this.event(id, request.reply, { error: `${name} wasn't sent: ${why}` });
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
    const boxChanged = box && (!p.box || p.box.size !== box.size || p.box.w !== box.w || p.box.h !== box.h || (p.box.zoom ?? 1) !== (box.zoom ?? 1));
    if (boxChanged) p.box = box;
    if (settings) p.settings = settings;
    if (!delta && !boxChanged && !settings) return;
    this.enqueue(p.kind, { k: "update", id, now: Date.now(), ...(delta ? { data: delta } : null), ...(boxChanged ? { box } : null), ...(settings ? { settings } : null) });
  }

  /** A control in the placement's tree was used. */
  event(id: string, handler: Handler, payload: EventPayload) {
    const p = this.placements.get(id);
    if (p) this.enqueue(p.kind, { k: "event", id, handler, payload, now: Date.now() });
  }

  subscribe(id: string, listener: () => void): () => void {
    const p = this.placements.get(id);
    p?.listeners.add(listener);
    return () => p?.listeners.delete(listener);
  }

  shown(id: string): Shown {
    return this.placements.get(id)?.shown ?? { state: "loading" };
  }

  assetBase(kind: string): string {
    return this.kinds.get(kind)?.assetBase ?? "/";
  }

  /** A kind's console lines, newest last, and the problems that kept its stylesheet out. */
  logs(kind: string): { lines: readonly LogLine[]; fault?: string; cssIssues: readonly string[] } {
    const k = this.kinds.get(kind);
    return { lines: k?.log ?? [], fault: k?.fault, cssIssues: k?.cssIssues ?? [] };
  }

  /** Empties a kind's console (the studio's Console section). */
  clearLogs(kind: string) {
    const k = this.kinds.get(kind);
    if (!k) return;
    k.log = [];
    for (const l of k.logListeners) l();
  }

  subscribeLogs(kind: string, listener: () => void): () => void {
    const k = this.kinds.get(kind);
    k?.logListeners.add(listener);
    return () => k?.logListeners.delete(listener);
  }

  /** The guest's last batch times for a kind, ms (the bench and the budget readout). */
  timings(kind: string): number[] {
    return this.kinds.get(kind)?.ms ?? [];
  }

  private clearTimer(p: Placement) {
    if (p.timer !== undefined) clearInterval(p.timer);
    p.timer = undefined;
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

  private addLog(k: Kind, lines: readonly LogLine[] | undefined) {
    if (!lines?.length) return;
    k.log = [...k.log, ...lines].slice(-LIMITS.logLines);
    for (const l of k.logListeners) l();
  }

  private faulted(kind: string, k: Kind, fault: string) {
    k.ready = false;
    k.fault = fault;
    k.log = [...k.log, { level: "error" as const, text: `stopped: ${fault}`, at: Date.now() }].slice(-LIMITS.logLines);
    for (const l of k.logListeners) l();
    for (const p of this.placements.values()) {
      if (p.kind !== kind) continue;
      this.clearTimer(p);
      this.show(p, { state: "fault", message: `The widget's code stopped: ${fault}` });
    }
  }

  private receive(m: FromWorker) {
    const k = this.kinds.get(m.kind);
    if (!k) return;
    if (m.type === "loaded") {
      if (m.fault) {
        this.faulted(m.kind, k, m.fault);
        return;
      }
      k.ready = true;
      k.fault = undefined;
      this.addLog(k, m.log);
      this.flush();
      return;
    }
    k.ms.push(m.ms);
    if (k.ms.length > 120) k.ms.shift();
    this.addLog(k, m.log);
    if (m.fault) {
      this.faulted(m.kind, k, m.fault);
      return;
    }
    for (const [id, answer] of Object.entries(m.answers) as [string, Answer][]) {
      const p = this.placements.get(id);
      if (!p) continue;
      // every request goes, in order, even from a step that threw: a command always gets its answer or an error (deliver)
      const requests = Array.isArray(answer.acts) ? answer.acts.filter(isRequest) : [];
      if (requests.length) this.ask(id, p, requests);
      if ("error" in answer) {
        this.show(p, { state: "fault", message: answer.error });
        continue;
      }
      if (answer.every && p.timer === undefined) {
        p.timer = setInterval(() => this.enqueue(p.kind, { k: "tick", id, now: Date.now() }), Math.max(LIMITS.everyMinMs, answer.every));
      }
      if (answer.offers && typeof answer.offers === "object") {
        const offers = { ...this.offered.get(id), ...answer.offers };
        this.offered.set(id, offers);
        this.offerers.get(id)?.(offers);
      }
      if (answer.tree === undefined) continue;
      const tree = checkTree(answer.tree);
      this.show(p, "refused" in tree ? { state: "fault", message: `The widget's view was refused: ${tree.refused}` } : { state: "tree", tree });
    }
  }
}

/** A request as the guest builds it (guest.ts `widget.act`, `widget.command`): anything else in an answer is dropped. */
const isRequest = (r: unknown): r is Request =>
  !!r && typeof r === "object" && (typeof (r as { command?: unknown }).command === "string" || typeof (r as { action?: unknown }).action === "string");

export const scriptedHost = new ScriptedHost();

/** A host of its own, for tests: the page shares `scriptedHost`. */
export const createScriptedHost = () => new ScriptedHost();
