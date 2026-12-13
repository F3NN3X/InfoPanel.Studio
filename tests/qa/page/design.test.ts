import { describe, expect, it } from "vitest";
import { FIXTURE_GROUPS, FIXTURE_PANEL_SPANS, proofLine, TWEAK_PROPERTIES, tweakDiff } from "@/qa/page/design/fixtures";
import { sceneOf } from "@/qa/page/design/scene";
import { byFindings, countsOf, countsText, dotOf, findingsWeight, sortSections, type StatusCounts } from "@/qa/page/filters";
import { keyAction } from "@/qa/page/keys";
import { fitScale, OTHER_FIT, stepZoom } from "@/qa/page/zoom";
import type { Finding } from "@/qa/engine";

const f = (id: string, severity: Finding["severity"], status?: Finding["status"], kind: Finding["kind"] = "overflow"): Finding => ({ id, kind, severity, widget: "W", frameKey: "W@1x1", title: id, ...(status ? { status } : {}) });
const c = (issues: number, flags: number, notes = 0, accepted = 0, checked = true, looks = 0): StatusCounts => ({ checked, issues, flags, looks, notes, accepted });

describe("the list's status", () => {
  it("counts the open overflows as issues, the theme flags, the looks kinds and the open notes, leaving a fixed finding out", () => {
    expect(countsOf([f("a", "error"), f("b", "error", "fixed"), f("c", "warn", undefined, "flag"), f("e", "warn", undefined, "tiny"), f("d", "info", undefined, "empty")], { "1x1": "an open note", "2x1": { text: "fixed one", status: "fixed" } })).toEqual({ checked: true, issues: 1, flags: 1, looks: 1, notes: 1, accepted: 0 });
  });

  it("leaves an accepted finding out of the dot and counts it in the tooltip, and a frame under the minimum (skip) out of both", () => {
    const own = { ...f("a", "error"), id: "overflow-1a2b3c4d", edges: ["bottom" as const], dx: 0, dy: 9 };
    const notes = { "accept:overflow-1a2b3c4d": { text: "", status: "accepted" as const, finding: { kind: "overflow", frameKey: "W@1x1", edges: ["bottom"], dx: 0, dy: 9 } } };
    expect(countsOf([own], notes)).toEqual({ checked: true, issues: 0, flags: 0, looks: 0, notes: 0, accepted: 1 });
    expect(dotOf(countsOf([own], notes))).toBe("ok");
    expect(countsOf([f("a", "error")], undefined, new Set(["W@1x1"]))).toEqual({ checked: true, issues: 0, flags: 0, looks: 0, notes: 0, accepted: 0 });
  });

  it("is nothing for a widget not checked and with no note, and not checked (but with its note) for one only noted", () => {
    expect(countsOf(undefined, undefined)).toBeUndefined();
    expect(countsOf(undefined, { "1x1": "x" })).toEqual({ checked: false, issues: 0, flags: 0, looks: 0, notes: 1, accepted: 0 });
    expect(dotOf(countsOf(undefined, { "1x1": "x" }))).toBe("unchecked");
  });

  it("makes the dot red for an unaccepted issue, amber for a flag, green when clean, and never for a note or an accepted finding", () => {
    expect(dotOf(c(1, 3))).toBe("error");
    expect(dotOf(c(0, 2))).toBe("warn");
    expect(dotOf(c(0, 0, 0, 0, true, 1))).toBe("warn");
    expect(dotOf(c(0, 0, 4, 2))).toBe("ok");
    expect(dotOf(undefined)).toBe("unchecked");
  });

  it("says the counts in the tooltip, accepted ones included", () => {
    expect(countsText(c(2, 1, 2, 1))).toBe("2 issues · 1 flag · 2 open notes · 1 accepted");
    expect(countsText(c(1, 0, 1))).toBe("1 issue · 1 open note");
    expect(countsText(c(0, 0, 0, 0, true, 3))).toBe("3 looks findings");
    expect(countsText(c(0, 0))).toBe("checked clean");
    expect(countsText(c(0, 0, 0, 0, false))).toBe("not checked yet");
    expect(countsText(undefined)).toBe("not checked yet");
  });

  it("sorts the most findings first: issues over flags over notes, ties by title, the unchecked last", () => {
    const mods = ["Zed", "Alpha", "Beta", "Gamma", "Delta"].map((title) => ({ id: title, title }));
    const counts = new Map<string, StatusCounts>([["Zed", c(0, 5)], ["Alpha", c(1, 0)], ["Beta", c(1, 0)], ["Gamma", c(0, 0, 3)]]);
    const sections = [{ id: "cat-a", category: "A", mods: mods.slice(0, 2) }, { id: "cat-b", category: "B", mods: mods.slice(2) }];
    const sorted = sortSections(sections, "findings", (id) => counts.get(id));
    expect(sorted).toHaveLength(1);
    expect(sorted[0].category).toBe("");
    expect(sorted[0].mods.map((m) => m.id)).toEqual(["Alpha", "Beta", "Zed", "Gamma", "Delta"]);
    expect(sortSections(sections, "category", () => undefined)).toEqual(sections);
    expect(findingsWeight(undefined)).toBeLessThan(findingsWeight(c(0, 0)));
  });
});

