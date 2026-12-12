import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL, planSizes, planSurfaces, type Finding } from "@/qa/engine";
import { byWidget, chipCounts, inChip, listStatus, scopeFindings, scopeNotes } from "@/qa/page/filters";

const f = (id: string, kind: Finding["kind"], severity: Finding["severity"], frameKey: string, status?: Finding["status"]): Finding => ({ id, kind, severity, widget: frameKey.split("@")[0], frameKey, title: id, ...(status ? { status } : {}) });

describe("qa page filters", () => {
  const found = [f("n1", "note", "info", "W@1x1"), f("o1", "overflow", "error", "W@2x1"), f("fl", "flag", "warn", "W@1x1"), f("b1", "bleed", "error", "W@1x1"), f("e1", "empty", "info", "W@2x1")];

  it("files each kind under its chip and counts them", () => {
    expect(found.filter((x) => inChip(x, "issues")).map((x) => x.id)).toEqual(["o1", "b1"]);
    expect(found.filter((x) => inChip(x, "flags")).map((x) => x.id)).toEqual(["fl", "e1"]);
    expect(found.filter((x) => inChip(x, "notes")).map((x) => x.id)).toEqual(["n1"]);
    expect(chipCounts(found)).toEqual({ all: 5, issues: 2, flags: 2, notes: 1 });
  });

  it("files a frame read before it settled under no chip but All", () => {
    const read = f("u1", "unsettled", "info", "W@1x1");
    expect((["issues", "flags", "notes"] as const).filter((c) => inChip(read, c))).toEqual([]);
    expect(inChip(read, "all")).toBe(true);
    expect(chipCounts([...found, read])).toEqual({ all: 6, issues: 2, flags: 2, notes: 1 });
  });

  it("puts errors first, then warnings, then the rest, each in the order the frames are drawn", () => {
    expect(scopeFindings(found, [{ key: "W@1x1" }, { key: "W@2x1" }]).map((x) => x.id)).toEqual(["b1", "o1", "fl", "n1", "e1"]);
  });

  it("gives a widget its worst open finding's dot, then an open note, then clean or unchecked", () => {
    expect(listStatus([f("o", "overflow", "error", "W@1x1"), f("w", "flag", "warn", "W@1x1")], undefined)).toBe("error");
    expect(listStatus([f("w", "flag", "warn", "W@1x1")], { "1x1": "x" })).toBe("warn");
    // an accepted finding's entry is no open note: the widget is clean with it, a note with a note beside it
    const accepted = { text: "", status: "accepted" as const, finding: { kind: "overflow", frameKey: "W@1x1" } };
    expect(listStatus([], { "accept:overflow-1a2b3c4d": accepted })).toBe("ok");
    expect(listStatus([], { "accept:overflow-1a2b3c4d": accepted, "1x1": "x" })).toBe("note");
    expect(listStatus([], { "1x1": "x" })).toBe("note");
    expect(listStatus(undefined, { "1x1": "x" })).toBe("note");
    expect(listStatus([], { "1x1": { text: "x", status: "fixed" } })).toBe("ok");
    expect(listStatus([f("o", "overflow", "error", "W@1x1", "fixed")], undefined)).toBe("ok");
    expect(listStatus(undefined, undefined)).toBe("unchecked");
    // read before it settled: not clean, under an open note and above clean
    expect(listStatus([f("u", "unsettled", "info", "W@1x1")], undefined)).toBe("unsettled");
    expect(listStatus([f("u", "unsettled", "info", "W@1x1")], { "1x1": "x" })).toBe("note");
    expect(listStatus([f("u", "unsettled", "info", "W@1x1"), f("w", "flag", "warn", "W@1x1")], undefined)).toBe("warn");
  });

  it("collects what each checked widget found, a clean one with none", () => {
    const frames = planSizes({ id: "A" }, DEFAULT_PANEL, [[1, 1], [2, 1]]);
    const map = byWidget([
      { frame: frames[0], findings: [f("o", "overflow", "error", "A@1x1")] },
      { frame: frames[1], findings: [] },
      { frame: planSizes({ id: "B" }, DEFAULT_PANEL, [[1, 1]])[0], findings: [] },
    ]);
    expect(map.get("A")?.map((x) => x.id)).toEqual(["o"]);
    expect(map.get("B")).toEqual([]);
    expect(map.has("C")).toBe(false);
  });

  it("scopes notes: all of a widget's, or on a screen only those on its zones and the widget's own", () => {
    const notes = { A: { "1x1": "small", "4x4": "big", "*": "whole" }, B: { "1x1": "other" } };
    const frames = planSizes({ id: "A" }, DEFAULT_PANEL, [[1, 1], [2, 1]]);
    expect(scopeNotes(notes, frames, "A").map((n) => n.frameKey)).toEqual(["A@1x1", "A@4x4", "A@*"]);
    expect(scopeNotes(notes, frames).map((n) => n.frameKey)).toEqual(["A@1x1", "A@*"]);
  });

  it("scopes the app's surfaces' notes to the one surface frame they are on", () => {
    const frames = planSurfaces(DEFAULT_PANEL);
    const toast = frames.find((f) => f.surface === "toast")!;
    const found = scopeNotes({ AppSurfaces: { "view:surface-toast": "Hides the corner.", "*": "Whole." } }, frames, "AppSurfaces");
    expect(found.map((n) => n.frameKey)).toEqual([toast.key, "AppSurfaces@*"]);
  });
});
