import { describe, expect, it } from "vitest";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { DEFAULT_SPANS, fitOf, parseFree, parseSpans, planFrames, planSizesFor, planSurfaces, spanOf, spanSize } from "@/qa/engine/frames";
import { cellPx, DEFAULT_PANEL, panelOf, type Panel } from "@/qa/engine/panel";
import { buildScreen } from "@/qa/engine/screens";
import { SURFACES } from "@/qa/engine/surfaces";
import { SCREEN_TEMPLATES } from "@/lib/screen-templates/catalog";

const cpu = { id: "CpuMonitor", minCols: 2, minRows: 1 };
const sensors = fixtureSensors();

const myDefaultPanel = async (): Promise<Panel> => {
  const r = await buildScreen({ layout: "my-default" });
  if ("refused" in r) throw new Error(r.refused);
  return panelOf(r.profile);
};

describe("qa engine frame planner: sizes", () => {
  it("plans a widget at the classic spans, keyed <widget>@<span>, sized from the panel's cell", async () => {
    const { frames } = await planFrames({ canvas: "sizes", widget: cpu, panel: DEFAULT_PANEL, classic: true });
    expect(frames.map((f) => f.key)).toEqual(parseSpans(DEFAULT_SPANS).map(([c, r]) => `CpuMonitor@${c}x${r}`));
    const two = frames.find((f) => f.key === "CpuMonitor@2x1")!;
    const cell = cellPx(DEFAULT_PANEL);
    expect(two).toMatchObject({ widget: "CpuMonitor", canvas: "sizes", span: { cols: 2, rows: 1 }, cell, below: false });
    expect(two.px).toEqual({ w: 2 * 73 + 12, h: cell.h });
  });

  it("marks the spans under the widget's minimum", async () => {
    const { frames } = await planFrames({ canvas: "sizes", widget: cpu, panel: DEFAULT_PANEL, spans: [[1, 1], [1, 2], [2, 1], [4, 2]] });
    expect(frames.map((f) => [f.key, f.below])).toEqual([
      ["CpuMonitor@1x1", true],
      ["CpuMonitor@1x2", true],
      ["CpuMonitor@2x1", false],
      ["CpuMonitor@4x2", false],
    ]);
    const tall = await planFrames({ canvas: "sizes", widget: { id: "X", minRows: 2 }, panel: DEFAULT_PANEL, spans: [[3, 1]] });
    expect(tall.frames[0].below).toBe(true);
  });

  it("plans a span asked twice once, and the same keys on every plan", async () => {
    const input = { canvas: "sizes" as const, widget: cpu, panel: DEFAULT_PANEL, spans: [[2, 1], [2, 1], [3, 1]] as [number, number][] };
    const a = await planFrames(input);
    expect(a.frames.map((f) => f.key)).toEqual(["CpuMonitor@2x1", "CpuMonitor@3x1"]);
    expect((await planFrames(input)).frames).toEqual(a.frames);
  });

  it("draws nothing without a widget", async () => {
    expect((await planFrames({ canvas: "sizes", panel: DEFAULT_PANEL })).frames).toEqual([]);
    expect((await planFrames({ canvas: "free", panel: DEFAULT_PANEL, free: [300, 200] })).frames).toEqual([]);
  });

  it("sizes a span on MyDefault's 156x42 cell", async () => {
    const panel = await myDefaultPanel();
    const { frames } = await planFrames({ canvas: "sizes", widget: cpu, panel, spans: [[2, 2]] });
    const cell = cellPx(panel);
    expect(frames[0].px).toEqual({ w: spanSize(2, cell.w, panel.gap), h: spanSize(2, cell.h, panel.gap) });
  });
});

