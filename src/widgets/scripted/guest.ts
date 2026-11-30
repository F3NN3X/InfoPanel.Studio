// The scripted widget guest: one widget kind's `widget.js` in its own QuickJS runtime (the release build pack scripts use,
// src/looks/pack-script/guest.ts), shared by every placement of that kind. Its globals are the language's own (with Date, without
// Promise or Proxy) and these, frozen: `widget` (define), `ui` (h, Fragment), `h` and a `console` whose lines the host shows on the
// widget's page.
//
// The author's code is Elm-shaped:
//
//   widget.define({
//     init(settings)            -> state           a placement's first state
//     update(state, data, ctx)  -> state           new readings (data holds every reading the placement has had)
//     view(state, ctx)          -> tree            what to draw: h(...) nodes, or { title, compact, body }
//     on: { name(state, event, ctx) -> state }    handlers named by markup (`data-on-click="name"`) or by props (`onClick: "name"`)
//     every: ms, tick(state, ctx) -> state         a timer, at most 30 a second
//   })
//
// and, in update, a handler or tick: widget.act(action, params, on) (a manifest action), widget.command(name, args, reply) (a
// connector command, answered to on[reply]) and widget.offer(setting, options) (a dynamic setting's options).
//
// A prop that is a function (`onClick: function (state, event, ctx) { ... }`) is a handler too: the guest keeps it for that
// placement's last view and sends its number instead. A handler or tick that returns nothing keeps the state.
//
// The host sends a batch of steps (protocol.ts `Op`) as one JSON string and gets one JSON string back. No host function is
// installed, so nothing the guest does reaches the page but what it returns, which the host checks (schema.ts).
import type { QuickJSContext, QuickJSHandle, QuickJSWASMModule } from "quickjs-emscripten-core";
import { type Answer, LIMITS, type LogLine, type Op } from "./protocol";

export type GuestFault = "load-time" | "memory" | "error" | "time";

export interface WidgetGuest {
  /** Run a batch; a fault means the guest is gone and every placement shows it. */
  step(ops: Op[]): { answers: Record<string, Answer>; ms: number; fault?: GuestFault; reason?: string; log: LogLine[] };
  /** The console lines its top level wrote. */
  loadLog: LogLine[];
  dispose(): void;
}

