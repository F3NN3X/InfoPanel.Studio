import { describe, expect, it } from "vitest";
import { DEFAULT_QA_URL, parsePanel, parseQaUrl, type QaUrl } from "@/qa/engine";
import { patchOf } from "@/qa/page/api";
import { applyPatch, hrefOf, leverQuery, navigationOf, notesParams, notesQuery, parseLevers, parseNotesQuery, parseRunsQuery, parseSection, parseView, runsQuery, sectionQuery, screenQuery, withParams } from "@/qa/page/url-state";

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

  it("opens Surfaces from its list entry, and leaves it for a widget's Sizes", () => {
    const surfaces = applyPatch(at, { w: "AppSurfaces" });
    expect(surfaces).toMatchObject({ w: "CpuMonitor", canvas: "surfaces", sel: "" });
    expect(applyPatch({ ...at, w: "AppSurfaces", canvas: "surfaces" }, { canvas: "sizes" })).toMatchObject({ w: "", canvas: "sizes" });
    // the entry named on another canvas opens Surfaces; with a canvas asked for beside it (a caller handing back `state()`), that canvas
    // wins and the widget Sizes comes back to stays
    expect(applyPatch(at, { w: "AppSurfaces", canvas: "screen" }).canvas).toBe("screen");
    expect(applyPatch(surfaces, { w: "AppSurfaces", canvas: "free" })).toMatchObject({ w: "CpuMonitor", canvas: "free" });
    expect(applyPatch(at, { w: "AppSurfaces", canvas: "surfaces" })).toMatchObject({ w: "CpuMonitor", canvas: "surfaces" });
    expect(applyPatch(surfaces, { canvas: "sizes" })).toMatchObject({ w: "CpuMonitor", canvas: "sizes" });
    expect(applyPatch(surfaces, { w: "GpuMonitor" })).toMatchObject({ w: "GpuMonitor", canvas: "sizes" });
    // Surfaces opened by canvas alone keeps the widget Sizes comes back to
    const kept = applyPatch(at, { canvas: "surfaces" });
    expect(kept.w).toBe("CpuMonitor");
    expect(applyPatch(kept, { canvas: "sizes" }).w).toBe("CpuMonitor");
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

  it("reads the test levers: the widgets listed, the settings over the demo ones with the surface under them, and below", () => {
    expect(parseLevers("?qa&w=Clock")).toEqual({ module: [], settings: {}, below: false });
    const levers = parseLevers(`?qa&module=Clock,CpuMonitor&surface=glass&settings=${encodeURIComponent('{"lookId":"tui","surface":"flat"}')}&below=1`);
    expect(levers).toEqual({ module: ["Clock", "CpuMonitor"], settings: { surface: "flat", lookId: "tui" }, below: true });
    // settings that are not a JSON object set none; the surface still does
    expect(parseLevers("?qa&settings=nope&surface=glass").settings).toEqual({ surface: "glass" });
    expect(parseLevers("?qa&settings=[1]").settings).toEqual({});
  });

  it("keeps the levers as written on every address it writes, and nothing else of the old query", () => {
    const search = `?qa&w=Clock&module=Clock,CpuMonitor&settings=${encodeURIComponent('{"a":1}')}&below=1&canvas=free`;
    expect(leverQuery(search)).toBe(`&module=Clock,CpuMonitor&settings=${encodeURIComponent('{"a":1}')}&below=1`);
    const href = hrefOf(at, { pathname: "/", hash: "", search });
    expect(href).toBe(`/?qa&w=CpuMonitor&sel=CpuMonitor%402x1&module=Clock,CpuMonitor&settings=${encodeURIComponent('{"a":1}')}&below=1`);
    expect(parseLevers(href.slice(1))).toEqual(parseLevers(search));
    expect(parseQaUrl(href.slice(1))).toEqual(at);
  });

  it("keeps the view out of the address when it is the default, and reads an unknown one as the default", () => {
    const loc = { pathname: "/", hash: "" };
    expect(parseView("?qa&view=widgets")).toBe("widgets");
    expect(parseView("?qa&view=nope")).toBe("widgets");
    // the old name of the Agent screen still opens it
    expect(parseView("?qa&view=claude")).toBe("agent");
    expect(parseView("?qa&view=agent")).toBe("agent");
    expect(hrefOf(at, { ...loc, search: "?qa&view=widgets" })).toBe(`/?qa&w=CpuMonitor&sel=CpuMonitor%402x1`);
  });
});

