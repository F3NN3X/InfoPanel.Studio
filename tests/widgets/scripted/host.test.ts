import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { loadQuickJS } from "@/looks/pack-script/guest";
import { createWidgetGuest, type WidgetGuest } from "@/widgets/scripted/guest";
import { createScriptedHost } from "@/widgets/scripted/host";
import { type FromWorker, LIMITS, type Request, type ToWorker } from "@/widgets/scripted/protocol";

// The page's side (host.ts) against the real guest: a stand-in for worker.ts runs the guest in this thread and answers on a
// timer, as the worker answers in its own time. What a placement's code asks for must reach its page, in order, and every
// command must hear back, even when the page listens late or not at all.

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await loadQuickJS();
});

class StandInWorker {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  private readonly guests = new Map<string, WidgetGuest>();
  postMessage(m: ToWorker) {
    setTimeout(() => this.onmessage?.({ data: this.answer(m) } as MessageEvent<FromWorker>), 1);
  }
  private answer(m: ToWorker): FromWorker {
    if (m.type === "load") {
      const g = createWidgetGuest(quickjs, m.source);
      if ("fault" in g) return { type: "loaded", kind: m.kind, fault: g.fault };
      this.guests.set(m.kind, g);
      return { type: "loaded", kind: m.kind, log: g.loadLog };
    }
    const out = this.guests.get(m.kind)!.step(m.ops);
    return { type: "answers", kind: m.kind, seq: m.seq, answers: out.answers, ms: out.ms, log: out.log };
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", StandInWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Asks for a place in its first update (settings), as the weather and scorebug ports do, and shows the answer.
const WATCHER = `widget.define({
  init: function () { return { heard: "nothing" }; },
  update: function (s, d, ctx) {
    if (ctx.changed.indexOf("settings") >= 0) widget.command("watch", { place: ctx.settings.place }, "watched");
    var n = Number(d["x.many"] || 0);
    for (var i = 0; i < n; i++) widget.command("c" + d["x.round"] + "-" + i, {}, "watched");
    return s;
  },
  view: function (s, ctx) { return h("text", null, s.heard + " zoom=" + ctx.zoom + " screen=" + ctx.screenW + "x" + ctx.screenH); },
  on: { watched: function (s, e) { return { heard: e.error ? "error: " + e.error : JSON.stringify(e.data) }; } }
});`;

const text = (host: ReturnType<typeof createScriptedHost>, id: string) => {
  const s = host.shown(id);
  return s.state === "tree" ? String((s.tree.body as { c?: unknown[] }).c?.[0]) : s.state;
};
const names = (rs: Request[]) => rs.map((r) => ("command" in r ? r.command : r.action));

/** A placement mounted as ScriptedWidget mounts one: settings, then readings and its box, each its own update. */
function place(host: ReturnType<typeof createScriptedHost>) {
  host.load("plugin.test.watcher", { source: WATCHER });
  const id = host.mount("plugin.test.watcher", { place: "Oslo" });
  host.update(id, {}, undefined, { place: "Oslo" });
  host.update(id, {}, { size: "md", w: 320, h: 255, zoom: 2.8 });
  return id;
}

describe("a placement's requests", () => {
  it("keeps the first update's command until the page listens, then sends it and its answer comes back", async () => {
    const host = createScriptedHost();
    const id = place(host);
    await vi.advanceTimersByTimeAsync(20);
    expect(text(host, id)).toBe("nothing zoom=2.8 screen=896x714");
    const got: Request[][] = [];
    host.onAct(id, (rs) => {
      got.push(rs);
      for (const r of rs) if ("command" in r && r.reply) host.event(id, r.reply, { data: { place: (r.args as { place: string }).place } });
    });
    expect(got).toEqual([[{ command: "watch", args: { place: "Oslo" }, reply: "watched" }]]);
    await vi.advanceTimersByTimeAsync(20);
    expect(text(host, id)).toBe('{"place":"Oslo"} zoom=2.8 screen=896x714');
  });

  it("answers a command nobody took with an error, after the wait", async () => {
    const host = createScriptedHost();
    const id = place(host);
    await vi.advanceTimersByTimeAsync(LIMITS.requestWaitMs - 100);
    expect(text(host, id)).toMatch(/^nothing/);
    await vi.advanceTimersByTimeAsync(200);
    expect(text(host, id)).toMatch(/^error: watch wasn't sent: nothing took it in 10 s/);
    expect(host.logs("plugin.test.watcher").lines.at(-1)?.text).toMatch(/command watch wasn't sent/);
  });

  it("sends the rest of a busy batch a moment later, in order, rather than dropping it", async () => {
    const host = createScriptedHost();
    const id = place(host);
    const got: Request[][] = [];
    host.onAct(id, (rs) => got.push(rs));
    await vi.advanceTimersByTimeAsync(20);
    got.length = 0;
    // two updates in one batch, 6 commands each: 12 for the page, 8 now and 4 on the next turn
    host.update(id, { "x.many": "6", "x.round": "a" }, undefined);
    host.update(id, { "x.many": "6", "x.round": "b" }, undefined);
    await vi.advanceTimersByTimeAsync(5);
    expect(got.map((rs) => rs.length)).toEqual([LIMITS.requestsPerStep]);
    await vi.advanceTimersByTimeAsync(LIMITS.everyMinMs + 1);
    expect(got.map((rs) => rs.length)).toEqual([8, 4]);
    expect(names(got.flat())).toEqual([...[0, 1, 2, 3, 4, 5].map((i) => `ca-${i}`), ...[0, 1, 2, 3, 4, 5].map((i) => `cb-${i}`)]);
  });

  it("refuses at once what doesn't fit in the queue, so its handler hears why", async () => {
    const host = createScriptedHost();
    const id = place(host);
    await vi.advanceTimersByTimeAsync(20);
    // 1 waiting (watch) + 8 an update × 8 updates = 65: one too many
    for (let round = 0; round < 8; round++) {
      host.update(id, { "x.many": "8", "x.round": String(round) }, undefined);
      await vi.advanceTimersByTimeAsync(5);
    }
    await vi.advanceTimersByTimeAsync(20);
    expect(text(host, id)).toMatch(/^error: c7-7 wasn't sent: more than 64 actions and commands are waiting/);
    const got: Request[][] = [];
    host.onAct(id, (rs) => got.push(rs));
    await vi.advanceTimersByTimeAsync(LIMITS.everyMinMs * 10);
    expect(got.flat()).toHaveLength(LIMITS.requestsWaiting);
    expect(names(got.flat())[0], "oldest first").toBe("watch");
  });

  it("forgets an unmounted placement's waiting requests", async () => {
    const host = createScriptedHost();
    const id = place(host);
    await vi.advanceTimersByTimeAsync(20);
    host.unmount(id);
    const got: Request[][] = [];
    host.onAct(id, (rs) => got.push(rs));
    await vi.advanceTimersByTimeAsync(LIMITS.requestWaitMs * 2);
    expect(got).toEqual([]);
  });
});

describe("a placement's offers", () => {
  it("reach a page that listens late", async () => {
    const host = createScriptedHost();
    host.load("plugin.test.offers", { source: `widget.define({ update: function (s) { widget.offer("team", [{ value: "t1", label: "Lions" }]); return s; }, view: function () { return "x"; } });` });
    const id = host.mount("plugin.test.offers", {});
    host.update(id, { "x.a": "1" }, undefined);
    await vi.advanceTimersByTimeAsync(20);
    const seen: unknown[] = [];
    host.onOffers(id, (o) => seen.push(o));
    expect(seen).toEqual([{ team: [{ value: "t1", label: "Lions" }] }]);
  });
});
