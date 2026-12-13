import { describe, expect, it, vi } from "vitest";
import { DEFAULT_QA_URL, type Finding, type Frame, type Summary } from "@/qa/engine";
import type { Capture } from "@/qa/capture";
import { CAPTURE_MS, captureSearch, capturePathHere, NO_CAPTURE, setWindowCapture } from "@/qa/capture";
import { arrowHead, scaleMarkup } from "@/qa/capture/markup";
import { diffStates, noteFrames, type FrameState } from "@/qa/capture/proof";
import { ANSWER_MARGIN_MS, captureBudget, CAPTURE_MIN_MS, deadlineOf, SHOT_DEFAULT, shotKeys, shotsOf, SHOTS_MAX_BYTES, TIME_UP } from "@/qa/capture/shots";
import { boxSelector, lazy, qaShot, SHOT_ENDPOINT, shotHandler, shotProblem, type Shot as DevShot } from "@/qa/capture/shot-dev";
import { dispatch, type RelayPage } from "@/qa/page/relay";

// captureFrame's pieces (4.5) and what the agent's tools get from them (4.6): qa_shot's frames and images, a proposal's proof, a note's
// markup. The native and Playwright captures themselves run in the app's window and under `npm run dev`; here, what is around them.

const frame = (key: string, cols: number, rows: number): Frame => ({ key, widget: key.split("@")[0], canvas: "sizes", span: { cols, rows }, px: { w: 100, h: 40 }, cell: { w: 50, h: 40 }, panel: {} as Frame["panel"], below: false });
const captured = (bytes: number): Capture => ({ ok: true, png: new Uint8Array(bytes).fill(1), path: "native", width: 125, height: 50, dpr: 1.25 });

describe("the address a copy takes its picture at", () => {
  it("drops the rail screen and Compare's columns, so the copy opens on the canvas with its frames shown", () => {
    expect(captureSearch("?qa&w=NowPlaying&canvas=screen&sel=NowPlaying%402x1&view=agent")).toBe("?qa&w=NowPlaying&canvas=screen&sel=NowPlaying%402x1");
    expect(captureSearch("?qa&w=Fans&view=compare&cmp=look&cols=classic,deck&look=deck")).toBe("?qa&w=Fans&look=deck");
    expect(captureSearch("?qa&view=notes")).toBe("?qa");
    expect(captureSearch("?qa&w=Clock&data=stress")).toBe("?qa&w=Clock&data=stress");
    // the rest as written, not encoded again: the window compares its levers with the tab's as text
    const levers = "?qa&w=StatusBar&panel=1920x550/12x12/4,4&spans=1x1,2x1&settings=%7B%22showTitle%22%3Afalse%7D";
    expect(captureSearch(`${levers}&view=runs`)).toBe(levers);
  });
});

