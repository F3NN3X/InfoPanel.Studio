import { describe, expect, it } from "vitest";
import type { Finding } from "@/qa/engine";
import { buildRun, chipTotals, createRunsStore, diffRuns, durationText, groupByDay, parseRuns, pruneRuns, RUNS_KEY, runRows, serializeRuns, statusOf, timeText, withBaseline, withRun, type Run, type RunConfig, type RunsState } from "@/qa/page/runs-store";

const DAY = 24 * 3_600_000;
const NOW = new Date(2026, 11, 13, 15, 0, 0).getTime();
const CONFIG: RunConfig = { panel: "1920x1080/12x6", spans: "", look: "", variant: "", data: "fixtures", build: "1.4.0" };

const f = (kind: Finding["kind"], widget: string, n = 1, extra: Partial<Finding> = {}): Finding => ({ id: `${kind}-${widget}-${n}`, kind, severity: "error", widget, frameKey: `${widget}@2x1`, title: "t", ...extra });

const run = (at: number, findings: Finding[] = [], widgets = ["A", "B"], extra: Partial<Parameters<typeof buildRun>[0]> = {}): Run => buildRun({ at, startedAt: at - 60_000, config: CONFIG, frames: 6, widgets: widgets.map((id) => ({ id, size: "2x1" })), findings, ...extra });

describe("buildRun", () => {
  it("counts open findings per widget and kind, keeping their ids", () => {
    const r = run(NOW, [f("overflow", "A", 1), f("overflow", "A", 2), f("flag", "A"), f("tiny", "B"), f("note", "B")]);
    expect(r.widgets.A).toMatchObject({ status: "issues", c: { overflow: 2, flag: 1 }, ids: ["overflow-A-1", "overflow-A-2", "flag-A-1"] });
    expect(r.widgets.B).toMatchObject({ status: "flags", c: { tiny: 1, note: 1 }, ids: ["tiny-B-1"] });
    expect(r.totals).toMatchObject({ widgets: 2, frames: 6, issues: 2, withIssues: 1, flags: 1, looks: 1, notes: 1, durationMs: 60_000 });
  });
  it("leaves out accepted findings and fixed notes", () => {
    const r = run(NOW, [f("overflow", "A", 1, { accepted: true }), f("note", "A", 1, { status: "fixed" })]);
    expect(r.widgets.A).toMatchObject({ status: "clean", c: {}, ids: [] });
  });
  it("marks a cancelled run with how far it got", () => {
    expect(run(NOW, [], ["A"], { cancelled: 41 }).cancelled).toBe(41);
    expect(run(NOW).cancelled).toBeUndefined();
  });
});

describe("statusOf", () => {
  it("ranks an issue over a flag or a looks read over an unsettled frame", () => {
    expect(statusOf({ unsettled: 1 })).toBe("unsettled");
    expect(statusOf({ unsettled: 1, wasted: 2 })).toBe("flags");
    expect(statusOf({ empty: 1, bleed: 1 })).toBe("issues");
    expect(statusOf({ note: 3 })).toBe("clean");
  });
});

describe("storage", () => {
  it("round-trips a history and ignores text that is not one", () => {
    const state: RunsState = { runs: [run(NOW, [f("flag", "A")])], baseline: "" };
    const withBase = withBaseline(state, state.runs[0].id);
    expect(parseRuns(serializeRuns(withBase))).toEqual(withBase);
    for (const bad of [null, "", "nope", "[]", '{"runs":"x"}', '{"runs":[{"id":1}]}']) expect(parseRuns(bad).runs).toEqual([]);
  });
  it("drops a baseline that names no run", () => {
    expect(parseRuns(JSON.stringify({ runs: [], baseline: "gone" })).baseline).toBe("");
  });
});

describe("pruneRuns", () => {
  it("drops runs older than 30 days but keeps the baseline", () => {
    const old = run(NOW - 31 * DAY);
    const older = run(NOW - 40 * DAY);
    const state = withBaseline({ runs: [run(NOW), old, older], baseline: "" }, old.id);
    const out = pruneRuns(state, NOW);
    expect(out.runs.map((r) => r.at)).toEqual([NOW, old.at]);
    expect(out.baseline).toBe(old.id);
  });
  it("drops the oldest first to fit the size, never the newest or the baseline", () => {
    const many = Array.from({ length: 6 }, (_, i) => run(NOW - i * 1000, Array.from({ length: 40 }, (_, n) => f("overflow", "A", n + i * 100))));
    const one = JSON.stringify(many[0]).length;
    const kept = pruneRuns(withBaseline({ runs: many, baseline: "" }, many[5].id), NOW, { maxBytes: one * 3 });
    expect(kept.runs.length).toBeLessThan(6);
    expect(kept.runs[0].at).toBe(NOW);
    expect(kept.runs.some((r) => r.id === many[5].id)).toBe(true);
    expect(kept.runs.map((r) => r.at)).toEqual([...kept.runs.map((r) => r.at)].sort((a, b) => b - a));
  });
  it("keeps the newest run even when it alone is over the limit", () => {
    expect(pruneRuns({ runs: [run(NOW, [f("flag", "A")])], baseline: "" }, NOW, { maxBytes: 10 }).runs).toHaveLength(1);
  });
});

