import { describe, expect, it } from "vitest";
import { compareFrames, compareMatrix, countFrames, frameCounts, matrixOf, splitBaseline, totals } from "../../../tools/qa/matrix.mjs";

const frame = (module, issues = [], looks = []) => ({ module, issues: issues.map((kind) => ({ kind })), looks: looks.map((kind) => ({ kind })) });

describe("the size matrix", () => {
  it("counts a widget's issues and looks by kind, sorted, leaving out zeros and what it does not count", () => {
    const counts = countFrames([frame("B", ["clipped"], ["tiny", "tiny"]), frame("A", ["exceeds", "clipped"]), frame("A", [], ["wasted"]), frame("C"), frame("A", ["other"])]);
    expect(counts).toEqual({ A: { clipped: 1, exceeds: 1, wasted: 1 }, B: { clipped: 1, tiny: 2 } });
    expect(Object.keys(counts)).toEqual(["A", "B"]);
  });

  it("is a count per panel, and totals them by kind", () => {
    const m = matrixOf({ p1: [frame("A", [], ["tiny"])], p2: [frame("A", ["clipped"], ["tiny"]), frame("B", [], ["tiny"])] });
    expect(m).toEqual({ p1: { A: { tiny: 1 } }, p2: { A: { clipped: 1, tiny: 1 }, B: { tiny: 1 } } });
    expect(totals(m).p2).toMatchObject({ clipped: 1, tiny: 2, wasted: 0 });
  });

  it("finds a count that rose or is new, and one that fell or went away, and says nothing of one that held", () => {
    const base = { p: { A: { tiny: 2, wasted: 1 }, B: { clipped: 1 } } };
    const now = { p: { A: { tiny: 3, wasted: 1 }, B: { clipped: 0 }, C: { stacked: 1 } } };
    const { rose, fell } = compareMatrix(base, now);
    expect(rose).toEqual([
      { panel: "p", widget: "A", kind: "tiny", was: 2, now: 3 },
      { panel: "p", widget: "C", kind: "stacked", was: 0, now: 1 },
    ]);
    expect(fell).toEqual([{ panel: "p", widget: "B", kind: "clipped", was: 1, now: 0 }]);
    expect(compareMatrix(base, base)).toEqual({ rose: [], fell: [] });
  });

  it("counts each panel's frames, and splits them from the counts in a baseline file", () => {
    expect(frameCounts({ p1: [frame("A"), frame("B")], p2: [] })).toEqual({ p1: 2, p2: 0 });
    expect(splitBaseline({ _frames: { p: 3 }, p: { A: { tiny: 1 } } })).toEqual({ counts: { p: { A: { tiny: 1 } } }, frames: { p: 3 } });
    expect(splitBaseline({ p: { A: { tiny: 1 } } })).toEqual({ counts: { p: { A: { tiny: 1 } } }, frames: {} });
  });

  it("finds a panel whose frame count is not the baseline's, and one it has no count for", () => {
    expect(compareFrames({ p1: 813, p2: 800 }, { p1: 813, p2: 790, p3: 5 })).toEqual({ differ: [{ panel: "p2", was: 800, now: 790 }], unrecorded: ["p3"] });
    expect(compareFrames({ p1: 813 }, { p1: 813 })).toEqual({ differ: [], unrecorded: [] });
    expect(compareFrames({}, { p1: 813 })).toEqual({ differ: [], unrecorded: ["p1"] });
  });
});
