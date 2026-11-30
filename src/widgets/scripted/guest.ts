// The scripted widget guest: one widget kind's `widget.js` in its own QuickJS runtime (the release build pack scripts use,
// src/looks/pack-script/guest.ts), shared by every placement of that kind. Its globals are the language's own (with Date, without
// Promise or Proxy) and three more, frozen: `widget` (define), `ui` (h, Fragment) and `h`.
//
// The author's code is Elm-shaped: `widget.define({ init(settings), update(state, data, ctx), view(state, ctx) })`. `init` makes a
// placement's state, `update` folds new readings into it, `view` returns the UI tree. The guest keeps every placement's state and
// readings; the host sends a batch of steps (protocol.ts `Op`) as one JSON string and gets one JSON string back. No host function
// is installed, so nothing the guest does reaches the page but what it returns, which the host checks (schema.ts).
import type { QuickJSContext, QuickJSHandle, QuickJSWASMModule } from "quickjs-emscripten-core";
import { type Answer, LIMITS, type Op } from "./protocol";

export type GuestFault = "load-time" | "memory" | "error" | "time";

export interface WidgetGuest {
  /** Run a batch; a fault means the guest is gone and every placement shows it. */
  step(ops: Op[]): { answers: Record<string, Answer>; ms: number; fault?: GuestFault };
  dispose(): void;
}

/** Run before the author's code. It captures what it uses, so a script that replaces JSON or Array.isArray changes only what it hands back. */
const PRELUDE = `(function () {
  "use strict";
  var parse = JSON.parse, stringify = JSON.stringify, isArray = Array.isArray, freeze = Object.freeze, keys = Object.keys;
  var def = null, live = {};
  function add(out, x) {
    if (x === null || x === undefined || x === false || x === true) return;
    if (isArray(x)) { for (var i = 0; i < x.length; i++) add(out, x[i]); return; }
    out.push(typeof x === "object" ? x : String(x));
  }
  function h(t, props) {
    var c = [];
    for (var i = 2; i < arguments.length; i++) add(c, arguments[i]);
    if (typeof t === "function") { var p = {}; for (var k in props) p[k] = props[k]; p.children = c; return t(p); }
    return { t: t, p: props || null, c: c };
  }
  var ui = freeze({ h: h, Fragment: "fragment" });
  var widget = freeze({
    define: function (d) {
      if (!d || typeof d.view !== "function") throw new TypeError("widget.define needs at least a view(state, ctx) function");
      def = d;
    }
  });
  Object.defineProperty(globalThis, "widget", { value: widget, enumerable: true });
  Object.defineProperty(globalThis, "ui", { value: ui, enumerable: true });
  Object.defineProperty(globalThis, "h", { value: h, enumerable: true });
  return function (batch) {
    var ops = parse(batch), out = {};
    for (var n = 0; n < ops.length; n++) {
      var op = ops[n];
      try {
        if (op.k === "unmount") { delete live[op.id]; continue; }
        if (!def) { out[op.id] = { error: "the widget did not call widget.define" }; continue; }
        if (op.k === "mount") {
          live[op.id] = { state: def.init ? def.init(op.settings) : {}, data: {}, settings: op.settings, box: null };
          continue;
        }
        var p = live[op.id];
        if (!p) continue;
        if (op.settings) p.settings = op.settings;
        if (op.box) p.box = op.box;
        var changed = op.data ? keys(op.data) : [];
        for (var i = 0; i < changed.length; i++) p.data[changed[i]] = op.data[changed[i]];
        var box = p.box || { size: "md", w: 0, h: 0 };
        var ctx = freeze({ size: box.size, w: box.w, h: box.h, now: op.now, settings: p.settings, changed: changed });
        if (changed.length && def.update) p.state = def.update(p.state, p.data, ctx);
        out[op.id] = { tree: def.view(p.state, ctx) };
      } catch (e) {
        out[op.id] = { error: String((e && e.message) || e).slice(0, 300) };
      }
    }
    return stringify(out);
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

/** A guest running a widget kind's `source`, or the fault that stopped its top level. `clock` is the host's (performance.now). */
export function createWidgetGuest(quickjs: QuickJSWASMModule, source: string, clock: () => number = () => performance.now()): WidgetGuest | { fault: GuestFault; message: string } {
  const runtime = quickjs.newRuntime();
  let deadline = Infinity;
  runtime.setMemoryLimit(LIMITS.heapBytes);
  runtime.setMaxStackSize(LIMITS.stackBytes);
  runtime.setInterruptHandler(() => clock() > deadline);
  const ctx = runtime.newContext({ intrinsics: INTRINSICS });
  let step: QuickJSHandle | undefined;
  const end = () => {
    step?.dispose();
    ctx.dispose();
    runtime.dispose();
  };
  const prelude = ctx.evalCode(PRELUDE, "prelude.js");
  if (prelude.error) {
    const text = message(ctx, prelude.error);
    end();
    return { fault: "error", message: text };
  }
  const made = ctx.callFunction(prelude.value, ctx.undefined);
  prelude.value.dispose();
  if (made.error) {
    const text = message(ctx, made.error);
    end();
    return { fault: "error", message: text };
  }
  step = made.value;
  deadline = clock() + LIMITS.loadMs;
  const ran = ctx.evalCode(source, "widget.js");
  deadline = Infinity;
  if (ran.error) {
    const text = message(ctx, ran.error);
    end();
    return { fault: text === "interrupted" ? "load-time" : faultOf(text), message: text };
  }
  ran.value.dispose();

  let gone = false;
  return {
    step(ops) {
      if (gone || !step) return { answers: {}, ms: 0, fault: "error" };
      const updates = ops.filter((o) => o.k === "update").length;
      const start = clock();
      deadline = start + Math.min(LIMITS.batchMs, Math.max(1, updates) * LIMITS.perPlacementMs);
      const arg = ctx.newString(JSON.stringify(ops));
      const res = ctx.callFunction(step, ctx.undefined, arg);
      deadline = Infinity;
      arg.dispose();
      const ms = clock() - start;
      if (res.error) return { answers: {}, ms, fault: faultOf(message(ctx, res.error)) };
      const answer = res.value.consume((v) => (ctx.typeof(v) === "string" ? ctx.getString(v) : ""));
      if (answer.length > LIMITS.answerMax) return { answers: {}, ms, fault: "memory" };
      try {
        return { answers: JSON.parse(answer) as Record<string, Answer>, ms };
      } catch {
        return { answers: {}, ms, fault: "error" };
      }
    },
    dispose() {
      if (gone) return;
      gone = true;
      end();
    },
  };
}
