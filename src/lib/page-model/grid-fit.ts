/**
 * Whether a screen still fits a smaller grid: the one check behind Edit's page inspector and Screen settings (`regrid`).
 * Every page counts, since they share the grid: widget zones, a free canvas's widgets on cells, and widgets pinned in place
 * (config v21), which keep their cells on every page. Items on cells (`ITEM_ID`) are clamped by the regrid, not refused. Pure.
 */
import { CANVAS_ID, ITEM_ID, type MonitorProfile, type Placement } from "../layout.ts";
import { isGridPin, pinnedPlacement } from "../pinned.ts";
import { freeCanvasOf } from "../screens/list.ts";
import type { StoredItem, WidgetItem } from "../infopanel/import/stored.ts";
import type { CellBox } from "./model.ts";
import { obj } from "./stored-items.ts";

export const outside = (c: CellBox, cols: number, rows: number) => c.col + c.cols - 1 > cols || c.row + c.rows - 1 > rows;
export const zoneCells = (p: Placement): CellBox => ({ col: p.colStart, row: p.rowStart, cols: p.colSpan, rows: p.rowSpan });
const widgetRecord = (item: StoredItem): WidgetItem | null => (item.kind === "Image" ? ((obj(item.$)?.widget as WidgetItem | undefined) ?? null) : null);
const kidsOf = (item: StoredItem): StoredItem[] => (Array.isArray(item.DisplayItems) ? (item.DisplayItems as StoredItem[]) : []);

/** The canvas's widget items that would leave the grid, by name. */
function canvasMisfits(items: readonly StoredItem[], cols: number, rows: number): string[] {
  return items.flatMap((it) => {
    const w = widgetRecord(it);
    if (w?.cell && outside(w.cell, cols, rows)) return [typeof it.Name === "string" && it.Name ? it.Name : w.module];
    return it.kind === "Group" ? canvasMisfits(kidsOf(it), cols, rows) : [];
  });
}

/** The names of what would fall outside a `cols` × `rows` grid, on any page or pinned (empty: it fits). `nameOf` names a widget zone. */
export function gridMisfits(profile: Pick<MonitorProfile, "pages" | "pinned" | "cols" | "rows">, cols: number, rows: number, nameOf: (p: Placement) => string): string[] {
  const misfits = profile.pages.flatMap((page) => {
    const whole = freeCanvasOf(profile, page);
    if (whole) return whole.canvas ? canvasMisfits(whole.canvas.items, cols, rows) : [];
    return page.placements
      .filter((p) => p.module !== ITEM_ID && outside(zoneCells(p), cols, rows))
      .map((p) => (p.module === CANVAS_ID ? p.canvas?.source.name || nameOf(p) : nameOf(p)));
  });
  const pins = (profile.pinned?.items ?? []).filter(isGridPin).filter((it) => outside({ col: it.at.colStart, row: it.at.rowStart, cols: it.at.colSpan, rows: it.at.rowSpan }, cols, rows));
  return [...misfits, ...pins.map((it) => it.name ?? nameOf(pinnedPlacement(it)))];
}

/** The pages that are one imported canvas not loaded yet: their widgets can't be checked, so the grid can't change under them. */
export function unloadedPages(profile: Pick<MonitorProfile, "pages" | "cols" | "rows">): string[] {
  return profile.pages.filter((page) => {
    const whole = freeCanvasOf(profile, page);
    return whole !== null && !whole.canvas;
  }).map((page) => page.name);
}