describe("qa engine frame planner: sizes that follow the panel", () => {
  it("judges a frame against the full and the one-line minimum in px", () => {
    // 2x1 on the 110 px grid: 228 x 110
    expect(fitOf(cpu, { w: 228, h: 110 })).toBe("full");
    expect(fitOf(cpu, { w: 400, h: 200 })).toBe("full");
    // a strip under 56 px tall, as wide as the minimum: one line
    expect(fitOf(cpu, { w: 315, h: 42 })).toBe("one-line");
    // too narrow for the minimum, too short for a line, or tall enough to be a card but under the minimum
    expect(fitOf(cpu, { w: 156, h: 42 })).toBe("below");
    expect(fitOf(cpu, { w: 315, h: 20 })).toBe("below");
    expect(fitOf(cpu, { w: 315, h: 80 })).toBe("below");
    // no minimum: one cell
    expect(fitOf(undefined, { w: 110, h: 110 })).toBe("full");
  });

  it("picks distinct spans from the cell shape of 156x42 cells, not 1x1 and 2x1 as one 1x3", async () => {
    const panel = await myDefaultPanel();
    const frames = planSizesFor({ id: "Clock", defaultSize: [2, 2] }, panel);
    const spans = frames.map((f) => `${f.span.cols}x${f.span.rows}`);
    expect(new Set(spans).size).toBe(spans.length);
    expect(spans.length).toBeGreaterThanOrEqual(4);
    // smallest first, and the targets include a strip one cell tall (42 px) and a roomy box
    const area = frames.map((f) => f.px.w * f.px.h);
    expect(area).toEqual([...area].sort((a, b) => a - b));
    expect(frames[0].px.h).toBeLessThan(56);
    expect(frames.every((f) => !f.below)).toBe(true);
  });

  it("drops a target under the minimum but keeps an owner's size, which is checked as the owner places the widget there", () => {
    const wide = { id: "Wide", minCols: 4, minRows: 2, defaultSize: [4, 2] as [number, number] };
    const frames = planSizesFor(wide, DEFAULT_PANEL, [{ screen: "Desk", panel: DEFAULT_PANEL, cols: 1, rows: 1 }]);
    expect(frames.find((f) => f.key === "Wide@1x1")).toMatchObject({ below: false, onScreen: "Desk" });
    expect(frames.filter((f) => f.below)).toEqual([]);
    expect(frames.some((f) => f.span.cols >= 4)).toBe(true);
  });

  it("greys the one-line strip of a widget with no one-line form, and checks it where the owner places the widget", async () => {
    const panel = await myDefaultPanel();
    const cell = cellPx(panel);
    const planner = { id: "DayPlanner", minCols: 2, minRows: 2, defaultSize: [3, 4] as [number, number], oneLine: false };
    expect(fitOf(planner, { w: 400, h: 42 })).toBe("no-one-line");
    expect(fitOf({ ...planner, oneLine: undefined }, { w: 400, h: 42 })).toBe("one-line");
    const plain = planSizesFor({ ...planner, oneLine: undefined }, panel);
    const none = planSizesFor(planner, panel);
    const strip = none.filter((f) => f.noOneLine);
    expect(strip.length).toBeGreaterThan(0);
    expect(strip.every((f) => f.below && !f.oneLine)).toBe(true);
    expect(plain.some((f) => f.oneLine && !f.below)).toBe(true);
    const onScreen = planSizesFor(planner, panel, [{ screen: "Desk", panel, cols: 3, rows: 1 }]).find((f) => f.onScreen === "Desk")!;
    expect(onScreen.below).toBe(false);
    expect(onScreen.px.h).toBeCloseTo(cell.h);
  });

  it("marks an owner's size that is also a target once, and projects it through the screen's px", () => {
    const desk = { ...DEFAULT_PANEL, width: 2048, height: 1200, gap: 12 };
    const frames = planSizesFor({ id: "Clock", defaultSize: [2, 2] }, DEFAULT_PANEL, [{ screen: "Desk", panel: desk, cols: 3, rows: 2 }]);
    expect(new Set(frames.map((f) => f.key)).size).toBe(frames.length);
    expect(frames.filter((f) => f.onScreen === "Desk")).toHaveLength(1);
  });

  it("keeps an explicit span list exact and in whole cells", async () => {
    const { frames } = await planFrames({ canvas: "sizes", widget: cpu, panel: DEFAULT_PANEL, spans: [[2, 1], [1, 1]] });
    expect(frames.map((f) => [f.key, f.below])).toEqual([["CpuMonitor@2x1", false], ["CpuMonitor@1x1", true]]);
  });
});

