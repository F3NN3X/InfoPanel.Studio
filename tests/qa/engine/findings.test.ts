import { describe, expect, it } from "vitest";
import type { Flag } from "@/qa/engine/adoption";
import { bleedFindings, emptyFindings, findingId, flagFindings, issueFindings, noteFindings, noteKeyOf, plainFinding, summarize, unsettledFindings, type Finding, type FindingElement } from "@/qa/engine/findings";
import type { NotesFile } from "@/qa/engine/notes-file";
import type { Issue } from "@/qa/engine/probe";

const frame = { key: "CpuMonitor@2x1", widget: "CpuMonitor" };
const issue = (kind: Issue["kind"], selector: string, dx = 3, dy = 0): Issue => ({ kind, selector, dx, dy });

describe("qa engine findings: ids", () => {
  it("gives the same finding the same id on every run, whatever its measure", () => {
    const a = issueFindings(frame, [issue("exceeds", "div > span:nth-child(1)", 3, 0)]);
    const b = issueFindings(frame, [issue("exceeds", "div > span:nth-child(1)", 9, 2)]);
    expect(a[0].id).toBe(b[0].id);
    expect(a[0].id).toMatch(/^overflow-[0-9a-f]{8}$/);
    expect(a[0].id).toBe(findingId("overflow", "CpuMonitor@2x1", "exceeds|div > span:nth-child(1)"));
  });

  it("keeps an id when a data-part is added to an element on its path, and when a Tailwind value is in a class", () => {
    const id = (sel: string) => issueFindings(frame, [issue("clipped", sel)])[0].id;
    expect(id("div.card[card]:nth-child(1) > span.value[value]:nth-child(2)")).toBe(id("div.card:nth-child(1) > span.value:nth-child(2)"));
    expect(id("div.w-[10px]:nth-child(1)")).not.toBe(id("div.w-:nth-child(1)"));
  });

  it("gives a different id to another kind, frame or element", () => {
    const sel = "div > span:nth-child(1)";
    const ids = [
      issueFindings(frame, [issue("exceeds", sel)])[0].id,
      issueFindings(frame, [issue("clipped", sel)])[0].id,
      issueFindings({ ...frame, key: "CpuMonitor@3x1" }, [issue("exceeds", sel)])[0].id,
      issueFindings(frame, [issue("exceeds", "div > p:nth-child(2)")])[0].id,
    ];
    expect(new Set(ids).size).toBe(4);
  });

  it("keeps ids unique when two elements share a short path, in order", () => {
    const sel = "div > span:nth-child(1)";
    const f = issueFindings(frame, [issue("exceeds", sel), issue("exceeds", sel), issue("exceeds", sel)]);
    expect(f.map((x) => x.id)).toEqual([f[0].id, `${f[0].id}~2`, `${f[0].id}~3`]);
    expect(issueFindings(frame, [issue("exceeds", sel), issue("exceeds", sel)]).map((x) => x.id)).toEqual(f.slice(0, 2).map((x) => x.id));
  });
});

