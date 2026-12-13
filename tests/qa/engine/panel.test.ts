import { describe, expect, it } from "vitest";
import { cellPx, DEFAULT_PANEL, formatPanel, MIN_CELL_PX, PANEL_PRESETS, panelOf, parsePanel, presetPanel, type Panel } from "@/qa/engine/panel";
import { buildScreen } from "@/qa/engine/screens";
import { DEFAULT_GRID_GAP, KIOSK_EDGE_INSET, MAX_SPACING } from "@/lib/profile-grid";
import { GRID_LIMITS } from "@/lib/page-model/model";

const myDefault = async () => {
  const r = await buildScreen({ layout: "my-default" });
  if ("refused" in r) throw new Error(r.refused);
  return r.profile;
};

describe("qa engine panel", () => {
  it("defaults to a 1024x600 panel at 12x6 with the kiosk's gap and edge inset", () => {
    expect(DEFAULT_PANEL).toEqual({ width: 1024, height: 600, cols: 12, rows: 6, gap: DEFAULT_GRID_GAP, padding: KIOSK_EDGE_INSET });
    const c = cellPx(DEFAULT_PANEL);
    // (1024 - 2*8 - 11*12) / 12 and (600 - 2*8 - 5*12) / 6
    expect(c.w).toBe(73);
    expect(c.h).toBeCloseTo(87.33, 2);
  });

  it("reads MyDefault as its panel, a cell of about 156x42", async () => {
    const profile = await myDefault();
    const panel = panelOf(profile);
    expect(panel).toMatchObject({ width: 1920, height: 550, cols: 12, rows: 12 });
    const c = cellPx(panel);
    expect(Math.round(c.w)).toBe(156);
    expect(Math.round(c.h)).toBe(42);
  });

  it("takes a profile's unset gap and padding as the kiosk draws them", () => {
    const profile = { width: 800, height: 480, cols: 6, rows: 4, fit: "fill" as const };
    expect(panelOf(profile)).toEqual({ width: 800, height: 480, cols: 6, rows: 4, gap: DEFAULT_GRID_GAP, padding: KIOSK_EDGE_INSET });
    expect(panelOf({ ...profile, gap: 4, padding: 0 })).toMatchObject({ gap: 4, padding: 0 });
  });

  it("round-trips a panel, leaving default spacing out", () => {
    const own: Panel = { width: 1920, height: 550, cols: 12, rows: 12, gap: 4, padding: 2 };
    expect(formatPanel(own)).toBe("1920x550/12x12/4,2");
    expect(parsePanel(formatPanel(own))).toEqual(own);
    expect(formatPanel(DEFAULT_PANEL)).toBe("1024x600/12x6");
    expect(parsePanel("1024x600/12x6")).toEqual(DEFAULT_PANEL);
    expect(parsePanel("1920x550/12x12/0,0")).toMatchObject({ gap: 0, padding: 0 });
  });

  it("reads a size alone as that size with its preset grid", () => {
    expect(parsePanel("1024x600")).toEqual(DEFAULT_PANEL);
    expect(parsePanel("1920x480")).toMatchObject({ cols: 12, rows: 2 });
    expect(parsePanel("1920x720")).toMatchObject({ cols: 12, rows: 4 });
    expect(parsePanel("600x1024")).toMatchObject({ cols: 6, rows: 12 });
  });

  it("refuses sizes, grids and spacing out of bounds, and anything malformed", () => {
    expect(parsePanel("99x600/12x6")).toBeUndefined();
    expect(parsePanel("100x100/2x1")).toBeDefined();
    expect(parsePanel("8000x8000/12x6")).toBeDefined();
    expect(parsePanel("8001x600/12x6")).toBeUndefined();
    expect(parsePanel(`1024x600/${GRID_LIMITS.cols.min - 1}x6`)).toBeUndefined();
    expect(parsePanel(`1024x600/${GRID_LIMITS.cols.max}x${GRID_LIMITS.rows.max}`)).toBeDefined();
    expect(parsePanel(`1024x600/${GRID_LIMITS.cols.max + 1}x6`)).toBeUndefined();
    expect(parsePanel(`1024x600/12x${GRID_LIMITS.rows.min - 1}`)).toBeUndefined();
    expect(parsePanel(`8000x8000/12x6/${MAX_SPACING},${MAX_SPACING}`)).toBeDefined();
    expect(parsePanel(`1024x600/12x6/${MAX_SPACING + 1},0`)).toBeUndefined();
    for (const bad of ["", "1024", "1024x600/", "1024x600/12x6/8", "1024x600/12x6/8,8/x", "1024.5x600/12x6", "-1x600/12x6", "1024x600/12x6/-1,0"]) expect(parsePanel(bad), bad).toBeUndefined();
  });

  it("refuses a panel whose parts are each in bounds but whose cell is under the floor", () => {
    // (100 - 16 - 11*12) / 12 = -4 px
    expect(parsePanel("100x100/12x6")).toBeUndefined();
    expect(parsePanel("100x100/64x32/200,200")).toBeUndefined();
    expect(parsePanel(`1024x600/12x6/${MAX_SPACING},${MAX_SPACING}`)).toBeUndefined();
    // 8 px exactly is a cell: (8*12 + 11*12 + 2*8) wide
    expect(parsePanel(`${8 * 12 + 11 * 12 + 16}x600/12x6`)).toMatchObject({ cols: 12 });
    expect(cellPx(parsePanel(`${8 * 12 + 11 * 12 + 16}x600/12x6`)!).w).toBe(MIN_CELL_PX);
    expect(parsePanel(`${8 * 12 + 11 * 12 + 15}x600/12x6`)).toBeUndefined();
    expect(parsePanel("100x500/24x24/0,0")).toBeUndefined();
  });

  it("offers the app's panel sizes, each with its preset grid and id", () => {
    const seven = PANEL_PRESETS.find((p) => p.id === "1024x600");
    expect(seven).toMatchObject({ hint: "7″ panel", shape: "standard", panel: DEFAULT_PANEL });
    for (const p of PANEL_PRESETS) {
      expect(p.id).toBe(`${p.panel.width}x${p.panel.height}`);
      expect(parsePanel(p.id)).toEqual(p.panel);
      expect(presetPanel(p.panel)).toEqual(p.panel);
    }
  });
});