describe("qa engine frame planner: surfaces", () => {
  it("plans each of the app's surfaces at its px, keyed by surface and span, the rail as chrome", async () => {
    const { frames } = await planFrames({ canvas: "surfaces", panel: DEFAULT_PANEL });
    expect(frames.map((f) => f.surface)).toEqual(SURFACES.map((s) => s.id));
    const rail = frames[0];
    expect(rail).toMatchObject({ widget: "AppSurfaces", canvas: "surfaces", px: { w: 84, h: 1500 }, below: false, chrome: true });
    expect(rail.key).toBe(`AppSurfaces@surface:rail:${rail.span.cols}x${rail.span.rows}`);
    expect(frames.find((f) => f.surface === "toast")!.chrome).toBeUndefined();
    expect(new Set(frames.map((f) => f.key)).size).toBe(frames.length);
    // the same whichever widget is asked for: the surfaces are the app's
    expect((await planFrames({ canvas: "surfaces", widget: cpu, panel: DEFAULT_PANEL })).frames.map((f) => f.key)).toEqual(frames.map((f) => f.key));
  });
});

describe("qa engine frame planner: surfaces on another Panel", () => {
  it("keeps each surface's px and takes its span from the Panel's cell and gap", () => {
    const wide: Panel = { ...DEFAULT_PANEL, cols: 6, rows: 6, gap: 12 };
    const a = planSurfaces(DEFAULT_PANEL);
    const b = planSurfaces(wide);
    expect(b.map((f) => f.px)).toEqual(a.map((f) => f.px));
    expect(b.map((f) => f.surface)).toEqual(a.map((f) => f.surface));
    expect(b[0]).toMatchObject({ span: { cols: spanOf(84, b[0].cell.w, 12), rows: spanOf(1500, b[0].cell.h, 12) } });
  });
});

describe("qa engine frame planner: free", () => {
  it("keys a free frame by its px, keeps its px and places it on the nearest whole cells", async () => {
    const { frames } = await planFrames({ canvas: "free", widget: cpu, panel: DEFAULT_PANEL, free: [160, 90] });
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ key: "CpuMonitor@free:160x90", canvas: "free", px: { w: 160, h: 90 }, span: { cols: 2, rows: 1 }, below: false });
    const small = await planFrames({ canvas: "free", widget: cpu, panel: DEFAULT_PANEL, free: [60, 60] });
    expect(small.frames[0]).toMatchObject({ span: { cols: 1, rows: 1 }, below: true });
    expect((await planFrames({ canvas: "free", widget: cpu, panel: DEFAULT_PANEL })).frames).toEqual([]);
  });

  it("reads spans as whole cells within the grid limits, leaving out the rest", () => {
    expect(parseSpans("2x1,4x2")).toEqual([[2, 1], [4, 2]]);
    expect(parseSpans("2x1x9,1.5x1,0x1,1x0,25x1,1x25,x1,2x,abc,24x24, 3x1")).toEqual([[24, 24], [3, 1]]);
    expect(parseSpans("")).toEqual([]);
  });

  it("reads a free size and a span from px", () => {
    expect(parseFree("360x228")).toEqual([360, 228]);
    expect(parseFree("39x228")).toBeUndefined();
    expect(parseFree("2001x228")).toBeUndefined();
    expect(spanOf(158, 73, 12)).toBe(2);
    expect(spanOf(10, 73, 12)).toBe(1);
  });
});

