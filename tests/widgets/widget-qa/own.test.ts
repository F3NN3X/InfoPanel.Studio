import { describe, expect, it } from "vitest";
import { FPS_READING_WIDGETS } from "@/lib/fps-source";
import { fpsChoice } from "@/lib/fps-sources";
import { WIDGET_MERGES } from "@/lib/settings-migrate.v19";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { frameHistory } from "@/widgets/shared/fps-data";
import { activeChanges } from "@/widgets/widget-qa/changes";
import { buildReport, frameMarkdown, reportMarkdown, reproduce, type QaFrame, type ReportContext } from "@/widgets/widget-qa/claude";
import { demoSettings, withDemo } from "@/widgets/widget-qa/demo-settings";
import { DEFAULT_STATE, frameLook, frameRef, parseFree, parseParams, serializeParams, spanOf, widgetData, widgetDataMap, widgetSettings, withWidgetData, withWidgetSettings } from "@/widgets/widget-qa/params";

// One widget at a time: its own settings (ws=) and data (wdata=) over the page's, the free-size frame (free=), the empty check, and the
// demo data every widget draws content from.

describe("a widget's own settings and data", () => {
  it("round-trips ws, wdata and free, all unset by default", () => {
    expect(parseParams("?widget-qa")).toMatchObject({ ws: "", wdata: "", free: "" });
    const ws = JSON.stringify({ FpsMonitor: { fpsSource: "auto" } });
    const state = parseParams(`?widget-qa&ws=${encodeURIComponent(ws)}&wdata=Clock:empty&free=360x228&focus=FpsMonitor`);
    expect(state).toMatchObject({ ws, wdata: "Clock:empty", free: "360x228", focus: "FpsMonitor" });
    expect(parseParams(serializeParams(state))).toEqual(state);
  });

  it("patches one widget's settings and leaves the others, a key set to undefined goes and null clears the widget", () => {
    let s = withWidgetSettings(DEFAULT_STATE, "FpsMonitor", { fpsSource: "auto", view: "gauge" });
    s = withWidgetSettings(s, "Clock", { face: "analog" });
    expect(widgetSettings(s, "FpsMonitor")).toEqual({ fpsSource: "auto", view: "gauge" });
    s = withWidgetSettings(s, "FpsMonitor", { view: undefined });
    expect(widgetSettings(s, "FpsMonitor")).toEqual({ fpsSource: "auto" });
    s = withWidgetSettings(s, "FpsMonitor", null);
    expect(widgetSettings(s, "FpsMonitor")).toEqual({});
    expect(widgetSettings(s, "Clock")).toEqual({ face: "analog" });
    expect(withWidgetSettings(s, "Clock", null).ws).toBe("");
  });

  it("reads only an object of objects from ws, and nothing from JSON that does not parse", () => {
    expect(widgetSettings({ ws: '{"A":{"x":1},"B":3,"C":[1]}' }, "A")).toEqual({ x: 1 });
    expect(widgetSettings({ ws: '{"A":{"x":1},"B":3}' }, "B")).toEqual({});
    expect(widgetSettings({ ws: "{not json" }, "A")).toEqual({});
  });

  it("sets and clears one widget's data, and drops a value it does not know", () => {
    let s = withWidgetData(DEFAULT_STATE, "Clock", "empty");
    s = withWidgetData(s, "Weather", "stress");
    expect(s.wdata).toBe("Clock:empty,Weather:stress");
    expect(widgetData(s, "Weather")).toBe("stress");
    expect(withWidgetData(s, "Clock", "").wdata).toBe("Weather:stress");
    expect(widgetDataMap({ wdata: "A:empty,B:bogus,:stress,C" })).toEqual({ A: "empty" });
  });

  it("names a widget's own settings and data in its frame's reference, and nobody else's", () => {
    const s = withWidgetData(withWidgetSettings(DEFAULT_STATE, "Clock", { face: "analog" }), "Clock", "empty");
    expect(frameLook(s, "Clock")).toBe('cell 110, skin default, own settings {"face":"analog"}, empty data');
    expect(frameLook(s, "Weather")).toBe("cell 110, skin default");
    expect(frameRef(s, "Clock", "2x1", "/").text.split("\n")[0]).toBe('Clock 2x1 (cell 110, skin default, own settings {"face":"analog"}, empty data)');
  });

  it("links the free frame focused, since it is drawn in focus mode only", () => {
    expect(frameRef({ ...DEFAULT_STATE, free: "300x200" }, "Clock", "free", "/").url).toBe("/?widget-qa&module=Clock&free=300x200&focus=Clock#Clock--free");
  });

  it("reads a free size of 40 to 2000 px a side, and the span it draws as", () => {
    expect(parseFree("360x228")).toEqual([360, 228]);
    expect(parseFree("20x228")).toBeUndefined();
    expect(parseFree("big")).toBeUndefined();
    expect([spanOf(110, 110, 8), spanOf(228, 110, 8), spanOf(300, 110, 8), spanOf(10, 110, 8)]).toEqual([1, 2, 3, 1]);
  });

  it("gives each widget set its own chip, whose × clears that widget alone", () => {
    const s = { ...withWidgetData(withWidgetSettings(withWidgetSettings(DEFAULT_STATE, "Clock", { face: "analog" }), "Weather", { units: "F" }), "Clock", "stress"), free: "300x200" };
    const chips = activeChanges(s);
    expect(chips.map((c) => c.label)).toEqual(['Clock settings: {"face":"analog"}', 'Weather settings: {"units":"F"}', "Clock data: Stress", "Free size: 300x200"]);
    expect({ ...s, ...chips[0].clear }.ws).toBe(JSON.stringify({ Weather: { units: "F" } }));
    expect({ ...s, ...chips[2].clear }.wdata).toBe("");
  });
});

