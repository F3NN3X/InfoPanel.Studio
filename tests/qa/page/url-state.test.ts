import { describe, expect, it } from "vitest";
import { DEFAULT_QA_URL, parsePanel, parseQaUrl, type QaUrl } from "@/qa/engine";
import { patchOf } from "@/qa/page/api";
import { applyPatch, hrefOf, navigationOf } from "@/qa/page/url-state";

const at: QaUrl = { ...DEFAULT_QA_URL, w: "CpuMonitor", sel: "CpuMonitor@2x1" };

describe("qa page url state", () => {
  it("pushes another widget or canvas, replaces a selection or a picker, reloads another data source", () => {
    expect(navigationOf(at, { ...at, w: "GpuMonitor" })).toBe("push");
    expect(navigationOf(at, { ...at, canvas: "screen" })).toBe("push");
    expect(navigationOf(at, { ...at, sel: "" })).toBe("replace");
    expect(navigationOf(at, { ...at, look: "cyber" })).toBe("replace");
    expect(navigationOf(at, { ...at, data: "stress" })).toBe("reload");
  });

  it("clears the selection when what is drawn changes, unless the change sets one", () => {
    expect(applyPatch(at, { w: "GpuMonitor" }).sel).toBe("");
    expect(applyPatch(at, { canvas: "free" }).sel).toBe("");
    expect(applyPatch(at, { panel: parsePanel("1920x550/12x12") }).sel).toBe("");
    expect(applyPatch(at, { page: 2 }).sel).toBe("");
    expect(applyPatch(at, { look: "cyber" }).sel).toBe("CpuMonitor@2x1");
    expect(applyPatch(at, { w: "GpuMonitor", sel: "GpuMonitor@1x1" }).sel).toBe("GpuMonitor@1x1");
  });

  it("drops the free size with another widget, unless the change sets one", () => {
    const freed = { ...at, canvas: "free" as const, free: [300, 200] as [number, number] };
    expect(applyPatch(freed, { w: "GpuMonitor" }).free).toBeUndefined();
    expect(applyPatch(freed, { w: "GpuMonitor", free: [100, 100] }).free).toEqual([100, 100]);
    expect(applyPatch(freed, { look: "cyber" }).free).toEqual([300, 200]);
    expect(applyPatch(freed, { w: "CpuMonitor" }).free).toEqual([300, 200]);
  });

  it("keeps the same Panel as no change", () => {
    const panel = parsePanel("1920x550/12x12");
    const on = { ...at, panel };
    expect(applyPatch(on, { panel: parsePanel("1920x550/12x12") }).sel).toBe(at.sel);
  });

  it("writes a state on the page's path and keeps its hash, and reads it back", () => {
    const u = { ...at, canvas: "screen" as const, panel: parsePanel("1920x550/12x12/4,4"), layout: "my-default", page: 2 };
    const href = hrefOf(u, { pathname: "/", hash: "#x" });
    expect(href).toBe("/?qa&w=CpuMonitor&canvas=screen&panel=1920x550/12x12/4,4&layout=my-default&page=2&sel=CpuMonitor%402x1#x");
    expect(parseQaUrl(href.slice(1, href.indexOf("#")))).toEqual(u);
  });

  it("reads a Panel given as text from outside, and leaves out one that does not read", () => {
    expect(patchOf({ w: "Clock", panel: "1024x600/12x6" })).toEqual({ w: "Clock", panel: parsePanel("1024x600/12x6") });
    expect(patchOf({ w: "Clock", panel: "nope" })).toEqual({ w: "Clock" });
  });
});