describe("qa engine findings: adapters", () => {
  it("reads probe issues as overflow errors and bleeds as bleeds", () => {
    const f = issueFindings(frame, [issue("exceeds", "a"), issue("overlaps", "a  X  b", 24), issue("clipped", "c", 0, 5), issue("bleeds", "into Clock · d", 4, 6)]);
    expect(f.map((x) => [x.kind, x.severity, x.evidence])).toEqual([
      ["overflow", "error", "a"],
      ["overflow", "error", "a  X  b"],
      ["overflow", "error", "c"],
      ["bleed", "error", "into Clock · d"],
    ]);
    expect(f[3].title).toBe("Bleeds into Clock by 4×6 px");
    // an overlap's dx is whole px², as its title shows
    expect(issueFindings(frame, [issue("overlaps", "a  X  b", 24.5)])[0]).toMatchObject({ dx: 25, title: "Text overlaps text (25 px²)" });
    expect(f.every((x) => x.widget === "CpuMonitor" && x.frameKey === "CpuMonitor@2x1")).toBe(true);
    expect(bleedFindings(frame, [issue("exceeds", "a"), issue("bleeds", "off the page · d")]).map((x) => x.kind)).toEqual(["bleed"]);
  });

  it("carries an issue's sub-kind, edges and amount as fields, so no consumer reads a title", () => {
    const [exceeds, overlap, clipped, bleed] = issueFindings(frame, [
      { ...issue("exceeds", "a", 4, 2), edges: ["right", "bottom"] },
      issue("overlaps", "a  X  b", 24, 0),
      { ...issue("clipped", "c", 0, 5), edges: ["bottom"] },
      issue("bleeds", "into Clock · d", 4, 6),
    ]);
    expect(exceeds).toMatchObject({ issue: "exceeds", edges: ["right", "bottom"], dx: 4, dy: 2 });
    expect(overlap).toMatchObject({ issue: "overlaps", dx: 24, dy: 0 });
    expect(overlap).not.toHaveProperty("edges");
    expect(clipped).toMatchObject({ issue: "clipped", edges: ["bottom"], dx: 0, dy: 5 });
    expect(bleed).toMatchObject({ issue: "bleeds", dx: 4, dy: 6 });
    expect(plainFinding(exceeds)).toMatchObject({ issue: "exceeds", edges: ["right", "bottom"], dx: 4, dy: 2 });
  });

  it("carries a flag's sub-kind as a field", () => {
    const f = flagFindings(frame, [{ kind: "font", at: "span.value", prop: "font-family", value: "Arial" }]);
    expect(f[0].flag).toBe("font");
  });

  it("reads theme flags as warnings, a contrast flag keyed without its ratio", () => {
    const flag = (kind: Flag["kind"], value: string): Flag => ({ kind, at: "span.value", prop: "color", value });
    const [colour, contrast] = flagFindings(frame, [flag("colour", "rgb(0, 200, 0)"), flag("contrast", "2.10:1 (needs 4.5:1)")]);
    expect(colour).toMatchObject({ kind: "flag", severity: "warn", evidence: "span.value", detail: "color rgb(0, 200, 0)" });
    expect(flagFindings(frame, [flag("contrast", "3.90:1 (needs 4.5:1)")])[0].id).toBe(contrast.id);
    expect(flagFindings(frame, [flag("colour", "rgb(0, 0, 200)")])[0].id).not.toBe(colour.id);
  });

  it("reads an empty state as one info finding, and none without one", () => {
    expect(emptyFindings(frame, "No data")).toEqual([expect.objectContaining({ kind: "empty", severity: "info", detail: "No data" })]);
    expect(emptyFindings(frame, undefined)).toEqual([]);
  });

  it("reads a frame read before it settled as one info finding of its own kind, its waits joined, and none when it settled", () => {
    const [read] = unsettledFindings(frame, ["a font face still loading after 5 s", "a pack's motion still running after 10 s"]);
    expect(read).toMatchObject({ kind: "unsettled", severity: "info", title: "Read before it settled", detail: "a font face still loading after 5 s; a pack's motion still running after 10 s" });
    // the same id whatever it waited for, so a frame read unsettled again is the same finding
    expect(unsettledFindings(frame, ["a font face still loading after 5 s"])[0].id).toBe(read.id);
    expect(unsettledFindings(frame, [])).toEqual([]);
  });
});

describe("qa engine findings: notes", () => {
  const frames = [
    { key: "CodingAgents@2x1", widget: "CodingAgents", span: { cols: 2, rows: 1 } },
    { key: "CodingAgents@zone:a", widget: "CodingAgents", span: { cols: 2, rows: 1 } },
    { key: "CodingAgents@1x1", widget: "CodingAgents", span: { cols: 1, rows: 1 } },
    { key: "Clock@2x1", widget: "Clock", span: { cols: 2, rows: 1 } },
  ];
  const notes: NotesFile = {
    CodingAgents: {
      "2x1": { text: "Room for a sparkline.", at: "MyDefault 1920x550 p1 · 311x87 px" },
      "*": { text: "Whole widget.", status: "fixed" },
      "view:gauge": "A view.",
    },
  };

  it("puts a span's note on every frame of that span, with its at", () => {
    const f = noteFindings(notes, frames).filter((x) => x.evidence === "2x1");
    expect(f.map((x) => x.frameKey)).toEqual(["CodingAgents@2x1", "CodingAgents@zone:a"]);
    expect(f.every((x) => x.kind === "note" && x.title === "Room for a sparkline." && x.at === "MyDefault 1920x550 p1 · 311x87 px" && x.status === "open")).toBe(true);
    expect(new Set(f.map((x) => x.id)).size).toBe(2);
  });

  it("files a note on a surface frame under its own view key, not its span", () => {
    const surface = { key: "CodingAgents@surface:rail:1x36", widget: "CodingAgents", span: { cols: 1, rows: 36 }, surface: "rail" };
    expect(noteKeyOf(surface)).toBe("view:surface-rail");
    const f = noteFindings({ CodingAgents: { "view:surface-rail": "Too tall." } }, [surface, ...frames]);
    expect(f.map((x) => x.frameKey)).toEqual(["CodingAgents@surface:rail:1x36"]);
  });

  it("puts a * note on the widget, and a note no frame has on its own key", () => {
    const all = noteFindings(notes, frames);
    expect(all.find((x) => x.evidence === "*")).toMatchObject({ frameKey: "CodingAgents@*", status: "fixed", title: "Whole widget." });
    expect(all.find((x) => x.evidence === "view:gauge")).toMatchObject({ frameKey: "CodingAgents@view:gauge", status: "open" });
    expect(all.find((x) => x.evidence === "*")).not.toHaveProperty("at");
    expect(noteFindings(notes, []).find((x) => x.evidence === "2x1")?.frameKey).toBe("CodingAgents@2x1");
  });

  it("lists no finding for an accepted entry: it is not a note", () => {
    const accepted: NotesFile = {
      CodingAgents: { ...notes.CodingAgents, "accept:overflow-1a2b3c4d": { text: "", status: "accepted", finding: { kind: "overflow", frameKey: "CodingAgents@2x1" } } },
    };
    expect(noteFindings(accepted, frames)).toEqual(noteFindings(notes, frames));
  });

  it("keeps a note's id when its text or status changes", () => {
    const edited: NotesFile = { CodingAgents: { ...notes.CodingAgents, "2x1": { text: "Reworded.", status: "fixed" } } };
    const id = (n: NotesFile) => noteFindings(n, frames).find((x) => x.frameKey === "CodingAgents@2x1")!.id;
    expect(id(edited)).toBe(id(notes));
  });
});

