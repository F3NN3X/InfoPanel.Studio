// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { elementOf, probeCheck } from "@/qa/engine/checks";
import type { Frame } from "@/qa/engine/frames";
import { DEFAULT_PANEL } from "@/qa/engine/panel";

// `__qa2.findings({ detail: true })`: each overflow's element as it was read, its box from the frame's corner, its text and its card's view.
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top }) as DOMRect;
const frame: Frame = { key: "Clock@2x1", widget: "Clock", canvas: "sizes", span: { cols: 2, rows: 1 }, px: { w: 100, h: 50 }, cell: { w: 46, h: 50 }, panel: DEFAULT_PANEL, below: false };

function boxWith(html: string) {
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = html;
  box.getBoundingClientRect = () => rect(10, 20, 100, 50);
  return box;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("qa engine: a finding's element", () => {
  it("reads its box from the frame's corner, its text collapsed and the view its card draws", () => {
    const box = boxWith('<div data-wp-tier="" data-wp-view="ring"><span>  12:00\n  PM </span></div>');
    const span = box.querySelector("span")!;
    span.getBoundingClientRect = () => rect(15.555, 25, 120, 10);
    expect(elementOf(box, span)).toEqual({ rects: [[5.56, 5, 120, 10]], text: "12:00 PM", view: "ring" });
  });

  it("adds an overlap's other element after it, and names no view the card does not", () => {
    const box = boxWith('<div data-wp-tier=""><b>a</b><i>b</i></div>');
    const [b, i] = [box.querySelector("b")!, box.querySelector("i")!];
    b.getBoundingClientRect = () => rect(10, 20, 5, 5);
    i.getBoundingClientRect = () => rect(12, 20, 5, 5);
    expect(elementOf(box, b, i)).toEqual({ rects: [[0, 0, 5, 5], [2, 0, 5, 5]], text: "a" });
  });

  it("goes with each overflow the probe finds", () => {
    const box = boxWith('<p style="white-space: nowrap">a line too long</p>');
    const p = box.querySelector("p")!;
    p.getBoundingClientRect = () => rect(10, 20, 130, 10);
    const found = probeCheck(box, { look: "", variant: "", data: "fixtures", build: "test", frame });
    expect(found.find((f) => f.kind === "overflow" && f.evidence?.startsWith("p"))?.element).toEqual({ rects: [[0, 0, 130, 10]], text: "a line too long" });
  });
});