describe("withRun", () => {
  it("adds newest first and replaces a run of the same id", () => {
    const a = run(NOW - 1000);
    const b = run(NOW);
    const s = withRun(withRun({ runs: [], baseline: "" }, a, NOW), b, NOW);
    expect(s.runs.map((r) => r.id)).toEqual([b.id, a.id]);
    expect(withRun(s, a, NOW).runs).toHaveLength(2);
  });
});

describe("createRunsStore", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  it("keeps what it is given in the storage and tells its listeners", () => {
    const m = memory();
    const store = createRunsStore(m, () => NOW);
    let told = 0;
    store.subscribe(() => told++);
    const r = run(NOW, [f("flag", "A")]);
    store.add(r);
    store.setBaseline(r.id);
    expect(told).toBe(2);
    expect(parseRuns(m.data.get(RUNS_KEY)!)).toEqual({ runs: [r], baseline: r.id });
    expect(createRunsStore(m, () => NOW).get().baseline).toBe(r.id);
  });
  it("drops the oldest run when the storage refuses a write", () => {
    const m = memory();
    let full = true;
    const store = createRunsStore({ getItem: m.getItem, setItem: (k, v) => (full && v.includes('"r2"') ? (full = false, (() => { throw new Error("quota"); })()) : m.setItem(k, v)) }, () => NOW);
    store.add({ ...run(NOW - 5000), id: "r1" });
    store.add({ ...run(NOW), id: "r2" });
    expect(store.get().runs.map((r) => r.id)).toEqual(["r2"]);
  });
  it("works without a storage", () => {
    const store = createRunsStore(undefined, () => NOW);
    store.add(run(NOW));
    expect(store.get().runs).toHaveLength(1);
  });
});

describe("diffRuns", () => {
  it("compares by finding id over the widgets both runs covered", () => {
    const base = run(NOW - DAY, [f("overflow", "A", 1), f("overflow", "A", 2), f("flag", "B"), f("tiny", "C")], ["A", "B", "C"]);
    const now = run(NOW, [f("overflow", "A", 1), f("overflow", "A", 3), f("bleed", "B"), f("flag", "B"), f("flag", "D")], ["A", "B", "D"]);
    const d = diffRuns(now, base);
    expect(Object.fromEntries(d.added)).toEqual({ A: 1, B: 1 });
    expect(Object.fromEntries(d.fixed)).toEqual({ A: 1 });
    // C was not in the new run and D not in the old one: neither is fixed nor new
    expect([d.addedTotal, d.fixedTotal]).toEqual([2, 1]);
  });
});

describe("rows", () => {
  const r = run(NOW, [f("overflow", "B"), f("flag", "A"), f("tiny", "C"), f("note", "D")], ["A", "B", "C", "D", "E"]);
  const all = { chip: "all", changed: false } as const;
  it("lists the worst widgets first", () => {
    expect(runRows(r, undefined, all).map((x) => x.id)).toEqual(["B", "A", "C", "D", "E"]);
  });
  it("filters by chip, by kind and by what changed", () => {
    expect(runRows(r, undefined, { ...all, chip: "issues" }).map((x) => x.id)).toEqual(["B"]);
    expect(runRows(r, undefined, { ...all, chip: "looks" }).map((x) => x.id)).toEqual(["C"]);
    expect(runRows(r, undefined, { ...all, kind: "flag" }).map((x) => x.id)).toEqual(["A"]);
    const base = run(NOW - DAY, [f("flag", "A")], ["A", "B"]);
    expect(runRows(r, diffRuns(r, base), { ...all, changed: true }).map((x) => [x.id, x.added, x.fixed])).toEqual([["B", 1, 0]]);
  });
  it("counts what each chip lists", () => {
    expect(chipTotals(r)).toEqual({ all: 5, issues: 1, flags: 1, looks: 1, notes: 1 });
  });
});

describe("days", () => {
  it("groups by local day, newest first", () => {
    const runs = [run(NOW - 2 * 3_600_000), run(NOW - DAY), run(NOW - 5 * DAY)];
    expect(groupByDay(runs, NOW).map((g) => [g.group, g.runs.length])).toEqual([["Today", 1], ["Yesterday", 1], ["Earlier", 1]]);
  });
  it("writes a time, with the date for an earlier run", () => {
    expect(timeText(new Date(2026, 11, 13, 9, 5).getTime(), NOW)).toBe("09:05");
    expect(timeText(new Date(2026, 11, 12, 9, 10).getTime() - DAY, NOW)).toBe("11 Dec 09:10");
  });
  it("writes a duration", () => {
    expect([durationText(42_000), durationText(192_000)]).toEqual(["42 s", "3 min 12 s"]);
  });
});