/** Run before the author's code. It captures what it uses, so a script that replaces JSON or Array.isArray changes only what it hands back. */
const PRELUDE = `(function (everyMin, logChars, requestsMax) {
  "use strict";
  var parse = JSON.parse, stringify = JSON.stringify, isArray = Array.isArray, freeze = Object.freeze, keys = Object.keys;
  var def = null, live = {}, log = [], building = null, now = 0;
  function line(level) {
    return function () {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        try { parts.push(typeof a === "string" ? a : stringify(a)); } catch (e) { parts.push(String(a)); }
      }
      log.push({ level: level, text: parts.join(" ").slice(0, logChars), at: now });
    };
  }
  var console = freeze({ log: line("log"), info: line("log"), warn: line("warn"), error: line("error") });
  function add(out, x) {
    if (x === null || x === undefined || x === false || x === true) return;
    if (isArray(x)) { for (var i = 0; i < x.length; i++) add(out, x[i]); return; }
    out.push(typeof x === "object" ? x : String(x));
  }
  function h(t, props) {
    var c = [];
    for (var i = 2; i < arguments.length; i++) add(c, arguments[i]);
    if (typeof t === "function") { var fp = {}; for (var k in props) fp[k] = props[k]; fp.children = c; return t(fp); }
    var p = null;
    if (props) {
      p = {};
      for (var key in props) {
        var v = props[key];
        if (typeof v === "function") {
          if (key.slice(0, 2) !== "on" || !building) continue;
          building.push(v);
          p[key] = building.length - 1;
        } else p[key] = v;
      }
    }
    return { t: t, p: p, c: c };
  }
  var ui = freeze({ h: h, Fragment: "fragment" });
  // the placement whose op is running now; what each placement asked for in this batch (widget.act, widget.command, widget.offer),
  // kept across its ops, since a batch often holds several (mount, settings, readings and box on a first step); and how many
  // requests the running op has made (at most requestsMax a step)
  var current = null, acts = {}, offers = {}, made = 0;
  function ask(r) {
    if (made >= requestsMax) throw new Error("at most " + requestsMax + " actions and commands a step");
    made++;
    (acts[current] || (acts[current] = [])).push(r);
  }
  var widget = freeze({
    define: function (d) {
      if (!d || typeof d.view !== "function") throw new TypeError("widget.define needs at least a view(state, ctx) function");
      def = d;
    },
    act: function (action, params, on) {
      if (current === null) throw new Error("widget.act runs in a handler, update or tick");
      if (typeof action !== "string" || action.length > 64) throw new TypeError("widget.act(action, params) names one of the manifest's actions");
      var clean = {};
      for (var k in params || {}) {
        var v = params[k];
        if (typeof v === "string" || typeof v === "number") clean[String(k).slice(0, 64)] = String(v).slice(0, 128);
      }
      var request = { action: action, params: clean };
      if (typeof on === "number" && on >= 0 && on < 20 && Math.floor(on) === on) request.on = on;
      ask(request);
    },
    // a command to the package's connector (connector.onCommand); its answer comes back to on[reply] as event.data / event.error
    command: function (name, args, reply) {
      if (current === null) throw new Error("widget.command runs in a handler, update or tick");
      if (typeof name !== "string" || !name || name.length > 64) throw new TypeError("widget.command(name, args, reply) names one of the connector's commands");
      var text = stringify(args === undefined ? {} : args);
      if (text === undefined || text.length > 16384) throw new TypeError("a command's args are JSON of at most 16 KiB");
      var request = { command: name, args: parse(text) };
      if (reply !== undefined) {
        if (typeof reply !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]{0,47}$/.test(reply)) throw new TypeError("a command's reply names a handler in define({ on })");
        request.reply = reply;
      }
      ask(request);
    },
    // the options of a setting the manifest marks dynamic, as the inspector shows them: [{ value, label }], at most 200
    offer: function (setting, options) {
      if (current === null) throw new Error("widget.offer runs in a handler, update or tick");
      if (typeof setting !== "string" || setting.length > 64) throw new TypeError("widget.offer(setting, options) names a dynamic setting");
      if (!isArray(options)) throw new TypeError("widget.offer's options are a list of { value, label }");
      var clean = [];
      for (var i = 0; i < options.length && clean.length < 200; i++) {
        var o = options[i];
        var value = o !== null && typeof o === "object" ? o.value : o;
        if (typeof value !== "string" && typeof value !== "number") continue;
        var label = o !== null && typeof o === "object" && o.label !== undefined ? o.label : value;
        clean.push({ value: String(value).slice(0, 128), label: String(label).slice(0, 80) });
      }
      var mine = offers[current] || (offers[current] = {});
      mine[setting] = clean;
    }
  });
  Object.defineProperty(globalThis, "widget", { value: widget, enumerable: true });
  Object.defineProperty(globalThis, "ui", { value: ui, enumerable: true });
  Object.defineProperty(globalThis, "h", { value: h, enumerable: true });
  Object.defineProperty(globalThis, "console", { value: console, enumerable: true });
  function ctxOf(p, changed) {
    var box = p.box || { size: "md", w: 0, h: 0 };
    // w and h are the content's px; the shell zooms the content by zoom, so the box is screenW x screenH CSS px on the screen
    var zoom = typeof box.zoom === "number" && box.zoom > 0 ? box.zoom : 1;
    return freeze({
      size: box.size, w: box.w, h: box.h, zoom: zoom, screenW: Math.round(box.w * zoom), screenH: Math.round(box.h * zoom),
      now: now, settings: p.settings, sources: p.sources, connections: p.connections, changed: changed || []
    });
  }
  function view(p, changed) {
    building = [];
    try { var tree = def.view(p.state, ctxOf(p, changed)); p.handlers = building; return tree; }
    finally { building = null; }
  }
  function every() {
    var n = def && typeof def.tick === "function" ? Number(def.every) : 0;
    return n > 0 ? Math.max(everyMin, n) : 0;
  }
  return {
    step: function (batch) {
      var ops = parse(batch), out = {};
      log = [];
      acts = {};
      offers = {};
      for (var n = 0; n < ops.length; n++) {
        var op = ops[n];
        if (op.now) now = op.now;
        try {
          if (op.k === "unmount") { delete live[op.id]; continue; }
          if (!def) { out[op.id] = { error: "the widget did not call widget.define" }; continue; }
          if (op.k === "mount") {
            live[op.id] = { state: def.init ? def.init(op.settings) : {}, data: {}, settings: op.settings, sources: freeze({}), connections: freeze([]), box: null, handlers: [] };
            var e = every();
            if (e) out[op.id] = { every: e };
            continue;
          }
          var p = live[op.id];
          if (!p) continue;
          current = op.id;
          made = 0;
          var changed = [];
          if (op.k === "update") {
            if (op.box) p.box = op.box;
            changed = op.data ? keys(op.data) : [];
            for (var i = 0; i < changed.length; i++) p.data[changed[i]] = op.data[changed[i]];
            // new settings are a change update hears of ("settings" in ctx.changed), as new readings are
            if (op.settings) { p.settings = op.settings; changed.push("settings"); }
            if (op.connections) {
              p.connections = freeze(op.connections.map(function (c) { return freeze({ name: c.name, sources: freeze(c.sources) }); }));
              if (!op.sources) changed.push("connections");
            }
            if (op.sources) {
              p.sources = freeze(op.sources);
              var routes = keys(op.sources);
              for (var r = 0; r < routes.length; r++) changed.push("source:" + routes[r]);
            }
            if (changed.length && def.update) p.state = def.update(p.state, p.data, ctxOf(p, changed));
          } else if (op.k === "event") {
            var fn = typeof op.handler === "number" ? p.handlers[op.handler] : def.on && def.on[op.handler];
            if (typeof fn !== "function") continue;
            var next = fn(p.state, freeze(op.payload || {}), ctxOf(p));
            if (next !== undefined) p.state = next;
          } else if (op.k === "tick") {
            var t = def.tick(p.state, ctxOf(p));
            if (t !== undefined) p.state = t;
          }
          var prev = out[op.id];
          // the batch's last tree, with every request and offer the placement's ops in it made (an earlier op's are not lost)
          out[op.id] = { tree: view(p, changed), every: prev && prev.every, acts: acts[op.id], offers: offers[op.id] };
        } catch (err) {
          // what the placement asked for before it threw still goes, so a command made then still gets its answer
          out[op.id] = { error: String((err && err.message) || err).slice(0, 300), acts: acts[op.id] };
        } finally {
          current = null;
        }
      }
      return stringify({ a: out, log: log });
    },
    log: function () { var l = log; log = []; return stringify(l); }
  };
})`;

