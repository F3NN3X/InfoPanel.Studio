import { beforeAll, describe, expect, it } from "vitest";
import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { loadQuickJS } from "@/looks/pack-script/guest";
import { createWidgetGuest, StepBudget, type WidgetGuest } from "@/widgets/scripted/guest";
import { LIMITS, type Op } from "@/widgets/scripted/protocol";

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

describe("a guest reading a connection (Phase 5)", () => {
  const NODES = `
    widget.define({
      init: function () { return { nodes: [], seen: "" }; },
      update: function (s, d, ctx) {
        var r = ctx.sources.nodes;
        return { nodes: r && r.ok ? r.json.data.map(function (n) { return n.node; }) : [], seen: ctx.changed.join(",") };
      },
      view: function (s) { return h("text", null, s.nodes.join(" ") + "|" + s.seen); },
      on: { start: function (s, e) { widget.act("start", { node: String(e.value) }); return s; } }
    });
  `;
  const text = (a: unknown) => JSON.stringify((a as { tree?: unknown }).tree);

  it("gets the routes' answers as ctx.sources, each named in ctx.changed", () => {
    const g = guest(NODES);
    const out = g.step([
      { k: "mount", id: "a", settings: {} },
      { k: "update", id: "a", now: 0, sources: { nodes: { ok: true, json: { data: [{ node: "pve1" }, { node: "pve2" }] } } } },
    ]);
    expect(text(out.answers.a)).toContain("pve1 pve2|source:nodes");
  });

  it("asks for actions with widget.act, from a handler, and only from its own code", () => {
    const g = guest(NODES);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    const out = g.step([{ k: "event", id: "a", handler: "start", payload: { value: "pve1" }, now: 0 }]);
    expect((out.answers.a as { acts?: unknown }).acts).toEqual([{ action: "start", params: { node: "pve1" } }]);
    // the next step asks for nothing it didn't ask for again
    const next = g.step([{ k: "update", id: "a", now: 0, sources: {} }]);
    expect((next.answers.a as { acts?: unknown }).acts).toBeUndefined();
  });

  it("refuses widget.act outside a placement's step", () => {
    const g = createWidgetGuest(quickjs, `widget.act("start"); widget.define({ view: function () { return h("text", null, "x"); } });`);
    expect("fault" in g).toBe(true);
  });
});

describe("the Proxmox example (widgets/proxmox-nodes)", () => {
  it("draws the nodes a route answered, in a tree the app accepts", async () => {
    const { readFileSync } = await import("node:fs");
    const { checkTree } = await import("@/widgets/scripted/schema");
    const g = guest(readFileSync("widgets/proxmox-nodes/widget.js", "utf8"));
    const nodes = { data: [{ node: "pve2", status: "online", cpu: 0.95, mem: 4e9, maxmem: 8e9 }, { node: "pve1", status: "offline", cpu: 0, mem: 0, maxmem: 0 }] };
    const out = g.step([
      { k: "mount", id: "a", settings: { showMemory: true } },
      { k: "update", id: "a", now: 0, box: { size: "md", w: 300, h: 200 }, sources: { nodes: { ok: true, json: nodes, at: "2026-11-30T12:00:00Z" } } },
    ]);
    const answer = out.answers.a as { tree?: unknown; error?: string };
    expect(answer.error).toBeUndefined();
    const tree = checkTree(answer.tree);
    expect("refused" in tree ? tree.refused : "").toBe("");
    const text = JSON.stringify(answer.tree);
    expect(text.indexOf("pve1")).toBeLessThan(text.indexOf("pve2"));
    expect(text).toContain("CPU 95%");
    expect(text).toContain('"crit"');
    const failed = g.step([{ k: "update", id: "a", now: 0, sources: { nodes: { ok: false, error: "HTTP 401" } } }]);
    expect(JSON.stringify((failed.answers.a as { tree?: unknown }).tree)).toContain("pve1");
  });
});

describe("a guest with several connections", () => {
  it("gets each connection's name and sources, and sends an action to the one it names", () => {
    const g = guest(`
      widget.define({
        init: function () { return { names: "" }; },
        update: function (s, d, ctx) { return { names: ctx.connections.map(function (c) { return c.name + ":" + c.sources.nodes.json.n; }).join(",") }; },
        view: function (s) { return h("text", null, s.names); },
        on: { go: function (s) { widget.act("start", { node: "pve2" }, 1); return s; } }
      });
    `);
    const src = (n: number) => ({ nodes: { ok: true, json: { n } } });
    const out = g.step([
      { k: "mount", id: "a", settings: {} },
      { k: "update", id: "a", now: 0, sources: src(1), connections: [{ name: "Lab", sources: src(1) }, { name: "Office", sources: src(2) }] },
    ]);
    expect(JSON.stringify((out.answers.a as { tree?: unknown }).tree)).toContain("Lab:1,Office:2");
    const acted = g.step([{ k: "event", id: "a", handler: "go", payload: {}, now: 0 }]);
    expect((acted.answers.a as { acts?: unknown }).acts).toEqual([{ action: "start", params: { node: "pve2" }, on: 1 }]);
  });
});

