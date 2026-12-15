// The whole-profile "does this grid fit" check Edit's inspector and Screen settings share (F-014): ordinary zones on every
// page, free canvases' widgets on cells, and widgets pinned in place, each named.
import { describe, expect, it } from "vitest";
import type { MonitorProfile, Placement } from "@/lib/layout";
import { gridMisfits } from "@/lib/page-model/grid-fit";

const zone = (id: string, col: number, row: number, cols: number, rows: number): Placement => ({
  id, module: "Clock", colStart: col, rowStart: row, colSpan: cols, rowSpan: rows, visible: true,
});
const pin = (name: string, at: { colStart: number; rowStart: number; colSpan: number; rowSpan: number }) => ({
  id: `pin-${name}`, at, show: "all" as const, visible: true, name, placement: { id: `w-${name}`, module: "Clock" },
});
const screen = (extra: Partial<MonitorProfile> = {}): MonitorProfile => ({
  id: "s", name: "Desk", width: 1024, height: 600, cols: 4, rows: 3, fit: "fill",
  pages: [{ id: "main", name: "Main", placements: [zone("a", 1, 1, 2, 2), zone("b", 3, 1, 1, 1)] }, { id: "two", name: "Two", placements: [zone("c", 1, 1, 1, 1)] }],
  ...extra,
});
const nameOf = (p: Placement) => p.id;

describe("gridMisfits", () => {
  it("names a grid pin alone across the last column", () => {
    const s = screen({ pinned: { items: [pin("Pinned CPU", { colStart: 4, rowStart: 2, colSpan: 1, rowSpan: 1 })] } });
    expect(gridMisfits(s, 3, 3, nameOf)).toEqual(["Pinned CPU"]);
  });

  it("names a grid pin alone across the last row", () => {
    const s = screen({ pinned: { items: [pin("Pinned CPU", { colStart: 1, rowStart: 3, colSpan: 1, rowSpan: 1 })] } });
    expect(gridMisfits(s, 4, 2, nameOf)).toEqual(["Pinned CPU"]);
  });

  it("counts a pin by its far edge, and stops counting once it moves inward", () => {
    const wide = screen({ pinned: { items: [pin("Wide", { colStart: 3, rowStart: 1, colSpan: 2, rowSpan: 1 })] } });
    expect(gridMisfits(wide, 3, 3, nameOf)).toEqual(["Wide"]);
    const inward = screen({ pinned: { items: [pin("Wide", { colStart: 2, rowStart: 1, colSpan: 2, rowSpan: 1 })] } });
    expect(gridMisfits(inward, 3, 3, nameOf)).toEqual([]);
  });

  it("names a pin by its widget when it has no name, and ignores edge pins", () => {
    const s = screen({
      pinned: {
        items: [
          { id: "p1", at: { colStart: 4, rowStart: 1, colSpan: 1, rowSpan: 1 }, show: "all" as const, visible: true, placement: { id: "w1", module: "Clock" } },
          { id: "p2", edge: "bottom" as const, mode: "overlay" as const, thickness: 40, show: "all" as const, visible: true, placement: { id: "w2", module: "Clock" } },
        ],
      } as MonitorProfile["pinned"],
    });
    expect(gridMisfits(s, 3, 3, nameOf)).toEqual(["w1"]);
  });

  it("still names ordinary zones on every page", () => {
    expect(gridMisfits(screen(), 2, 1, nameOf)).toEqual(["a", "b"]);
  });
});