describe("the tweak diff", () => {
  it("writes each change as part: property from → to, the unit once", () => {
    expect(tweakDiff([{ part: "value", property: "font-size", from: "14 px", to: "18 px" }, { part: "header", property: "gap", from: "4 px", to: "2 px" }, { part: "unit", property: "hidden", from: "shown", to: "hidden" }])).toBe("value: font-size 14 → 18 px; header: gap 4 → 2 px; unit: hidden");
  });

  it("keeps a weight or a token name as it is, and a four-sided padding in px", () => {
    expect(tweakDiff([{ part: "num", property: "font-weight", from: "600", to: "700" }, { part: "num", property: "color", from: "rgb(1, 2, 3)", to: "Accent" }, { part: "card", property: "padding", from: "4 4 4 4 px", to: "9 4 4 4 px" }])).toBe("num: font-weight 600 → 700; num: color rgb(1, 2, 3) → Accent; card: padding 4 4 4 4 → 9 4 4 4 px");
  });

  it("allows the six properties 4.3 names and no more", () => {
    expect([...TWEAK_PROPERTIES]).toEqual(["font-size", "font-weight", "padding", "gap", "color", "hidden"]);
  });

  it("reads a proof as one line: findings gone, the diff, findings new", () => {
    const change = [{ part: "num", property: "font-size" as const, from: "14 px", to: "18 px" }];
    expect(proofLine({ frameKey: "W@2x4", findingsGone: 1, findingsNew: 0, changes: change })).toBe("1 finding gone · num: font-size 14 → 18 px · no new findings");
    expect(proofLine({ frameKey: "W@2x4", findingsGone: 2, findingsNew: 1, changes: [] })).toBe("2 findings gone · 1 new finding");
  });
});

