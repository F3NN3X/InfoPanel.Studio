/**
 * A Panel: the screen a widget is checked on, its size in px and its grid. It sets the cell shape for every canvas (a span's px,
 * a screen's zones, a free frame's snap), with the kiosk's own track math (`profile-grid.ts`), so a frame is the size it is on
 * that screen. In the URL it is `<w>x<h>/<cols>x<rows>`, with `/<gap>,<padding>` where they are not the app's defaults.
 */
import { hintOf, SIZE_PRESETS } from "@/components/templates/size-presets";
import { shapeClassOf, type ShapeClass } from "@/lib/infopanel/templates/layout";
import type { MonitorProfile } from "@/lib/layout";
import { GRID_LIMITS } from "@/lib/page-model/model";
import { DEFAULT_GRID_GAP, KIOSK_EDGE_INSET, MAX_SPACING, profileGap, profilePadding, trackSize } from "@/lib/profile-grid";

export interface Panel {
  width: number;
  height: number;
  cols: number;
  rows: number;
  /** Between cells, px. */
  gap: number;
  /** Around the grid, px. */
  padding: number;
}

/** What a fresh install checks on: a 7″ panel, 12x6, the kiosk's gap and edge inset. */
export const DEFAULT_PANEL: Panel = { width: 1024, height: 600, cols: 12, rows: 6, gap: DEFAULT_GRID_GAP, padding: KIOSK_EDGE_INSET };

/** The real size of one cell of a panel (MyDefault: about 156x42; the default panel 73x87.3). */
export function cellPx(panel: Panel): { w: number; h: number } {
  return { w: trackSize(panel.width - 2 * panel.padding, panel.cols, panel.gap), h: trackSize(panel.height - 2 * panel.padding, panel.rows, panel.gap) };
}

/** A screen as a Panel: its size, grid, and the gap and padding its kiosk page draws with. */
export function panelOf(profile: Pick<MonitorProfile, "width" | "height" | "cols" | "rows" | "gap" | "padding" | "fit" | "edges">): Panel {
  return { width: profile.width, height: profile.height, cols: profile.cols, rows: profile.rows, gap: profileGap(profile), padding: profilePadding(profile, true) };
}

const PX = { min: 100, max: 8000 };
const inRange = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** A screen size (`1024x600`), each side 100 to 8000 px; anything else: none. */
export function parseSize(size: string): { width: number; height: number } | undefined {
  const m = /^(\d+)x(\d+)$/.exec(size);
  const [width, height] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  return inRange(width, PX.min, PX.max) && inRange(height, PX.min, PX.max) ? { width, height } : undefined;
}

/** A screen's grid (`16x12`), within the app's `GRID_LIMITS`; anything else: none. */
export function parseCells(cells: string): { cols: number; rows: number } | undefined {
  const m = /^(\d+)x(\d+)$/.exec(cells);
  const [cols, rows] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  return inRange(cols, GRID_LIMITS.cols.min, GRID_LIMITS.cols.max) && inRange(rows, GRID_LIMITS.rows.min, GRID_LIMITS.rows.max) ? { cols, rows } : undefined;
}

/** A screen's `<gap>,<padding>` in px, each 0 to the app's `MAX_SPACING`; anything else: none. */
export function parseSpacing(spacing: string): { gap: number; padding: number } | undefined {
  const m = /^(\d+),(\d+)$/.exec(spacing);
  const [gap, padding] = m ? [Number(m[1]), Number(m[2])] : [-1, -1];
  return inRange(gap, 0, MAX_SPACING) && inRange(padding, 0, MAX_SPACING) ? { gap, padding } : undefined;
}

/**
 * The grid a preset size gets, by its shape class: twelve columns wherever they fit (the app's first screen and the Cores
 * template's grids), rows for the shape. A tall panel is the standard grid on its side.
 */
const PRESET_GRID: Readonly<Record<ShapeClass, { cols: number; rows: number }>> = {
  strip: { cols: 12, rows: 2 },
  wide: { cols: 12, rows: 4 },
  standard: { cols: 12, rows: 6 },
  tall: { cols: 6, rows: 12 },
};

/** The Panel a size is with its preset grid and the app's gap and padding. */
export const presetPanel = (size: { width: number; height: number }): Panel => ({
  ...DEFAULT_PANEL,
  width: size.width,
  height: size.height,
  ...PRESET_GRID[shapeClassOf(size.width, size.height)],
});

export interface PanelPreset {
  /** `<w>x<h>`, as the URL names it. */
  id: string;
  panel: Panel;
  /** The panel it is ("7″ panel"), where it is a known one. */
  hint?: string;
  /** The shape class a picker groups it under. */
  shape: ShapeClass;
}

/** The app's own panel sizes (the New screen dialog's), each with its preset grid. */
export const PANEL_PRESETS: readonly PanelPreset[] = SIZE_PRESETS.map((s) => ({ id: `${s.width}x${s.height}`, panel: presetPanel(s), hint: hintOf(s), shape: shapeClassOf(s.width, s.height) }));

/** The smallest cell a Panel may have, px on either axis: a grid packed tighter than this draws nothing worth checking. */
export const MIN_CELL_PX = 8;

/**
 * A Panel from the URL: `<w>x<h>/<cols>x<rows>` with an optional `/<gap>,<padding>`, or `<w>x<h>` alone for that size with its preset
 * grid. Out of bounds, a cell under `MIN_CELL_PX` (each part in bounds, but the grid, gaps and padding fill the size), or anything
 * else: none.
 */
export function parsePanel(text: string): Panel | undefined {
  const [sizeText, cellsText, spacingText, ...rest] = text.split("/");
  const size = parseSize(sizeText);
  if (!size || rest.length) return undefined;
  const cells = cellsText === undefined ? undefined : parseCells(cellsText);
  const spacing = spacingText === undefined ? { gap: DEFAULT_PANEL.gap, padding: DEFAULT_PANEL.padding } : parseSpacing(spacingText);
  const panel = cellsText === undefined ? presetPanel(size) : cells && spacing ? { ...size, ...cells, ...spacing } : undefined;
  if (!panel) return undefined;
  const cell = cellPx(panel);
  return cell.w >= MIN_CELL_PX && cell.h >= MIN_CELL_PX ? panel : undefined;
}

/** A Panel as the URL writes it: its spacing only where it is not the app's default. */
export function formatPanel(panel: Panel): string {
  const spacing = panel.gap === DEFAULT_PANEL.gap && panel.padding === DEFAULT_PANEL.padding ? "" : `/${panel.gap},${panel.padding}`;
  return `${panel.width}x${panel.height}/${panel.cols}x${panel.rows}${spacing}`;
}

export const samePanel = (a: Panel, b: Panel): boolean => formatPanel(a) === formatPanel(b);