const INTRINSICS = { BaseObjects: true, Date: true, Eval: true, JSON: true, MapSet: true, RegExp: true, StringNormalize: true, TypedArrays: true } as const;

function message(ctx: QuickJSContext, error: QuickJSHandle): string {
  try {
    return String(ctx.getProp(error, "message").consume((m) => ctx.dump(m)));
  } catch {
    return "";
  } finally {
    error.dispose();
  }
}

const faultOf = (text: string): GuestFault => (text === "interrupted" ? "time" : /out of memory|stack overflow/.test(text) ? "memory" : "error");

const readLog = (text: string): LogLine[] => {
  try {
    const lines = JSON.parse(text) as LogLine[];
    return Array.isArray(lines) ? lines.slice(-LIMITS.logLines) : [];
  } catch {
    return [];
  }
};

/**
 * The step budget (LIMITS.perPlacementMs), which keeps a widget from eating the panel's frames without stopping it for one slow
 * step. A batch is judged by its time per step in it (a placement's update, event or tick; mounts and unmounts aside). The guest's first
 * `warmupSteps` working batches aren't judged: a worker that has just started runs them 2–3× slower. After them, the guest stops
 * when `overrunsInRow` batches in a row run over the budget, or when the average of its last `averageOf` does. A runaway doesn't
 * wait for that: the step's interrupt stops a batch past `ceilingMs` a placement (createWidgetGuest).
 */
export class StepBudget {
  private judged = 0;
  private inRow = 0;
  private readonly recent: number[] = [];

  /** Counts one batch: `ms` it took, over `work` placements. Returns why the guest must stop, or nothing. */
  judge(ms: number, work: number): string | undefined {
    if (work <= 0) return undefined;
    if (++this.judged <= LIMITS.warmupSteps) return undefined;
    const each = ms / work;
    const r = (n: number) => n.toFixed(1);
    this.recent.push(each);
    if (this.recent.length > LIMITS.averageOf) this.recent.shift();
    this.inRow = each > LIMITS.perPlacementMs ? this.inRow + 1 : 0;
    if (this.inRow >= LIMITS.overrunsInRow) return `${LIMITS.overrunsInRow} steps in a row ran over the ${LIMITS.perPlacementMs} ms budget (the last took ${r(each)} ms)`;
    if (this.recent.length < LIMITS.averageOf) return undefined;
    const average = this.recent.reduce((a, b) => a + b, 0) / this.recent.length;
    if (average > LIMITS.perPlacementMs) return `its last ${LIMITS.averageOf} steps took ${r(average)} ms on average, over the ${LIMITS.perPlacementMs} ms budget`;
    return undefined;
  }
}

