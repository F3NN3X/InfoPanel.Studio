// @vitest-environment happy-dom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PriorityRow } from "@/widgets/core/PriorityRow";
import { probeBox, probeElements } from "@/qa/engine/probe";

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top }) as DOMRect;
function leaf(parent: Element, text: string, bounds: DOMRect, lines: DOMRect[]) {
  const el = parent.appendChild(document.createElement("span"));
  el.textContent = text;
  el.getBoundingClientRect = () => bounds;
  el.getClientRects = () => lines as unknown as DOMRectList;
  return el;
}
function zone() {
  const root = document.createElement("div");
  root.getBoundingClientRect = () => rect(0, 0, 400, 100);
  return root;
}

describe("probeBox edges", () => {
  it("names the sides an element pokes out of the zone box by", () => {
    const root = zone();
    leaf(root, "wide", rect(10, -6, 430, 20), [rect(10, -6, 430, 20)]);
    const exceeds = probeBox(root).filter((i) => i.kind === "exceeds");
    expect(exceeds).toHaveLength(1);
    expect(exceeds[0]).toMatchObject({ dx: 30, dy: 6, edges: ["top", "right"] });
  });
});

describe("probeBox overlaps", () => {
  it("does not flag a wrapped run whose bounding box spans the line of the text before it", () => {
    const root = zone();
    leaf(root, "name", rect(0, 0, 40, 16), [rect(0, 0, 40, 16)]);
    // wraps onto a second line: the bounding box covers the first line's right side, the painted boxes do not touch the name
    leaf(root, "a long message", rect(0, 0, 300, 32), [rect(44, 0, 300, 16), rect(0, 16, 120, 32)]);
    expect(probeBox(root).filter((i) => i.kind === "overlaps")).toEqual([]);
  });

  it("still flags text that is painted over other text", () => {
    const root = zone();
    leaf(root, "name", rect(0, 0, 40, 16), [rect(0, 0, 40, 16)]);
    leaf(root, "message", rect(20, 0, 120, 16), [rect(20, 0, 120, 16)]);
    expect(probeBox(root).filter((i) => i.kind === "overlaps")).toHaveLength(1);
  });

  it("names the two elements of an overlap for the inspector's outline, and probeBox lists the same issues", () => {
    const root = zone();
    const name = leaf(root, "name", rect(0, 0, 40, 16), [rect(0, 0, 40, 16)]);
    const message = leaf(root, "message", rect(20, 0, 120, 16), [rect(20, 0, 120, 16)]);
    const [overlap] = probeElements(root).filter((p) => p.issue.kind === "overlaps");
    expect(overlap).toMatchObject({ el: name, other: message });
    expect(probeElements(root).map((p) => p.issue)).toEqual(probeBox(root));
  });

  it("skips a widget's hidden measuring copy (`data-qa-measure`), which repeats text drawn in the row", () => {
    const root = zone();
    const row = root.appendChild(document.createElement("div"));
    leaf(row, "GPU 90 %", rect(0, 0, 60, 16), [rect(0, 0, 60, 16)]);
    const copy = row.appendChild(document.createElement("div"));
    copy.setAttribute("data-qa-measure", "");
    leaf(copy, "GPU 90 %", rect(0, 0, 60, 16), [rect(0, 0, 60, 16)]);
    expect(probeBox(root).filter((i) => i.kind === "overlaps")).toEqual([]);
    // without the marker the same copy is the overlap the probe reported
    copy.removeAttribute("data-qa-measure");
    expect(probeBox(root).filter((i) => i.kind === "overlaps")).toHaveLength(1);
  });

  it("finds no overlap in a real PriorityRow, whose measuring copy draws the same text at the same place", () => {
    const { container } = render(<PriorityRow items={[{ key: "gpu", node: <b>GPU 90 %</b>, priority: 1, label: "GPU" }]} />);
    const root = container;
    root.getBoundingClientRect = () => rect(0, 0, 400, 100);
    for (const b of root.querySelectorAll("b")) {
      b.getBoundingClientRect = () => rect(0, 0, 60, 16);
      b.getClientRects = () => [rect(0, 0, 60, 16)] as unknown as DOMRectList;
    }
    expect(root.querySelectorAll("b")).toHaveLength(2);
    expect(probeBox(root).filter((i) => i.kind === "overlaps")).toEqual([]);
  });

  it("flags two wrapped runs whose painted lines overlap", () => {
    const root = zone();
    leaf(root, "first message", rect(0, 0, 200, 32), [rect(0, 0, 200, 16), rect(0, 16, 120, 32)]);
    leaf(root, "second message", rect(0, 8, 200, 24), [rect(0, 8, 200, 24)]);
    expect(probeBox(root).filter((i) => i.kind === "overlaps")).toHaveLength(1);
  });
});