describe("qa engine findings: summarize", () => {
  it("counts what is open by kind and severity, and the fixed apart", () => {
    const f: Finding[] = [
      ...issueFindings({ key: "A@1x1", widget: "A" }, [issue("exceeds", "a"), issue("bleeds", "into B · b")]),
      ...flagFindings({ key: "A@1x1", widget: "A" }, [{ kind: "font", at: "x", prop: "font-family", value: "Arial" }]),
      ...noteFindings({ A: { "1x1": "open", "2x1": { text: "done", status: "fixed" } } }, []),
    ];
    expect(summarize(f)).toEqual({
      total: 5,
      fixed: 1,
      accepted: 0,
      byKind: { overflow: 1, flag: 1, bleed: 1, empty: 0, note: 1, unsettled: 0, truncated: 0, tiny: 0, wasted: 0, stacked: 0 },
      bySeverity: { error: 2, warn: 1, info: 1 },
    });
  });
});

describe("qa engine findings: edge wording and parts", () => {
  it("says which edge and how far, in px", () => {
    const f = (i: Issue) => issueFindings(frame, [i])[0].title;
    expect(f({ kind: "clipped", selector: "a", dx: 0, dy: 9, edges: ["bottom"] })).toBe("9 px cut off at the bottom");
    expect(f({ kind: "clipped", selector: "a", dx: 6, dy: 9, edges: ["right", "bottom"] })).toBe("6 px cut off at the right, 9 px at the bottom");
    expect(f({ kind: "exceeds", selector: "a", dx: 6, dy: 0, edges: ["right"] })).toBe("6 px past the right edge");
    expect(f({ kind: "exceeds", selector: "a", dx: 30, dy: 6, edges: ["top", "right"] })).toBe("6 px past the top edge, 30 px past the right edge");
    expect(f({ kind: "exceeds", selector: "a", dx: 8, dy: 0, edges: ["left", "right"], amounts: { left: 2, right: 8 } })).toBe("2 px past the left edge, 8 px past the right edge");
    expect(f({ kind: "overlaps", selector: "a  X  b", dx: 12.4, dy: 0 })).toBe("Text overlaps text (12 px²)");
    expect(f({ kind: "exceeds", selector: "a", dx: 3, dy: 4 })).not.toMatch(/0×0/);
  });

  it("carries the element's part and whether it is unnamed", () => {
    const named = issueFindings(frame, [{ kind: "clipped", selector: "a", dx: 0, dy: 9, edges: ["bottom"], part: "header.value" }])[0];
    expect(named).toMatchObject({ part: "header.value" });
    expect(named).not.toHaveProperty("unnamed");
    expect(issueFindings(frame, [{ kind: "exceeds", selector: "a", dx: 1, dy: 0, part: "header > span", unnamed: true }])[0]).toMatchObject({ part: "header > span", unnamed: true });
  });
});

describe("qa engine findings: elements", () => {
  const at = (x: number, text: string): FindingElement => ({ rects: [[x, 0, 10, 10]], text });

  it("carries each issue's and flag's element, by its place in the list, without changing its id", () => {
    const issues = [issue("exceeds", "a"), issue("clipped", "b")];
    const read = issueFindings(frame, issues, [at(1, "one"), undefined]);
    expect(read[0].element).toEqual(at(1, "one"));
    expect(read[1]).not.toHaveProperty("element");
    expect(read.map((f) => f.id)).toEqual(issueFindings(frame, issues).map((f) => f.id));
    const flags: Flag[] = [{ kind: "colour", at: "card", prop: "color", value: "red" }];
    expect(flagFindings(frame, flags, [at(2, "Hot")])[0].element).toEqual(at(2, "Hot"));
  });

  it("keeps a bleed's element with it when the other issues are left out", () => {
    const read = bleedFindings(frame, [issue("exceeds", "a"), issue("bleeds", "into B · b")], [at(1, "out"), at(2, "bleed")]);
    expect(read).toHaveLength(1);
    expect(read[0].element).toEqual(at(2, "bleed"));
  });

  it("takes the element off for the page and the agent's channel", () => {
    const [f] = issueFindings(frame, [issue("exceeds", "a")], [at(1, "one")]);
    const { element: _, ...rest } = f;
    expect(plainFinding(f)).toEqual(rest);
  });
});
