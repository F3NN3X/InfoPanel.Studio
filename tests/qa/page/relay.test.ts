import { describe, expect, it, vi } from "vitest";
import { DEFAULT_QA_URL, type Finding, type Summary } from "@/qa/engine";
import { checkScope, dispatch, FINDINGS_LISTED, openChange, runInScope, type RelayPage } from "@/qa/page/relay";

// The agent's relayed commands (sidegrid-server qa_channel.rs → src/qa/page/use-agent.ts): each tool runs one page action, with the page's own
// state, store and engine, and answers with what it did.
const summary: Summary = { total: 2, fixed: 0, accepted: 0, byKind: { overflow: 1, bleed: 0, flag: 0, empty: 0, note: 1, unsettled: 0, truncated: 0, tiny: 0, wasted: 0, stacked: 0 }, bySeverity: { error: 1, warn: 0, info: 1 } };
const findings: Finding[] = [
  { id: "o", kind: "overflow", severity: "error", widget: "Clock", frameKey: "Clock@2x1", title: "Clipped", issue: "clipped", edges: ["right"], dx: 6, dy: 0 },
  { id: "n", kind: "note", severity: "info", widget: "Clock", frameKey: "Clock@2x1", title: "Too tight.", evidence: "2x1" },
];

function fakePage(url = DEFAULT_QA_URL): RelayPage & { [K in keyof RelayPage]: ReturnType<typeof vi.fn> } {
  return {
    url: vi.fn(() => url),
    open: vi.fn(async () => ({ state: { w: "Clock" } })),
    checkVisible: vi.fn(async () => summary),
    startCheckAll: vi.fn(() => ({ started: true, state: "starting" as const, running: true, done: 0, total: 40 })),
    findings: vi.fn(() => ({ state: { w: "Clock" }, findings, text: "Widget QA · Clock", all: { state: "done" as const, running: false, done: 40, total: 40, summary: { ...summary, total: 9 } } })),
    shot: vi.fn(() => ({ command: "node tools/qa/report.mjs --module Clock", frames: [{ key: "Clock@2x1", label: "2x1", px: "315×42 px" }] })),
  };
}

describe("watch mode in qa_findings", () => {
  it("returns what the last hot reload changed as changedSinceReload, and nothing where there was none", async () => {
    const page = fakePage();
    expect((await dispatch({ tool: "qa_findings", args: {} }, page)).result).not.toHaveProperty("changedSinceReload");
    const reloaded = { widget: "Clock", files: ["Clock.tsx"], at: 1, summary: "Clock reloaded (Clock.tsx): 1 finding gone · no new findings", gone: ["overflow-1a2b3c4d"], added: [], changes: [] };
    const result = (await dispatch({ tool: "qa_findings", args: { kinds: ["note"] } }, { ...page, reloaded: () => reloaded })).result as { changedSinceReload: unknown };
    expect(result.changedSinceReload).toEqual(reloaded);
  });
});