describe("qa engine frame planner: screen", () => {
  it("plans every zone of a page, two of the same widget as two frames, keyed by placement", async () => {
    const panel = await myDefaultPanel();
    const plan = await planFrames({ canvas: "screen", panel, layout: "my-default", page: 2, sensors });
    expect(plan.refused).toBeUndefined();
    expect(plan.screen?.page).toBe(2);
    const fps = plan.frames.filter((f) => f.widget === "FpsMonitor");
    expect(fps).toHaveLength(2);
    expect(new Set(fps.map((f) => f.key)).size).toBe(2);
    for (const f of plan.frames) {
      expect(f.key).toBe(`${f.widget}@zone:${f.placement!.id}`);
      expect(f.layout).toBe("my-default");
      expect(f.px).toEqual({ w: spanSize(f.span.cols, f.cell.w, panel.gap), h: spanSize(f.span.rows, f.cell.h, panel.gap) });
    }
    expect(new Set(plan.frames.map((f) => f.key)).size).toBe(plan.frames.length);
    // the same plan again: the same keys
    expect((await planFrames({ canvas: "screen", panel, layout: "my-default", page: 2, sensors })).frames.map((f) => f.key)).toEqual(plan.frames.map((f) => f.key));
  });

  it("narrows to one widget's zones and holds zones to the catalog's minimums", async () => {
    const panel = await myDefaultPanel();
    const only = await planFrames({ canvas: "screen", widget: { id: "FpsMonitor" }, panel, layout: "my-default", page: 2, catalog: [{ id: "FpsMonitor", minCols: 24 }] });
    expect(only.frames).toHaveLength(2);
    expect(only.frames.every((f) => f.widget === "FpsMonitor" && f.below)).toBe(true);
    const none = await planFrames({ canvas: "screen", panel, layout: "my-default", page: 2 });
    expect(none.frames.some((f) => f.below)).toBe(false);
  });

  it("draws a widget package as a placeholder on fixture data and as itself on live data", async () => {
    const panel = await myDefaultPanel();
    const fixtures = await planFrames({ canvas: "screen", panel, layout: "my-default", page: 5 });
    expect(fixtures.frames.filter((f) => f.placeholder).map((f) => f.widget)).toEqual(["plugin.f3nn3x.weather"]);
    const live = await planFrames({ canvas: "screen", panel, layout: "my-default", page: 5, live: true });
    expect(live.frames.some((f) => f.placeholder)).toBe(false);
  });

  it("builds a template at the panel's size and grid", async () => {
    expect(SCREEN_TEMPLATES.some((t) => t.id === "cores")).toBe(true);
    const plan = await planFrames({ canvas: "screen", panel: DEFAULT_PANEL, layout: "cores", sensors });
    expect(plan.refused).toBeUndefined();
    expect(plan.screen?.profile).toMatchObject({ width: 1024, height: 600, cols: 12, rows: 6, gap: DEFAULT_PANEL.gap, padding: DEFAULT_PANEL.padding });
    expect(plan.frames.length).toBeGreaterThan(0);
    expect(plan.frames[0].cell).toEqual(cellPx(DEFAULT_PANEL));
  });

  it("refuses a grid too small for the layout's widgets, and an unknown layout", async () => {
    const panel = await myDefaultPanel();
    const small = await planFrames({ canvas: "screen", panel: { ...panel, cols: 2, rows: 2 }, layout: "my-default" });
    expect(small.frames).toEqual([]);
    expect(small.refused).toMatch(/\w/);
    expect(await planFrames({ canvas: "screen", panel, layout: "nope" })).toEqual({ frames: [], refused: "Unknown screen nope" });
  });

  it("draws the last page past the end", async () => {
    const panel = await myDefaultPanel();
    const plan = await planFrames({ canvas: "screen", panel, layout: "my-default", page: 40 });
    expect(plan.screen?.page).toBe(plan.screen?.profile.pages.length);
  });
});
