import { describe, expect, it } from "vitest";
import type { Box } from "@/widgets/qa-geometry";
import { bleeds, clipBox, type ZoneBox } from "@/widgets/widget-qa/overlap";

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
// a 300x100 page with two zones side by side and a gap of 10 between them
const page = box(0, 0, 300, 100);
const zones: ZoneBox[] = [
  { id: "a", widget: "CpuMonitor", box: box(0, 0, 145, 100) },
  { id: "b", widget: "GpuMonitor", box: box(155, 0, 300, 100) },
];
const paint = (...boxes: Box[]) => boxes.map((b, i) => ({ box: b, at: `el${i}` }));

describe("widget-qa neighbour overlap", () => {
  it("finds nothing in content that stays in its zone or in the gap", () => {
    expect(bleeds(paint(box(0, 0, 145, 100), box(10, 10, 150, 90)), "a", zones, page)).toEqual([]);
  });

  it("finds content that bleeds into the zone on its right, the deepest part once", () => {
    const found = bleeds(paint(box(10, 10, 170, 50), box(10, 60, 200, 90)), "a", zones, page);
    expect(found).toEqual([{ into: "GpuMonitor", dx: 45, dy: 30, at: "el1" }]);
  });

  it("finds content off the page, before what goes into a neighbour", () => {
    const found = bleeds(paint(box(-12, 10, 40, 50), box(140, 90, 160, 104)), "a", zones, page);
    expect(found).toEqual([
      { into: null, dx: 12, dy: 0, at: "el0" },
      { into: "GpuMonitor", dx: 5, dy: 10, at: "el1" },
    ]);
  });

  it("lets a part within the tolerance through", () => {
    expect(bleeds(paint(box(-1, 0, 145, 101), box(100, 10, 156, 50)), "a", zones, page)).toEqual([]);
    expect(bleeds(paint(box(100, 10, 156, 50)), "a", zones, page, 0.5)).toEqual([{ into: "GpuMonitor", dx: 1, dy: 40, at: "el0" }]);
  });

  it("cuts a box to the boxes that clip it, to nothing where none of it is left", () => {
    expect(clipBox(box(0, 0, 200, 50), [box(10, -Infinity, 150, Infinity)])).toEqual(box(10, 0, 150, 50));
    expect(clipBox(box(0, 0, 20, 20), [box(30, 30, 40, 40)])).toBeNull();
  });
});