describe("a guest with a connector and dynamic settings", () => {
  const SOURCE = `
    widget.define({
      init: function () { return { got: null, why: null }; },
      update: function (s, d, ctx) {
        var teams = ((ctx.sources.connector || {}).json || {}).teams || [];
        widget.offer("team", teams.map(function (t) { return { value: t.id, label: t.name }; }).concat([7, null, { label: "no value" }]));
        return s;
      },
      view: function (s) { return h("text", null, "got=" + JSON.stringify(s.got) + " why=" + s.why); },
      on: {
        refresh: function (s) { widget.command("refresh", { force: true, list: [1, 2] }, "done"); return s; },
        done: function (s, e) { return { got: e.data === undefined ? null : e.data, why: e.error || null }; }
      }
    });
  `;
  it("sends commands with JSON args and a reply handler, and gets the answer back as an event", () => {
    const g = guest(SOURCE);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    const asked = g.step([{ k: "event", id: "a", handler: "refresh", payload: {}, now: 0 }]).answers.a;
    expect("acts" in asked && asked.acts).toEqual([{ command: "refresh", args: { force: true, list: [1, 2] }, reply: "done" }]);
    const answered = g.step([{ k: "event", id: "a", handler: "done", payload: { data: { n: 3 } }, now: 0 }]).answers.a;
    expect(JSON.stringify(answered)).toContain('got={\\"n\\":3}');
    const failed = g.step([{ k: "event", id: "a", handler: "done", payload: { error: "offline" }, now: 0 }]).answers.a;
    expect(JSON.stringify(failed)).toContain("why=offline");
  });
  it("offers a dynamic setting's options, cleaned, from its update", () => {
    const g = guest(SOURCE);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    const a = g.step([{ k: "update", id: "a", now: 0, sources: { connector: { ok: true, json: { teams: [{ id: "t1", name: "Lions" }] } } } }]).answers.a;
    expect("offers" in a && a.offers).toEqual({ team: [{ value: "t1", label: "Lions" }, { value: "7", label: "7" }] });
  });
  it("refuses a command whose args aren't JSON or whose reply isn't a handler name", () => {
    const g = guest(`widget.define({ view: function () { return h("text", null, "x"); }, on: {
      bad: function (s) { var o = {}; o.self = o; widget.command("x", o); return s; },
      worse: function (s) { widget.command("x", {}, "not a name!"); return s; } } });`);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    expect(g.step([{ k: "event", id: "a", handler: "bad", payload: {}, now: 0 }]).answers.a).toHaveProperty("error");
    expect(g.step([{ k: "event", id: "a", handler: "worse", payload: {}, now: 0 }]).answers.a).toHaveProperty("error");
  });
});

describe("settings changes", () => {
  it("call update with settings in ctx.changed", () => {
    const g = guest(`widget.define({ init: function () { return { seen: "" }; }, update: function (s, d, ctx) { return { seen: ctx.changed.join(",") + ":" + ctx.settings.team }; }, view: function (s) { return h("text", null, s.seen); } });`);
    g.step([{ k: "mount", id: "a", settings: { team: "a" } }]);
    const a = g.step([{ k: "update", id: "a", now: 0, settings: { team: "b" } }]).answers.a;
    expect(JSON.stringify(a)).toContain("settings:b");
  });
});

describe("what a batch asks for", () => {
  // A placement's first batch holds several ops (mount, settings, readings and box): what an early one asked for must survive the
  // later ones, which used to overwrite the answer and lose the first commands.
  const ASKS = `widget.define({
    init: function () { return {}; },
    update: function (s, d, ctx) {
      if (ctx.changed.indexOf("settings") >= 0) widget.command("watch", { place: ctx.settings.place }, "watched");
      if (ctx.changed.indexOf("x.boom") >= 0) { widget.command("before-throw", {}, "watched"); throw new Error("boom"); }
      if (ctx.changed.indexOf("x.many") >= 0) for (var i = 0; i < Number(d["x.many"]); i++) widget.act("a" + i, {});
      return s;
    },
    view: function (s, ctx) { return h("text", null, ctx.w + "x" + ctx.h); },
    on: { watched: function (s) { return s; } }
  });`;

  it("keeps an earlier op's commands when a later op of the same placement answers", () => {
    const g = guest(ASKS);
    const out = g.step([
      { k: "mount", id: "a", settings: { place: "Oslo" } },
      { k: "update", id: "a", now: 0, settings: { place: "Oslo" } },
      { k: "update", id: "a", now: 0, box: { size: "md", w: 300, h: 200 } },
    ]);
    expect(out.answers.a).toMatchObject({ tree: { c: ["300x200"] }, acts: [{ command: "watch", args: { place: "Oslo" }, reply: "watched" }] });
    g.dispose();
  });

  it("sends what an op asked for before it threw, with the error", () => {
    const g = guest(ASKS);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    expect(g.step([update("a", { "x.boom": "1" })]).answers.a).toEqual({ error: "boom", acts: [{ command: "before-throw", args: {}, reply: "watched" }] });
    g.dispose();
  });

  it("allows 8 requests an op, and counts each op apart", () => {
    const g = guest(ASKS);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    expect(g.step([update("a", { "x.many": "9" })]).answers.a).toMatchObject({ error: "at most 8 actions and commands a step" });
    const two = g.step([update("a", { "x.many": "8" }), update("a", { "x.many": "7" })]).answers.a as { acts: { action: string }[] };
    expect(two.acts.map((r) => r.action), "both ops' requests, in order").toEqual([..."01234567", ..."0123456"].map((n) => `a${n}`));
    g.dispose();
  });
});