describe("the rail screens' own state in the address", () => {
  it("reads and writes Notes' filters as nf= status/scope/widget and nq= text, leaving the defaults out", () => {
    expect(parseNotesQuery("?qa&view=notes")).toEqual({ status: "open", scope: undefined, widget: undefined, text: "" });
    expect(notesQuery({ status: "open", text: "" })).toBe("");
    expect(notesQuery({ status: "fixed", text: "" })).toBe("&nf=fixed");
    expect(notesQuery({ status: "open", scope: "frame", text: "" })).toBe("&nf=/frame");
    expect(notesQuery({ status: "fixed", scope: "widget", widget: "CpuMonitor", text: "cut off" })).toBe("&nf=fixed/widget/CpuMonitor&nq=cut%20off");
    expect(notesQuery({ status: "open", widget: "CpuMonitor", text: "" })).toBe("&nf=//CpuMonitor");
    const f = { status: "accepted" as const, scope: "surface" as const, widget: "a/b%c", text: "x & y" };
    expect(parseNotesQuery(`?${notesQuery(f).slice(1)}`)).toEqual(f);
    expect(notesParams({ status: "open", text: "  " })).toEqual({ nf: "", nq: "" });
  });

  it("takes an unknown status or scope as the default", () => {
    expect(parseNotesQuery("?nf=nope/nowhere/W")).toEqual({ status: "open", scope: undefined, widget: "W", text: "" });
  });

  it("reads and writes Runs' run= and vs=, the baseline being the default", () => {
    expect(parseRunsQuery("?view=runs")).toEqual({ run: "", vs: "" });
    expect(parseRunsQuery("?view=runs&run=r1&vs=baseline")).toEqual({ run: "r1", vs: "" });
    expect(parseRunsQuery("?run=r1&vs=none")).toEqual({ run: "r1", vs: "none" });
    expect(runsQuery({ run: "", vs: "" })).toBe("");
    expect(runsQuery({ run: "r1", vs: "r2" })).toBe("&run=r1&vs=r2");
  });

  it("reads and writes Settings' section=, Defaults being the default", () => {
    expect(parseSection("?view=settings")).toBe("defaults");
    expect(parseSection("?section=shortcuts")).toBe("shortcuts");
    expect(parseSection("?section=nope")).toBe("defaults");
    expect(sectionQuery("defaults")).toBe("");
    expect(sectionQuery("reads")).toBe("&section=reads");
  });

  it("keeps a screen's params on the next address, and only while that screen is open", () => {
    const loc = { pathname: "/", hash: "", search: "?qa&w=CpuMonitor&view=notes&nf=fixed&nq=cut&run=r1&section=reads" };
    expect(screenQuery("notes", loc.search)).toBe("&nf=fixed&nq=cut");
    expect(screenQuery("runs", loc.search)).toBe("&run=r1");
    expect(screenQuery("widgets", loc.search)).toBe("");
    expect(hrefOf(at, loc, "notes")).toContain("&view=notes&nf=fixed&nq=cut");
    expect(hrefOf(at, loc, "notes")).not.toContain("run=");
    expect(hrefOf(at, loc, "widgets")).not.toContain("nf=");
  });

  it("sets and removes params with every other part as written", () => {
    expect(withParams("?qa&module=a,b&nf=fixed", { nf: "", nq: "a b" })).toBe("?qa&module=a,b&nq=a%20b");
    expect(withParams("", { section: "reads" })).toBe("?section=reads");
  });
});