// The theme audit's every run flagged StreamMixer's strips "clipped": the range input Base UI puts in a fader's thumb for a screen reader,
// hidden with an inline clip rather than the `sr-only` class.
describe("visually hidden content", () => {
  it("is hidden whether `sr-only`, a zero clip or a 50% clip-path writes it", async () => {
    const { visuallyHidden } = await import("@/qa/engine/probe");
    const el = (cls = "") => Object.assign(document.createElement("input"), { className: cls });
    const none = { clip: "auto", clipPath: "none" };
    expect(visuallyHidden(el("sr-only"), none)).toBe(true);
    expect(visuallyHidden(el(), { clip: "rect(0px, 0px, 0px, 0px)", clipPath: "none" })).toBe(true);
    expect(visuallyHidden(el(), { clip: "auto", clipPath: "inset(50%)" })).toBe(true);
    expect(visuallyHidden(el(), none)).toBe(false);
    expect(visuallyHidden(el(), { clip: "auto", clipPath: "inset(10%)" })).toBe(false);
  });
});

// MenuBar's stats at 4x2: a label over its value, the unit's content area a pixel into the label's line (12px text on a 16px line).
describe("text a line apart", () => {
  it("does not overlap where the boxes meet by a pixel, and does where they cross", async () => {
    const { overlaps } = await import("@/widgets/qa-geometry");
    const label = { left: 317, top: 373, right: 442, bottom: 388 };
    expect(overlaps(label, { left: 340, top: 387, right: 351, bottom: 404 }, 2, 1.5)).toBe(0);
    expect(overlaps(label, { left: 340, top: 380, right: 351, bottom: 404 }, 2, 1.5)).toBeGreaterThan(0);
    // the default keeps its meaning for the other callers
    expect(overlaps(label, { left: 340, top: 387, right: 351, bottom: 404 })).toBe(11);
  });
});

describe("emptyState", () => {
  it("reads the first marked empty state's text, and nothing from a frame that draws content", async () => {
    const { emptyState } = await import("@/qa/engine/probe");
    const box = document.createElement("div");
    box.innerHTML = '<div><span>CPU</span><span>54%</span></div>';
    expect(emptyState(box)).toBeUndefined();
    box.innerHTML = '<div data-wp-empty=""><i>sports_esports</i>\n  <span>Pick a data source</span></div><div data-wp-empty="">No data</div>';
    expect(emptyState(box)).toBe("sports_esports Pick a data source");
    box.innerHTML = '<div data-wp-empty=""></div>';
    expect(emptyState(box)).toBe("an empty state");
  });
});

describe("emptyState of a frame that draws nothing", () => {
  it("names a mounted frame with nothing in it, and leaves a frame that has not mounted yet", async () => {
    const { emptyState, NOTHING } = await import("@/qa/engine/probe");
    const box = document.createElement("div");
    expect(emptyState(box)).toBeUndefined();
    box.setAttribute("data-qa-mounted", "");
    expect(emptyState(box)).toBe(NOTHING);
  });
});