describe("the box and the zoom", () => {
  const BOX = `widget.define({ view: function (s, ctx) { return h("text", null, [ctx.w, ctx.h, ctx.zoom, ctx.screenW, ctx.screenH].join(" ")); } });`;
  it("gives ctx.zoom and the box on the screen, and a zoom of 1 when the shell gives none", () => {
    const g = guest(BOX);
    g.step([{ k: "mount", id: "a", settings: {} }]);
    expect(g.step([{ k: "update", id: "a", now: 0, box: { size: "lg", w: 321.5, h: 255, zoom: 2.8 } }]).answers.a).toEqual({ tree: { t: "text", p: null, c: ["321.5 255 2.8 900 714"] } });
    expect(g.step([{ k: "update", id: "a", now: 0, box: { size: "md", w: 320, h: 255 } }]).answers.a).toEqual({ tree: { t: "text", p: null, c: ["320 255 1 320 255"] } });
    g.dispose();
  });
});

describe("the step budget", () => {
  const over = LIMITS.perPlacementMs + 1;
  const under = LIMITS.perPlacementMs / 2;
  const warm = (b: StepBudget) => {
    for (let i = 0; i < LIMITS.warmupSteps; i++) b.judge(under, 1);
  };

  it("doesn't judge the warm-up steps, nor a batch of mounts", () => {
    const b = new StepBudget();
    for (let i = 0; i < LIMITS.warmupSteps; i++) expect(b.judge(LIMITS.ceilingMs, 1)).toBeUndefined();
    for (let i = 0; i < 50; i++) expect(b.judge(1000, 0)).toBeUndefined();
  });

  it("forgives a slow step now and then", () => {
    const b = new StepBudget();
    warm(b);
    for (let i = 0; i < 200; i++) expect(b.judge(i % 10 === 0 ? 20 : under, 1), `step ${i}`).toBeUndefined();
  });

  it("stops a widget after several steps in a row over the budget", () => {
    const b = new StepBudget();
    warm(b);
    for (let i = 1; i < LIMITS.overrunsInRow; i++) expect(b.judge(over, 1)).toBeUndefined();
    expect(b.judge(over, 1)).toMatch(/steps in a row ran over the 4 ms budget/);
  });

  it("stops a widget whose average runs over, though it is sometimes quick", () => {
    const b = new StepBudget();
    warm(b);
    let why: string | undefined;
    for (let i = 0; i < LIMITS.averageOf && !why; i++) why = b.judge(i % 2 ? 1 : 8, 1);
    expect(why).toMatch(/on average, over the 4 ms budget/);
  });

  it("judges a batch per step: forty placements get forty budgets", () => {
    const b = new StepBudget();
    for (let i = 0; i < 40; i++) expect(b.judge(40 * under, 40)).toBeUndefined();
  });

  it("in the guest: slow steps go for a while, steady overruns stop it, and quick ones never do", () => {
    // each read of this clock is 10 ms on, so every step takes 10 ms: over the budget, under the ceiling
    let t = 0;
    const g = guest(COUNTER, () => (t += 10));
    g.step([{ k: "mount", id: "a", settings: {} }]);
    const steps = LIMITS.warmupSteps + LIMITS.overrunsInRow;
    for (let i = 1; i < steps; i++) expect(g.step([update("a", { "x.a": String(i) })]).fault, `step ${i}`).toBeUndefined();
    const last = g.step([update("a", { "x.a": "last" })]);
    expect(last.fault).toBe("time");
    expect(last.reason).toMatch(/in a row/);
    g.dispose();

    let u = 0;
    const quick = guest(COUNTER, () => (u += 1));
    quick.step([{ k: "mount", id: "a", settings: {} }]);
    for (let i = 0; i < 40; i++) expect(quick.step([update("a", { "x.a": String(i) })]).fault).toBeUndefined();
    quick.dispose();
  });
});
