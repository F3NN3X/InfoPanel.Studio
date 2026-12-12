import { describe, expect, it, vi } from "vitest";
import { DEFAULT_QA_URL, type Finding, type Frame, type Summary } from "@/qa/engine";
import type { Capture } from "@/qa/capture";
import { capturePathHere, NO_CAPTURE } from "@/qa/capture";
import { arrowHead, scaleMarkup } from "@/qa/capture/markup";
import { diffStates, noteFrames, type FrameState } from "@/qa/capture/proof";
import { SHOT_DEFAULT, shotKeys, shotsOf, SHOTS_MAX_BYTES } from "@/qa/capture/shots";
import { qaShot, shotProblem } from "@/qa/capture/shot-dev";
import { dispatch, type RelayPage } from "@/qa/page/relay";

// captureFrame's pieces (4.5) and what Claude's tools get from them (4.6): qa_shot's frames and images, a proposal's proof, a note's
// markup. The native and Playwright captures themselves run in the app's window and under `npm run dev`; here, what is around them.

const frame = (key: string, cols: number, rows: number): Frame => ({ key, widget: key.split("@")[0], canvas: "sizes", span: { cols, rows }, px: { w: 100, h: 40 }, cell: { w: 50, h: 40 }, panel: {} as Frame["panel"], below: false });
const captured = (bytes: number): Capture => ({ ok: true, png: new Uint8Array(bytes).fill(1), path: "native", width: 125, height: 50, dpr: 1.25 });

describe("where a capture is taken", () => {
  it("is native in the app's Widget QA window, Playwright under dev, and nowhere else", () => {
    expect(capturePathHere(true)).toBe("playwright");
    expect(capturePathHere(false)).toBeUndefined();
    const w = globalThis as { window?: unknown };
    w.window = { __TAURI_INTERNALS__: { metadata: { currentWindow: { label: "qa" } } } };
    try {
      expect(capturePathHere(false)).toBe("native");
    } finally {
      delete w.window;
    }
  });
});

describe("qa_shot's frames", () => {
  const shown = [{ key: "Clock@1x2" }, { key: "Clock@2x4" }, { key: "Clock@3x4" }, { key: "Clock@4x6" }, { key: "Clock@6x6" }];
  it("are those asked for, else the flagged ones shown, else the first shown", () => {
    expect(shotKeys(["Clock@4x6"], [], shown)).toEqual(["Clock@4x6"]);
    expect(shotKeys(undefined, [{ frameKey: "Clock@2x4" }, { frameKey: "Clock@2x4" }, { frameKey: "Gone@1x1" }], shown)).toEqual(["Clock@2x4"]);
    expect(shotKeys(undefined, [], shown)).toHaveLength(SHOT_DEFAULT);
  });

  it("each carry the image as base64 or why there is none, and leave an image out past the page's answer cap", async () => {
    const capture = vi.fn(async (key: string): Promise<Capture> => (key === "Clock@1x2" ? { ok: false, why: "not drawn" } : captured(key === "Clock@6x6" ? SHOTS_MAX_BYTES : 30)));
    const shots = await shotsOf(["Clock@1x2", "Clock@2x4", "Clock@6x6"], capture);
    expect(shots[0]).toEqual({ frameKey: "Clock@1x2", none: "not drawn" });
    expect(shots[1]).toEqual({ frameKey: "Clock@2x4", width: 125, height: 50, dpr: 1.25, path: "native", png: Buffer.from(new Uint8Array(30).fill(1)).toString("base64") });
    expect(shots[2].png).toBeUndefined();
    expect(shots[2].none).toContain("ask for it on its own");
  });
});

describe("the relay's capture commands", () => {
  const summary = { total: 1, fixed: 0, byKind: {}, bySeverity: {} } as unknown as Summary;
  const findings = [{ id: "o", kind: "overflow", severity: "error", widget: "Clock", frameKey: "Clock@2x4", title: "Clipped" }] as Finding[];
  const page = (over: Partial<RelayPage> = {}): RelayPage => ({
    url: () => DEFAULT_QA_URL,
    open: async () => ({ state: {} }),
    checkVisible: async () => summary,
    startCheckAll: () => ({ started: false, state: "idle", running: false, done: 0, total: 0 }),
    findings: () => ({ state: {}, findings, text: "", all: { state: "idle", running: false, done: 0, total: 0, summary } }),
    shot: () => ({ command: "node tools/qa/report.mjs --module Clock", frames: [{ key: "Clock@2x4", label: "2x4", px: "310x172" }] }),
    ...over,
  });

  it("qa_shot returns each frame's image with the repro command, and says why where the page has no capture", async () => {
    const capture = vi.fn(async () => captured(20));
    const shot = (await dispatch({ tool: "qa_shot", args: { frames: ["Clock@2x4"] } }, page({ capture }))).result as { command: string; note: string; shots: { frameKey: string; png?: string }[] };
    expect(capture).toHaveBeenCalledWith("Clock@2x4");
    expect(shot.command).toBe("node tools/qa/report.mjs --module Clock");
    expect(shot.shots[0]).toMatchObject({ frameKey: "Clock@2x4", path: "native", png: expect.any(String) });
    expect(shot.note).toContain("as this page drew it");
    const none = (await dispatch({ tool: "qa_shot", args: {} }, page())).result as { note: string; shots: { frameKey: string; none?: string }[] };
    expect(none.shots).toEqual([{ frameKey: "Clock@2x4", none: NO_CAPTURE }]);
    expect(none.note).toContain("cannot capture");
  });

  it("qa_proof needs a page that draws and captures frames, and one with no frame of the note drawn says so", async () => {
    await expect(dispatch({ tool: "qa_proof", args: { widget: "Clock", span: "2x4" } }, page())).rejects.toThrow("no proof");
    const drawn = page({ frames: () => [frame("Other@2x4", 2, 4)], capture: async () => captured(10) });
    await expect(dispatch({ tool: "qa_proof", args: { widget: "Clock", span: "2x4" } }, drawn)).rejects.toThrow("no frame of the note is drawn");
  });
});

