import { describe, expect, it } from "vitest";
import { boxOf, easeHistory, fillRows, fitByRank, fitGrid, afterHero, heroPx, lowStrip, pickBy, roomy, rowPx, rowsFor, shapeOf, squareHero, summaryShape, tileHero, tierOf } from "@/widgets/core/layout";

describe("tierOf", () => {
  it("splits at 220×140, 340×210 and 500×320", () => {
    expect(tierOf(219, 400)).toBe("xs");
    expect(tierOf(400, 139)).toBe("xs");
    expect(tierOf(220, 140)).toBe("sm");
    expect(tierOf(339, 400)).toBe("sm");
    expect(tierOf(600, 209)).toBe("sm");
    expect(tierOf(340, 210)).toBe("md");
    expect(tierOf(499, 600)).toBe("md");
    expect(tierOf(600, 319)).toBe("md");
    expect(tierOf(500, 320)).toBe("lg");
  });
});

describe("shapeOf", () => {
  it("detects strips (ratio ≥ 2.6 and under 160 tall: one row of a square grid)", () => {
    expect(shapeOf(260, 100)).toBe("strip");
    expect(shapeOf(259, 100)).toBe("box");
    expect(shapeOf(624, 150)).toBe("strip"); // 4x1 at cell 150
    expect(shapeOf(780, 160)).toBe("box");
    // 4x4 on a 1920×550 profile of 12×12 cells (~156×42 each): wide but four rows tall, not a strip
    expect(shapeOf(635, 178)).toBe("box");
  });
  it("detects tiles under 240×240", () => {
    expect(shapeOf(239, 239)).toBe("tile");
    expect(shapeOf(240, 239)).toBe("box");
  });
});

describe("lowStrip", () => {
  it("is a strip one short grid row tall (a 1920x550 panel's 42 px), not a 110 px row nor an unmeasured box", () => {
    expect(lowStrip(42)).toBe(true);
    expect(lowStrip(55)).toBe(true);
    expect(lowStrip(56)).toBe(false);
    expect(lowStrip(87)).toBe(false);
    expect(lowStrip(0)).toBe(false);
  });
});

describe("fitByRank", () => {
  const w = (s: string) => s.length * 10;
  it("keeps what fits in rank order, stops at the first that does not, and shows them in their own order", () => {
    expect(fitByRank(["cpu", "gpu", "ram"], w, 110, 10)).toEqual(["cpu", "gpu", "ram"]);
    expect(fitByRank(["cpu", "gpu", "ram"], w, 70, 10)).toEqual(["cpu", "gpu"]);
    // an alert (rank 0) is kept before the configured order, and the row still reads in that order
    expect(fitByRank(["cpu", "gpu", "ram"], w, 70, 10, (k) => (k === "ram" ? 0 : 1))).toEqual(["cpu", "ram"]);
    expect(fitByRank(["cpu", "gpu", "ram"], w, 30, 10, (k) => (k === "gpu" ? 0 : 1))).toEqual(["gpu"]);
    // a lower rank that would fit after one that does not is not taken in its place
    expect(fitByRank(["cpu", "a", "longer"], w, 45, 0, (k) => (k === "a" ? 2 : k === "cpu" ? 0 : 1))).toEqual(["cpu"]);
  });
  it("treats a width that is not a number as not fitting, so the drop still works", () => {
    expect(fitByRank(["cpu", "gpu", "ram"], (k) => (k === "gpu" ? Number.NaN : 30), 200, 10)).toEqual(["cpu"]);
    expect(fitByRank(["cpu"], () => Number.NaN, 200, 10)).toEqual(["cpu"]);
  });
  it("keeps the first by rank even when it alone is wider than the room", () => {
    expect(fitByRank(["memory"], w, 20, 10)).toEqual(["memory"]);
    expect(fitByRank([], w, 20, 10)).toEqual([]);
  });
});

describe("summaryShape", () => {
  it("auto shows the summary card in tile, strip and column zones only", () => {
    expect(summaryShape("auto", "tile", 110, 110)).toBe("tile");
    expect(summaryShape(undefined, "strip", 400, 110)).toBe("strip");
    expect(summaryShape("auto", "column", 110, 300)).toBe("column");
    expect(summaryShape("auto", "box", 400, 300)).toBeNull();
  });

});

describe("boxOf", () => {
  it("measures the tier and shape on the zoomed size", () => {
    expect(boxOf(600, 400, "auto")).toMatchObject({ size: "lg", shape: "box" });
    expect(boxOf(600, 400, "auto", 2)).toMatchObject({ w: 300, h: 200, size: "sm", shape: "box" });
    expect(boxOf(200, 200, undefined, 0.5)).toMatchObject({ w: 400, h: 400, size: "md" });
  });
});

describe("pickBy", () => {
  it("picks the tier's entry, md otherwise", () => {
    expect(pickBy("xs", { xs: 1, md: 2 })).toBe(1);
    expect(pickBy("lg", { xs: 1, md: 2 })).toBe(2);
  });
});