/** A guest running a widget kind's `source`, or the fault that stopped its top level. `clock` is the host's (performance.now). */
export function createWidgetGuest(quickjs: QuickJSWASMModule, source: string, clock: () => number = () => performance.now()): WidgetGuest | { fault: GuestFault; message: string } {
  const runtime = quickjs.newRuntime();
  let deadline = Infinity;
  runtime.setMemoryLimit(LIMITS.heapBytes);
  runtime.setMaxStackSize(LIMITS.stackBytes);
  runtime.setInterruptHandler(() => clock() > deadline);
  const ctx = runtime.newContext({ intrinsics: INTRINSICS });
  let api: QuickJSHandle | undefined;
  let stepFn: QuickJSHandle | undefined;
  const end = () => {
    stepFn?.dispose();
    api?.dispose();
    ctx.dispose();
    runtime.dispose();
  };
  const prelude = ctx.evalCode(PRELUDE, "prelude.js");
  if (prelude.error) {
    const text = message(ctx, prelude.error);
    end();
    return { fault: "error", message: text };
  }
  const args = [ctx.newNumber(LIMITS.everyMinMs), ctx.newNumber(LIMITS.logChars), ctx.newNumber(LIMITS.requestsPerStep)];
  const made = ctx.callFunction(prelude.value, ctx.undefined, ...args);
  for (const a of args) a.dispose();
  prelude.value.dispose();
  if (made.error) {
    const text = message(ctx, made.error);
    end();
    return { fault: "error", message: text };
  }
  api = made.value;
  stepFn = ctx.getProp(api, "step");
  deadline = clock() + LIMITS.loadMs;
  const ran = ctx.evalCode(source, "widget.js");
  deadline = Infinity;
  if (ran.error) {
    const text = message(ctx, ran.error);
    end();
    return { fault: text === "interrupted" ? "load-time" : faultOf(text), message: text };
  }
  ran.value.dispose();
  const logFn = ctx.getProp(api, "log");
  const logged = ctx.callFunction(logFn, api);
  logFn.dispose();
  const loadLog = logged.error ? (logged.error.dispose(), []) : readLog(logged.value.consume((v) => ctx.getString(v)));

  let gone = false;
  const budget = new StepBudget();
  return {
    loadLog,
    step(ops) {
      if (gone || !stepFn || !api) return { answers: {}, ms: 0, fault: "error", log: [] };
      const work = ops.filter((o) => o.k !== "mount" && o.k !== "unmount").length;
      const start = clock();
      // the hard ceiling, for a runaway: the budget below judges ordinary steps
      deadline = start + Math.min(LIMITS.batchMs, Math.max(1, work) * LIMITS.ceilingMs);
      const arg = ctx.newString(JSON.stringify(ops));
      const res = ctx.callFunction(stepFn, api, arg);
      deadline = Infinity;
      arg.dispose();
      const ms = clock() - start;
      if (res.error) {
        const fault = faultOf(message(ctx, res.error));
        return { answers: {}, ms, fault, reason: fault === "time" ? `a step ran past the ${LIMITS.ceilingMs} ms ceiling` : undefined, log: [] };
      }
      const answer = res.value.consume((v) => (ctx.typeof(v) === "string" ? ctx.getString(v) : ""));
      if (answer.length > LIMITS.answerMax) return { answers: {}, ms, fault: "memory", log: [] };
      try {
        const out = JSON.parse(answer) as { a: Record<string, Answer>; log: LogLine[] };
        const log = Array.isArray(out.log) ? out.log.slice(-LIMITS.logLines) : [];
        const over = budget.judge(ms, work);
        if (over) return { answers: {}, ms, fault: "time", reason: over, log };
        return { answers: out.a, ms, log };
      } catch {
        return { answers: {}, ms, fault: "error", log: [] };
      }
    },
    dispose() {
      if (gone) return;
      gone = true;
      end();
    },
  };
}