describe("the report on one widget", () => {
  const ctx: ReportContext = { state: DEFAULT_STATE, base: "/", flagsChecked: false, files: () => undefined, notes: {} };
  const frame = (over: Partial<QaFrame>): QaFrame => ({ frame: "FpsMonitor 2x2", id: "FpsMonitor--2x2", module: "FpsMonitor", key: "2x2", kind: "span", size: [228, 228], checked: true, issues: [], flags: [], ...over });

  it("lists a frame that draws its empty state, counts it, and says so in its Copy for Claude text", () => {
    const empty = frame({ empty: "Pick a data source" });
    const clean = frame({ frame: "FpsMonitor 4x2", id: "FpsMonitor--4x2", key: "4x2" });
    const r = buildReport([empty, clean], {}, ctx);
    expect(r.summary).toMatchObject({ withEmpty: 1, clean: 1, listed: 1 });
    expect(r.frames.map((f) => f.frame)).toEqual(["FpsMonitor 2x2"]);
    expect(frameMarkdown(empty, ctx)).toContain('Empty state: "Pick a data source"');
    expect(reportMarkdown(r, ctx).split("\n")[0]).toContain("· 1 empty ·");
    expect(frameMarkdown(clean, ctx)).not.toContain("Empty state");
  });

  it("reproduces a widget's own settings and data, only for the widgets read, and the free frame focused", () => {
    const s = withWidgetData(withWidgetSettings(withWidgetSettings({ ...DEFAULT_STATE, focus: "FpsMonitor", free: "300x200" }, "FpsMonitor", { fpsSource: "auto" }), "Clock", { face: "analog" }), "FpsMonitor", "empty");
    expect(reproduce(s, { module: "FpsMonitor", key: "2x2", kind: "span" })).toBe(`node tools/qa/report.mjs --module FpsMonitor --spans 2x2 --ws '{"FpsMonitor":{"fpsSource":"auto"}}' --wdata FpsMonitor:empty`);
    expect(reproduce(s, { module: "FpsMonitor", key: "free", kind: "free" })).toBe(`node tools/qa/report.mjs --module FpsMonitor --focus FpsMonitor --free 300x200 --frame free --ws '{"FpsMonitor":{"fpsSource":"auto"}}' --wdata FpsMonitor:empty`);
    expect(reproduce(s)).toContain("--focus FpsMonitor --free 300x200");
    expect(frameMarkdown(frame({}), { ...ctx, state: s })).toContain('settings over default: { "fpsSource": "auto" }');
  });
});

describe("the demo data", () => {
  const sensors = fixtureSensors();

  it("gives every frame-rate widget, and every one merged into one, a source the fixtures hold, so none waits for a pick", () => {
    const demo = demoSettings();
    const merged = WIDGET_MERGES.filter((m) => FPS_READING_WIDGETS.has(m.to)).map((m) => m.from);
    for (const id of [...FPS_READING_WIDGETS, ...merged]) {
      expect(demo[id]?.fpsSource, id).toBe("presentmon");
      expect(fpsChoice(sensors, "presentmon").source, id).toBeDefined();
    }
    // both families are in the fixtures, so Auto is the ambiguous state the demo setting steps past
    expect(fpsChoice(sensors, "auto")).toEqual({ ambiguous: true });
  });

  it("holds a frame-time history for the PresentMon source", () => {
    const history = frameHistory(String((sensors["plugins.fps-plugin.fps.frametime-history"] as { text?: string })?.text ?? ""));
    expect(history.length).toBeGreaterThanOrEqual(100);
    expect(Math.max(...history)).toBeGreaterThan(20);
  });

  it("points every demo sensor setting at a sensor the fixtures hold", () => {
    for (const [id, s] of Object.entries(demoSettings())) if (typeof s.sensor === "string") expect(sensors[s.sensor], id).toBeDefined();
  });

  it("leaves a widget's own settings and the page's over the demo ones", () => {
    expect(withDemo("FpsMonitor", { fpsSource: "auto" }, false).fpsSource).toBe("auto");
    expect(withDemo("FpsMonitor", {}, true)).toEqual({});
  });
});