describe("easeHistory", () => {
  it("eases toward each new value", () => {
    expect(easeHistory([0, 0], 100, 48, 0.5)).toEqual([0, 0, 50]);
    expect(easeHistory([0, 0], 100, 48, 1)).toEqual([0, 0, 100]);
  });
  it("ignores non-finite values", () => {
    const h = [1, 2];
    expect(easeHistory(h, NaN)).toBe(h);
  });
});

describe("fitGrid", () => {
  it.each([
    ["three in a wide box: one row", 3, 600, 200, { cols: 3, rows: 1 }],
    ["four in a square: 2×2", 4, 400, 400, { cols: 2, rows: 2 }],
    ["five at 720×640: 3 + 2", 5, 720, 640, { cols: 3, rows: 2 }],
    ["one: 1×1", 1, 300, 200, { cols: 1, rows: 1 }],
    ["tall box stacks them", 3, 100, 600, { cols: 1, rows: 3 }],
  ])("%s", (_name, n, w, h, want) => {
    expect(fitGrid(n, w, h)).toMatchObject(want);
  });
  it("sizes the cell by the tighter side, minus the gaps", () => {
    expect(fitGrid(4, 420, 420, { gap: 20 }).cell).toBe(200);
    expect(fitGrid(1, 300, 100, { aspect: 2 }).cell).toBe(200);
  });
  it("has no grid for no items", () => {
    expect(fitGrid(0, 400, 400)).toEqual({ cols: 0, rows: 0, cell: 0 });
  });
});

describe("rowsFor", () => {
  it("grows rows from the minimum to the maximum before it adds a gap", () => {
    expect(rowsFor(400, 4, 36, 64)).toEqual({ n: 4, rowH: 64 });
    expect(rowsFor(160, 4, 36, 64)).toEqual({ n: 4, rowH: 40 });
  });
  it("shows only the rows that fit, and always one", () => {
    expect(rowsFor(100, 6, 36, 64)).toEqual({ n: 2, rowH: 50 });
    expect(rowsFor(10, 3, 36, 64)).toEqual({ n: 1, rowH: 36 });
  });
});

describe("roomy", () => {
  it("is the 4x4 box and up, not a 2x2 or a wide strip", () => {
    expect(roomy(432, 400)).toBe(true);
    expect(roomy(216, 216)).toBe(false);
    expect(roomy(900, 200)).toBe(false);
  });
});

describe("rowPx", () => {
  it("grows a row height by ROOMY_SCALE in a roomy box and rounds it", () => {
    expect(rowPx(20, 432, 400)).toBe(25);
    expect(rowPx(18, 432, 400)).toBe(23);
  });
  it("keeps the height in any smaller box, and before the box is measured", () => {
    expect(rowPx(20, 216, 216)).toBe(20);
    expect(rowPx(28, 900, 200)).toBe(28);
    expect(rowPx(28, 0, 0)).toBe(28);
  });
});

describe("fillRows", () => {
  it("leaves a box below roomy as it is: no row height, no spread", () => {
    expect(fillRows(300, 5, 20, 10, false)).toEqual({ rowH: undefined, spread: false });
  });
  it("grows the rows to fill the height, up to 1.6x the minimum", () => {
    expect(fillRows(300, 11, 20, 10, true)).toEqual({ rowH: 20, spread: true });
    expect(fillRows(300, 4, 20, 10, true)).toEqual({ rowH: 32, spread: true });
  });
  it("caps a row at 52px, and never below the minimum", () => {
    expect(fillRows(900, 3, 40, 10, true).rowH).toBe(52);
    expect(fillRows(900, 3, 60, 10, true).rowH).toBe(60);
  });
});

describe("heroPx", () => {
  it("is a share of the width held under a share of the height", () => {
    expect(heroPx(432, 400)).toBe(80);
    expect(heroPx(1000, 300)).toBe(60);
  });
});

describe("tileHero and squareHero", () => {
  it("take a 2x2-sized card, and the Weather glyph only a square-ish one", () => {
    expect(tileHero(199, 228)).toBe(false);
    expect(tileHero(200, 200)).toBe(true);
    expect(tileHero(339, 339)).toBe(true);
    expect(tileHero(340, 340)).toBe(false);
    expect(squareHero(228, 228)).toBe(true);
    expect(squareHero(300, 200)).toBe(false); // 100 apart on 300 wide
    expect(squareHero(300, 230)).toBe(true);
  });
});

describe("afterHero", () => {
  it("starts the bars under a hero at the second reading, and leaves a lone reading or a small box alone", () => {
    expect(afterHero(["a", "b", "c"], true)).toEqual(["b", "c"]);
    expect(afterHero(["a"], true)).toEqual(["a"]);
    expect(afterHero(["a", "b"], false)).toEqual(["a", "b"]);
  });
});