describe("the relay's commands", () => {
  it("opens a widget on its Sizes (or the canvas asked), a layout's page on Screen, with a Panel, a Look's variant and data", () => {
    expect(openChange({ widget: "Clock" }, DEFAULT_QA_URL)).toEqual({ w: "Clock", canvas: "sizes" });
    expect(openChange({ widget: "Clock" }, { ...DEFAULT_QA_URL, canvas: "free" })).toEqual({ w: "Clock", canvas: "free" });
    expect(openChange({ widget: "Clock" }, { ...DEFAULT_QA_URL, canvas: "screen" })).toEqual({ w: "Clock", canvas: "sizes" });
    expect(openChange({ widget: "Clock", canvas: "free" }, DEFAULT_QA_URL)).toEqual({ w: "Clock", canvas: "free" });
    // the app's surfaces: the canvas alone, the entry by name (whatever canvas is open), and a widget from Surfaces back to Sizes
    expect(openChange({ canvas: "surfaces" }, DEFAULT_QA_URL)).toEqual({ canvas: "surfaces" });
    expect(openChange({ widget: "AppSurfaces" }, { ...DEFAULT_QA_URL, canvas: "free" })).toEqual({ w: "AppSurfaces", canvas: "surfaces" });
    expect(openChange({ widget: "Clock" }, { ...DEFAULT_QA_URL, canvas: "surfaces" })).toEqual({ w: "Clock", canvas: "sizes" });
    expect(openChange({ layout: "my-default", page: 2 }, DEFAULT_QA_URL)).toEqual({ canvas: "screen", layout: "my-default", page: 2 });
    expect(openChange({ layout: "my-default" }, DEFAULT_QA_URL)).toEqual({ canvas: "screen", layout: "my-default", page: 1 });
    expect(openChange({ panel: "1920x550/12x12", look: "tui/dark", data: "stress" }, DEFAULT_QA_URL)).toEqual({ panel: "1920x550/12x12", look: "tui", variant: "dark", data: "stress" });
    expect(openChange({ look: "" }, DEFAULT_QA_URL)).toEqual({ look: "", variant: "" });
    // a layout opens its Screen whatever canvas is asked with it
    expect(openChange({ layout: "my-default", canvas: "free" }, DEFAULT_QA_URL)).toEqual({ canvas: "screen", layout: "my-default", page: 1 });
  });

  it("maps each tool to its page action and answers with what it did", async () => {
    const page = fakePage();
    expect(await dispatch({ tool: "qa_open", args: { widget: "Clock" } }, page)).toEqual({ result: { w: "Clock" }, after: undefined });
    expect(page.open).toHaveBeenCalledWith({ w: "Clock", canvas: "sizes" });

    expect(await dispatch({ tool: "qa_check", args: {} }, page)).toEqual({ result: { scope: "visible", summary } });
    // Check all answers at once, started; qa_findings tells its progress and counts
    expect(await dispatch({ tool: "qa_check", args: { scope: "all" } }, page)).toEqual({ result: { scope: "all", started: true, state: "starting", running: true, done: 0, total: 40 } });
    expect(page.checkVisible).toHaveBeenCalledTimes(1);
    expect(page.startCheckAll).toHaveBeenCalledTimes(1);

    const all = (await dispatch({ tool: "qa_findings", args: {} }, page)).result as { findings: Finding[]; text: string; summary: Summary };
    expect(all.findings).toEqual(findings);
    // an issue's sub-kind, edges and amount reach the agent as they are
    expect(all.findings[0]).toMatchObject({ issue: "clipped", edges: ["right"], dx: 6, dy: 0 });
    expect(all.text).toBe("Widget QA · Clock");
    expect((all as unknown as { all: { done: number; summary: Summary } }).all).toMatchObject({ done: 40, summary: { total: 9 } });
    const notes = (await dispatch({ tool: "qa_findings", args: { kinds: ["note"] } }, page)).result as { findings: Finding[]; summary: Summary };
    expect(notes.findings.map((f) => f.id)).toEqual(["n"]);
    // the looks reads run only when a looks kind is asked for
    expect(page.findings).toHaveBeenLastCalledWith(undefined);
    await dispatch({ tool: "qa_findings", args: { kinds: ["overflow", "tiny"] } }, page);
    expect(page.findings).toHaveBeenLastCalledWith({ looks: true });
    expect(notes.summary.byKind).toMatchObject({ note: 1, overflow: 0 });

    const shot = (await dispatch({ tool: "qa_shot", args: {} }, page)).result as { command: string; frames: unknown[]; note: string };
    expect(shot.command).toBe("node tools/qa/report.mjs --module Clock");
    expect(shot.frames).toHaveLength(1);
    expect(shot.note).toContain("cannot capture");
    // the app's surfaces have no repro command, and the answer says so
    page.shot = vi.fn(() => ({ command: undefined, frames: [] }));
    const none = (await dispatch({ tool: "qa_shot", args: {} }, page)).result as { command?: string; note: string };
    expect(none).not.toHaveProperty("command");
    expect(none.note).toContain("no repro command");
    // a page that can capture says why each frame has no picture, not that it cannot capture
    page.shot = vi.fn(() => ({ command: "node tools/qa/report.mjs --module Clock", frames: [] }));
    const capturing = { ...page, capture: vi.fn(async () => ({ ok: false as const, why: "Clock@2x2 is not drawn on the page now" })) };
    const why = (await dispatch({ tool: "qa_shot", args: { frames: ["Clock@2x2"] } }, capturing)).result as { note: string };
    expect(why.note).toBe("No picture: Clock@2x2 is not drawn on the page now.");
  });

  it("lists at most FINDINGS_LISTED findings, saying how many more, and counts every one", async () => {
    const page = fakePage();
    const many = Array.from({ length: FINDINGS_LISTED + 5 }, (_, i): Finding => ({ ...findings[0], id: `o${i}` }));
    page.findings.mockReturnValueOnce({ state: {}, findings: many, text: "t", all: { state: "idle", running: false, done: 0, total: 0, summary } });
    const r = (await dispatch({ tool: "qa_findings", args: {} }, page)).result as { findings: Finding[]; more: number; summary: Summary };
    expect([r.findings.length, r.more, r.summary.total]).toEqual([FINDINGS_LISTED, 5, FINDINGS_LISTED + 5]);
  });

  it("reads a Check all run as idle once the scope it checked has changed, so done is never another scope's", () => {
    const scope = checkScope("tui//fixtures/1920x550/12x12/4,4", [[1, 1]], ["Clock", "Weather"]);
    const done = { state: "done" as const, total: 2, scope };
    expect(runInScope(done, scope)).toBe(done);
    for (const changed of [
      checkScope("tui//stress/1920x550/12x12/4,4", [[1, 1]], ["Clock", "Weather"]),
      checkScope("tui//fixtures/1024x600/12x6/4,4", [[1, 1]], ["Clock", "Weather"]),
      checkScope("tui//fixtures/1920x550/12x12/4,4", [[2, 1]], ["Clock", "Weather"]),
      checkScope("tui//fixtures/1920x550/12x12/4,4", [[1, 1]], ["Clock"]),
    ]) {
      expect(runInScope(done, changed)).toEqual({ state: "idle", total: 0, scope: changed });
      expect(runInScope({ ...done, state: "cancelled" }, changed).state).toBe("idle");
      expect(runInScope({ ...done, state: "running" }, changed).state).toBe("idle");
    }
    // a run waiting to start has no scope yet
    expect(runInScope({ state: "starting", total: 0, scope: "" }, scope).state).toBe("starting");
  });

  it("passes on a reload's after, and throws on a tool it does not know or a page that refused", async () => {
    const page = fakePage();
    const after = vi.fn();
    page.open.mockResolvedValueOnce({ state: { data: "stress", reloading: true }, after });
    expect((await dispatch({ tool: "qa_open", args: { data: "stress" } }, page)).after).toBe(after);
    page.open.mockRejectedValueOnce(new Error("no widget Nope"));
    await expect(dispatch({ tool: "qa_open", args: { widget: "Nope" } }, page)).rejects.toThrow("no widget Nope");
    await expect(dispatch({ tool: "qa_delete", args: {} }, page)).rejects.toThrow("no tool qa_delete");
  });
});
