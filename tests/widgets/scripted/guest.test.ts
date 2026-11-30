import { beforeAll, describe, expect, it } from "vitest";
import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { loadQuickJS } from "@/looks/pack-script/guest";
import { createWidgetGuest, type WidgetGuest } from "@/widgets/scripted/guest";
import type { Op } from "@/widgets/scripted/protocol";

// The scripted widget guest is the sandbox's boundary: these run the real QuickJS runtime (the release wasm) under Node, as the
// worker does.

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await loadQuickJS();
});

const guest = (source: string, clock?: () => number): WidgetGuest => {
  const g = createWidgetGuest(quickjs, source, clock);
  if ("fault" in g) throw new Error(`guest refused: ${g.fault} ${g.message}`);
  return g;
};

const COUNTER = `
  widget.define({
    init: function (settings) { return { n: 0, step: settings.step || 1 }; },
    update: function (s, d) { return { n: s.n + s.step, step: s.step, last: d["x.a"] }; },
    view: function (s, ctx) { return h("text", { bold: true }, "n=" + s.n + " last=" + s.last + " size=" + ctx.size); }
  });
`;
const update = (id: string, data?: Record<string, string>): Op => ({ k: "update", id, now: 0, ...(data ? { data } : null), box: { size: "md", w: 300, h: 200 } });

describe("the scripted widget guest", () => {
  it("keeps each placement's state apart and answers a batch in one step", () => {
    const g = guest(COUNTER);
    const out = g.step([
      { k: "mount", id: "a", settings: {} },
      { k: "mount", id: "b", settings: { step: 10 } },
      update("a", { "x.a": "1" }),
      update("b", { "x.a": "2" }),
      update("a", { "x.a": "3" }),
    ]);
    expect(out.fault).toBeUndefined();
    expect(out.answers.a).toEqual({ tree: { t: "text", p: { bold: true }, c: ["n=2 last=3 size=md"] } });
    expect(out.answers.b).toEqual({ tree: { t: "text", p: { bold: true }, c: ["n=10 last=2 size=md"] } });
    g.dispose();
  });

  it("calls update only when readings changed, and forgets an unmounted placement", () => {
    const g = guest(COUNTER);
    g.step([{ k: "mount", id: "a", settings: {} }, update("a", { "x.a": "1" })]);
    expect(g.step([update("a")]).answers.a).toEqual({ tree: { t: "text", p: { bold: true }, c: ["n=1 last=1 size=md"] } });
    g.step([{ k: "unmount", id: "a" }]);
    expect(g.step([update("a", { "x.a": "2" })]).answers).toEqual({});
    g.dispose();
  });

  it("has no web API or host function", () => {
    const g = guest(`
      var names = ["fetch", "WebSocket", "importScripts", "indexedDB", "postMessage", "XMLHttpRequest", "setTimeout", "Promise", "Proxy", "self", "location", "__TAURI__"];
      var found = names.filter(function (n) { return typeof globalThis[n] !== "undefined"; });
      widget.define({ view: function () { return h("text", null, found.join(",") || "none"); } });
    `);
    const out = g.step([{ k: "mount", id: "a", settings: {} }, update("a")]);
    expect(out.answers.a).toEqual({ tree: { t: "text", p: null, c: ["none"] } });
    g.dispose();
  });

  it("isolates one placement's error from the others", () => {
    const g = guest(`widget.define({ view: function (s, ctx) { if (ctx.settings.boom) throw new Error("kaboom"); return "ok"; } });`);
    const out = g.step([{ k: "mount", id: "a", settings: { boom: true } }, { k: "mount", id: "b", settings: {} }, update("a"), update("b")]);
    expect(out.answers.a).toEqual({ error: "kaboom" });
    expect(out.answers.b).toEqual({ tree: "ok" });
    g.dispose();
  });

  it("stops a widget that runs past its time, at load or in a step", () => {
    let t = 0;
    const clock = () => (t += 1);
    const slow = createWidgetGuest(quickjs, "for (;;) {}", clock);
    expect("fault" in slow && slow.fault).toBe("load-time");
    const g = guest(`widget.define({ view: function () { for (;;) {} } });`, clock);
    expect(g.step([{ k: "mount", id: "a", settings: {} }, update("a")]).fault).toBe("time");
    g.dispose();
  });

  it("refuses a script that never defines a widget, per placement", () => {
    const g = guest("var x = 1;");
    expect(g.step([{ k: "mount", id: "a", settings: {} }, update("a")]).answers.a).toEqual({ error: "the widget did not call widget.define" });
    g.dispose();
  });

  it("runs function-prop and named handlers against the placement's state", () => {
    const g = guest(`
      widget.define({
        init: function () { return { n: 0 }; },
        on: { reset: function () { return { n: 0 }; } },
        view: function (s) {
          return h("box", null,
            h("button", { label: "n=" + s.n, onClick: function (st, ev) { return { n: st.n + (ev.value || 1) }; } }),
            h("button", { label: "reset", onClick: "reset" }));
        }
      });
    `);
    const first = g.step([{ k: "mount", id: "a", settings: {} }, update("a")]).answers.a as { tree: { c: { p: { onClick: unknown } }[] } };
    expect(first.tree.c.map((b) => b.p.onClick)).toEqual([0, "reset"]);
    const label = (answers: Record<string, unknown>) => (answers.a as { tree: { c: { p: { label: string } }[] } }).tree.c[0].p.label;
    expect(label(g.step([{ k: "event", id: "a", handler: 0, payload: { value: 5 }, now: 1 }]).answers)).toBe("n=5");
    expect(label(g.step([{ k: "event", id: "a", handler: 0, payload: {}, now: 2 }]).answers)).toBe("n=6");
    expect(label(g.step([{ k: "event", id: "a", handler: "reset", payload: {}, now: 3 }]).answers)).toBe("n=0");
    expect(g.step([{ k: "event", id: "a", handler: 99, payload: {}, now: 4 }]).answers, "an unknown handler does nothing").toEqual({});
    g.dispose();
  });

  it("asks for a tick, at most 30 a second, and ticks the state", () => {
    const g = guest(`widget.define({ every: 1, init: function () { return 0; }, tick: function (s) { return s + 1; }, view: function (s) { return String(s); } });`);
    expect(g.step([{ k: "mount", id: "a", settings: {} }]).answers.a).toEqual({ every: 33 });
    g.step([update("a")]);
    expect(g.step([{ k: "tick", id: "a", now: 1 }, { k: "tick", id: "a", now: 2 }]).answers.a).toEqual({ tree: "2" });
    g.dispose();
  });

  it("collects console lines, at load and per step", () => {
    const g = createWidgetGuest(quickjs, `console.log("loaded", { a: 1 }); widget.define({ view: function () { console.warn("drawn"); return "x"; } });`);
    if ("fault" in g) throw new Error(g.message);
    expect(g.loadLog.map((l) => [l.level, l.text])).toEqual([["log", 'loaded {"a":1}']]);
    const out = g.step([{ k: "mount", id: "a", settings: {} }, update("a")]);
    expect(out.log.map((l) => [l.level, l.text])).toEqual([["warn", "drawn"]]);
    g.dispose();
  });
});