describe("the design scenes", () => {
  it("are off without design=, and for an empty, a zero or an unknown value: only a scene by name turns them on", () => {
    expect(sceneOf("?qa&w=Clock")).toBeUndefined();
    expect(sceneOf("?qa&design=tweak")).toBe("tweak");
    expect(sceneOf("?qa&design=list")).toBe("list");
    for (const off of ["?qa&design", "?qa&design=", "?qa&design=0", "?qa&design=1", "?qa&design=nonsense"]) expect(sceneOf(off)).toBeUndefined();
  });

  it("have grouped findings that each name their element and the sizes they show at", () => {
    for (const g of FIXTURE_GROUPS) {
      expect(g.frames.length).toBeGreaterThan(0);
      expect(g.part.name.startsWith(`${g.widget} › `)).toBe(true);
      expect(g.part.named || g.part.name.includes("not named")).toBe(true);
    }
    expect(FIXTURE_GROUPS.filter((g) => g.accepted)).toHaveLength(1);
  });

  it("start on the panel's spans, not the fixed one-row list", () => {
    expect(FIXTURE_PANEL_SPANS.map(([a, b]) => `${a}x${b}`)).toEqual(["1x2", "2x4", "3x4", "4x6"]);
  });

  it("make p the pick key, and only when not typing", () => {
    expect(keyAction({ key: "p", ctrlKey: false, metaKey: false, altKey: false }, false)).toEqual({ type: "pick" });
    expect(keyAction({ key: "p", ctrlKey: false, metaKey: false, altKey: false }, true)).toBeUndefined();
    expect(keyAction({ key: "p", ctrlKey: true, metaKey: false, altKey: false }, false)).toBeUndefined();
  });
});

describe("zoom to fit", () => {
  const frames = [156, 315, 475, 635].map((w) => ({ px: { w, h: 87 } }));

  it("draws the frames larger when they leave the canvas empty, smaller when they overflow it, within half and four times", () => {
    expect(fitScale(frames, { w: 3200, h: 1200 })).toBeGreaterThan(1.5);
    expect(fitScale(frames, { w: 700, h: 150 })).toBeLessThan(1);
    expect(fitScale(frames, { w: 100, h: 100 })).toBe(0.5);
    expect(fitScale([{ px: { w: 10, h: 10 } }], { w: 5000, h: 5000 })).toBe(4);
  });

  it("is 1 with nothing to fit or no canvas measured yet", () => {
    expect(fitScale([], { w: 800, h: 600 })).toBe(1);
    expect(fitScale(frames, { w: 0, h: 0 })).toBe(1);
  });

  it("fits the other canvases further down (to a tenth) and never up: the 84x1500 page rail and the 960x380 alerts fit a stage", () => {
    const stage = { w: 1000, h: 620 };
    const rail = [{ px: { w: 84, h: 1500 } }];
    const k = fitScale(rail, stage, OTHER_FIT);
    expect(k).toBeLessThan(0.45);
    expect(k).toBeGreaterThanOrEqual(0.1);
    expect((1500 + 24) * k).toBeLessThanOrEqual(stage.h);
    expect(fitScale([{ px: { w: 960, h: 380 } }], { w: 700, h: 620 }, OTHER_FIT)).toBeLessThan(0.75);
    expect(fitScale([{ px: { w: 100, h: 100 } }], { w: 5000, h: 5000 }, OTHER_FIT)).toBe(1);
    expect(fitScale([{ px: { w: 5000, h: 5000 } }], { w: 100, h: 100 }, OTHER_FIT)).toBe(0.1);
  });

  it("steps the zoom up and down through the usual stops, the ends holding", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.47, -1)).toBe(0.33);
    expect(stepZoom(0.47, 1)).toBe(0.5);
    expect(stepZoom(4, 1)).toBe(4);
    expect(stepZoom(0.1, -1)).toBe(0.1);
  });

  it("never lets the wrapped rows overflow the height", () => {
    const k = fitScale(frames, { w: 1064, h: 330 });
    expect(k).toBeLessThanOrEqual(2);
    expect(k).toBeGreaterThanOrEqual(0.5);
  });
});

describe("byFindings", () => {
  it("puts one issue above any number of flags, and one flag above any number of notes", () => {
    const k = (issues: number, flags: number, notes: number) => ({ issues, flags, looks: 0, notes }) as StatusCounts;
    expect(byFindings(k(1, 0, 0), k(0, 150, 0))).toBeLessThan(0);
    expect(byFindings(k(0, 1, 0), k(0, 0, 150))).toBeLessThan(0);
    expect(byFindings(undefined, k(0, 0, 1))).toBeGreaterThan(0);
  });
});