describe("where a capture is taken", () => {
  it("is native in the app's Widget QA window, Playwright under dev, the window for a tab of the app that has one, and nowhere else", () => {
    expect(capturePathHere(true)).toBe("playwright");
    expect(capturePathHere(false)).toBeUndefined();
    // the app's server says it takes a tab's pictures in its window (its stream's hello)
    setWindowCapture(true);
    try {
      expect(capturePathHere(false)).toBe("window");
      expect(capturePathHere(true)).toBe("playwright");
    } finally {
      setWindowCapture(false);
    }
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
    expect(capture).toHaveBeenCalledWith("Clock@2x4", CAPTURE_MS);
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

  it("qa_capture is the QA window's: it takes the tab's frame as the tab shows it and answers the PNG, or why not", async () => {
    const ask = { frameKey: "Clock@2x4", search: "?qa&w=Clock&look=tui", tweaks: [{ path: [0], part: "num", style: "font-size: 18px !important" }], timeoutMs: 15_000 };
    await expect(dispatch({ tool: "qa_capture", args: ask }, page())).rejects.toThrow("only Widget QA's window");
    const captureAs = vi.fn(async () => captured(6));
    const shot = (await dispatch({ tool: "qa_capture", args: ask }, page({ captureAs }))).result;
    expect(captureAs).toHaveBeenCalledWith(ask);
    expect(shot).toEqual({ png: "AQEBAQEB", width: 125, height: 50, dpr: 1.25, path: "native" });
    const refused = page({ captureAs: async () => ({ ok: false, why: "the tweaked num is not drawn the same way here" }) });
    await expect(dispatch({ tool: "qa_capture", args: ask }, refused)).rejects.toThrow("not drawn the same way here");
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

  it("takes the frame's tweaks with the ask, as child paths, parts and inline styles, and nothing else", () => {
    const ask = { search: "?qa&w=Clock", frameKey: "Clock@2x4", dpr: 1, viewport: { w: 1600, h: 900 } };
    const tweak = { path: [0, 2], part: "num", style: "font-size: 18px !important;" };
    expect(shotProblem({ ...ask, tweaks: [tweak] })).toBeUndefined();
    expect(shotProblem({ ...ask, tweaks: [] })).toBeUndefined();
    expect(shotProblem({ ...ask, tweaks: "font-size: 18px" })).toContain("tweaks");
    expect(shotProblem({ ...ask, tweaks: Array(25).fill(tweak) })).toContain("tweaks");
    for (const bad of [{ ...tweak, path: [-1] }, { ...tweak, path: ["0"] }, { ...tweak, part: "" }, { ...tweak, style: "x".repeat(2001) }, { ...tweak, script: "x" }]) expect(shotProblem({ ...ask, tweaks: [bad] }), JSON.stringify(bad)).toContain("a tweak is");
  });
});

describe("a capture call's time budget", () => {
  it("is the command's deadline less the margin to answer, each capture the step or what is left, and none below the least", () => {
    expect(deadlineOf(100_000)).toBe(100_000 - ANSWER_MARGIN_MS);
    expect(deadlineOf(undefined)).toBeUndefined();
    expect(captureBudget(undefined)).toBe(CAPTURE_MS);
    expect(captureBudget(100_000, () => 0)).toBe(CAPTURE_MS);
    expect(captureBudget(100_000, () => 95_000)).toBe(5_000);
    expect(captureBudget(100_000, () => 100_000 - CAPTURE_MIN_MS)).toBe(CAPTURE_MIN_MS);
    expect(captureBudget(100_000, () => 100_000 - CAPTURE_MIN_MS + 1)).toBeUndefined();
    expect(captureBudget(100_000, () => 120_000)).toBeUndefined();
  });

  it("gives the frames taken by the deadline and says why each left over was left out, instead of timing out with none", async () => {
    let clock = 0;
    const capture = vi.fn(async (_key: string, _ms?: number): Promise<Capture> => {
      clock += 20_000;
      return captured(10);
    });
    const shots = await shotsOf(["A@1x1", "B@1x1", "C@1x1", "D@1x1"], capture, 45_000, () => clock);
    expect(shots.map((s) => [s.frameKey, s.png ? "image" : s.none])).toEqual([["A@1x1", "image"], ["B@1x1", "image"], ["C@1x1", "image"], ["D@1x1", TIME_UP]]);
    // a capture is never given more than the time left
    expect(capture.mock.calls.map((c) => c[1])).toEqual([CAPTURE_MS, CAPTURE_MS, 5_000]);
  });

  it("is taken from the command's expiresAt by qa_shot and qa_proof", async () => {
    const capture = vi.fn(async (_key: string, _ms?: number): Promise<Capture> => captured(10));
    const page: RelayPage = {
      url: () => DEFAULT_QA_URL,
      open: async () => ({ state: {} }),
      checkVisible: async () => ({}) as Summary,
      startCheckAll: () => ({ started: false, state: "idle", running: false, done: 0, total: 0 }),
      findings: () => ({ state: {}, findings: [], text: "", all: {} as never }),
      shot: () => ({ command: undefined, frames: [] }),
      capture,
    };
    // 0.5 s left of the command's time once the margin to answer is kept: no time to capture either frame
    const shot = (await dispatch({ tool: "qa_shot", args: { frames: ["Clock@2x1", "Clock@4x2"] }, expiresAt: 4_500 }, page, () => 0)).result as { shots: { none?: string }[] };
    expect(shot.shots.map((s) => s.none)).toEqual([TIME_UP, TIME_UP]);
    expect(capture).not.toHaveBeenCalled();
    // with its time, each is taken
    const timely = (await dispatch({ tool: "qa_shot", args: { frames: ["Clock@2x1"] }, expiresAt: 60_000 }, page, () => 0)).result as { shots: { png?: string }[] };
    expect(timely.shots[0].png).toEqual(expect.any(String));
    expect(capture).toHaveBeenCalledWith("Clock@2x1", CAPTURE_MS);
  });
});

describe("the dev server's capture handler", () => {
  const ask = { search: "?qa&w=Clock", frameKey: "Clock@2x1", dpr: 1, viewport: { w: 1600, h: 900 } };
  const headers = { "x-qa-notes": "1", host: "localhost:5173", origin: "http://localhost:5173", "sec-fetch-site": "same-origin" };
  const request = (over: { peer?: string; headers?: Record<string, string> } = {}) => ({
    method: "POST",
    socket: { remoteAddress: over.peer ?? "127.0.0.1" },
    headers: { ...headers, ...over.headers },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(ask));
    },
  });
  const respond = () => {
    const res = { statusCode: 0, body: "", headers: {} as Record<string, string> };
    return { res, out: { get statusCode() { return res.statusCode; }, set statusCode(v: number) { res.statusCode = v; }, setHeader: (n: string, v: string) => (res.headers[n.toLowerCase()] = v), end: (b?: string) => (res.body = b ?? "") } };
  };
  const shot: DevShot = { png: "AAAA", width: 2, height: 2 };

  it("shoots the address the dev server listens on, never the one the request names", async () => {
    const shoot = vi.fn(async () => shot);
    const handle = shotHandler({ base: () => "http://localhost:5173/", shoot });
    // Vite admits any IP-literal Host: this one names a machine on the network
    const { res, out } = respond();
    await handle(request({ headers: { host: "10.0.0.5:8080", origin: "http://10.0.0.5:8080" } }), out);
    expect(res.statusCode).toBe(200);
    expect(shoot).toHaveBeenCalledWith("http://localhost:5173/", ask);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    const none = respond();
    await shotHandler({ base: () => undefined, shoot })(request(), none.out);
    expect(none.res.statusCode).toBe(503);
  });

  it("answers a peer on this machine only, however the headers read", async () => {
    const shoot = vi.fn(async () => shot);
    const handle = shotHandler({ base: () => "http://localhost:5173/", shoot });
    for (const peer of ["192.168.1.20", "10.0.0.5", "::ffff:192.168.1.20"]) {
      const { res, out } = respond();
      await handle(request({ peer }), out);
      expect([peer, res.statusCode]).toEqual([peer, 403]);
    }
    const unknown = respond();
    await handle({ ...request(), socket: undefined }, unknown.out);
    expect(unknown.res.statusCode).toBe(403);
    expect(shoot).not.toHaveBeenCalled();
    for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const { res, out } = respond();
      await handle(request({ peer }), out);
      expect(res.statusCode).toBe(200);
    }
  });

  it("takes one capture at a time: a second while one is under way is refused, and the next one after it goes", async () => {
    let release: (s: DevShot) => void = () => undefined;
    const shoot = vi.fn(() => new Promise<DevShot>((r) => (release = r)));
    const handle = shotHandler({ base: () => "http://localhost:5173/", shoot });
    const first = respond();
    const running = handle(request(), first.out);
    await vi.waitFor(() => expect(shoot).toHaveBeenCalled());
    const second = respond();
    await handle(request(), second.out);
    expect(second.res.statusCode).toBe(429);
    release(shot);
    await running;
    expect(first.res.statusCode).toBe(200);
    const third = respond();
    const again = handle(request(), third.out);
    await vi.waitFor(() => expect(shoot).toHaveBeenCalledTimes(2));
    release(shot);
    await again;
    expect(third.res.statusCode).toBe(200);
    // a capture that fails frees the slot too
    shoot.mockRejectedValueOnce(new Error("no browser"));
    await expect(handle(request(), respond().out)).rejects.toThrow("no browser");
    const last = respond();
    const done = handle(request(), last.out);
    await vi.waitFor(() => expect(shoot).toHaveBeenCalledTimes(4));
    release(shot);
    await done;
    expect(last.res.statusCode).toBe(200);
  });

  it("starts its browser again after one that failed to start, and finds a zone's box as the page does", async () => {
    const make = vi.fn().mockRejectedValueOnce(new Error("browsers are not installed")).mockResolvedValue("browser");
    const get = lazy<string>(make);
    await expect(get()).rejects.toThrow("not installed");
    expect(await get()).toBe("browser");
    expect(await get()).toBe("browser");
    expect(make).toHaveBeenCalledTimes(2);
    expect(boxSelector("Clock@zone:a1")).toBe('[data-qa2-box="Clock@zone:a1"], figure[data-qa-zone][data-qa2-frame="Clock@zone:a1"] > [data-zone-id]');
    expect(SHOT_ENDPOINT).toBe("/__qa/shot");
  });
});