describe("a proposal's proof", () => {
  it("is on the frames the note is on: its span's, its view's, or every one of the widget's", () => {
    const frames = [frame("Clock@2x1", 2, 1), frame("Clock@4x2", 4, 2), frame("Timer@2x1", 2, 1)];
    expect(noteFrames(frames, "Clock", "2x1").map((f) => f.key)).toEqual(["Clock@2x1"]);
    expect(noteFrames(frames, "Clock", "*").map((f) => f.key)).toEqual(["Clock@2x1", "Clock@4x2"]);
    expect(noteFrames(frames, "Clock", "view:gauge", (k) => (k === "Clock@4x2" ? "gauge" : undefined)).map((f) => f.key)).toEqual(["Clock@4x2"]);
  });

  it("says in a line which findings went and came and what the parts changed, and names a frame not read before the fix", () => {
    const before: FrameState = { frameKey: "Clock@2x1", findings: ["overflow-1", "flag-2"], parts: { value: { box: "80x20 at 4,2", font: "14px 400 Geist", colour: "rgb(1, 2, 3)" }, unit: { box: "10x8 at 90,6", font: "9px 400 Geist", colour: "rgb(1, 2, 3)" } }, colours: { "Clock@2x1|0|color": "rgb(1, 2, 3)" } };
    const after: FrameState = { ...before, findings: ["flag-2"], parts: { value: { ...before.parts.value, font: "18px 400 Geist" } }, colours: { "Clock@2x1|0|color": "rgb(9, 9, 9)" } };
    const diff = diffStates([before, undefined], [after, { ...after, frameKey: "Clock@4x2" }]);
    expect(diff.gone).toEqual(["overflow-1"]);
    expect(diff.added).toEqual([]);
    expect(diff.changes).toEqual(["Clock@2x1 value: font 14px 400 Geist → 18px 400 Geist", "Clock@2x1 unit: gone"]);
    expect(diff.summary).toBe("1 finding gone · value: font 14px 400 Geist → 18px 400 Geist · unit: gone · no new findings · 1 frame not read before the fix");
    expect(diff.colours).toEqual([{ frame: "Clock@2x1", changed: 1, sample: ["#0 color: rgb(1, 2, 3) -> rgb(9, 9, 9)"] }]);
    expect(diff.unread).toEqual(["Clock@4x2"]);
    expect(diffStates([after], [{ ...after, findings: ["flag-2", "overflow-9"] }]).summary).toBe("1 new finding");
  });
});

describe("a note's markup on its capture", () => {
  it("scales from the frame's px to the image's, and an arrow's head points back along it", () => {
    expect(scaleMarkup({ boxes: [{ x: 10, y: 4, w: 20, h: 8 }] }, 1.25)).toEqual({ boxes: [{ x: 12.5, y: 5, w: 25, h: 10 }], arrows: [] });
    const [a, b] = arrowHead({ x1: 0, y1: 0, x2: 10, y2: 0 }, 4);
    expect(a[0]).toBeLessThan(10);
    expect(b[0]).toBeLessThan(10);
    expect(Math.sign(a[1])).toBe(-Math.sign(b[1]));
  });
});

describe("the dev server's Playwright capture", () => {
  it("takes the page's own ?qa address, a frame key, a viewport and DPR, and nothing else", () => {
    const ask = { search: "?qa&w=Clock&panel=1920x550/12x12", frameKey: "Clock@2x4", dpr: 1.25, viewport: { w: 1600, h: 900 } };
    expect(shotProblem(ask)).toBeUndefined();
    expect(shotProblem({ ...ask, search: "?studio" })).toContain("?qa address");
    expect(shotProblem({ ...ask, search: "//evil.example/?qa" })).toContain("?qa address");
    expect(shotProblem({ ...ask, frameKey: "Clock@<b>" })).toContain("frameKey");
    expect(shotProblem({ ...ask, dpr: 40 })).toContain("dpr");
    expect(shotProblem({ ...ask, viewport: { w: 10, h: 10 } })).toContain("viewport");
    expect(qaShot()).toMatchObject({ name: "qa-shot", apply: "serve" });
  });
});
