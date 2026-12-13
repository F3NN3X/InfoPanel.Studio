/**
 * The frame planner: which frames a canvas draws, each with a stable key, its span, its px size on the Panel and whether it is under
 * its widget's minimum. Sizes: a widget at each span. Screen: every zone of a layout's page, built at the Panel's size and grid.
 * Free: a widget at a dragged px size, placed on the nearest whole cells. Surfaces: the app's own surfaces (`surfaces.ts`), each at its px, as frames of `AppSurfaces`.
 */
import type { AppliedTheme } from "@/lib/applied-theme";
import type { MonitorProfile, Placement } from "@/lib/layout";
import type { TemplateInput } from "@/lib/screen-templates/instantiate";
import { GRID_LIMITS } from "@/lib/page-model/model";
import type { DashboardModule } from "@/modules/types";
import { lowStrip } from "@/widgets/core/layout";
import { cellPx, type Panel } from "./panel";
import { askOf, buildScreen, screenPage, screenZones } from "./screens";
import { SURFACES, SURFACES_ID } from "./surfaces";

export type Canvas = "sizes" | "screen" | "free" | "surfaces";
export const CANVASES: readonly Canvas[] = ["sizes", "screen", "free", "surfaces"];

export const DEFAULT_SPANS = "1x1,2x1,3x1,1x2,2x2,4x2";

/** Spans as `2x1,4x2`: each whole cells from 1 to the app's `GRID_LIMITS`; a part that is not one (`2x1x9`, `1.5x1`, `99x1`) is left out. */
export function parseSpans(spans: string): [number, number][] {
  return spans.split(",").flatMap((s): [number, number][] => {
    const m = /^(\d+)x(\d+)$/.exec(s.trim());
    const [c, r] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
    return c >= 1 && c <= GRID_LIMITS.cols.max && r >= 1 && r <= GRID_LIMITS.rows.max ? [[c, r]] : [];
  });
}

/** A free frame's size in px (`360x228`), each side 40 to 2000; anything else: none. */
export function parseFree(free: string): [number, number] | undefined {
  const m = /^(\d+)x(\d+)$/.exec(free);
  if (!m) return undefined;
  const [w, h] = [Number(m[1]), Number(m[2])];
  return w >= 40 && h >= 40 && w <= 2000 && h <= 2000 ? [w, h] : undefined;
}

/** The grid span a px size draws as (a free frame's placement): the nearest whole cells, at least one. */
export const spanOf = (px: number, cell: number, gap: number): number => Math.max(1, Math.round((px + gap) / (cell + gap)));

/** The pixel size of an n-cell span. */
export const spanSize = (n: number, cell: number, gap: number) => n * cell + (n - 1) * gap;

/**
 * What a widget's declared minimum (cells) asks in px: its cells on the 110 px grid with the app's 8 px gap, where the minimums were set.
 * That is its **full minimum**. Its **one-line minimum** is as wide, and a line tall (`MIN_LINE_PX`): a strip under 56 px tall draws one line.
 */
const MIN_CELL_PX = 110;
const MIN_GAP_PX = 8;
export const MIN_LINE_PX = 24;

/** How a frame stands against its widget's minimum: `full` (checked as always), `one-line` (a strip under the full minimum, checked against the one-line rules), `no-one-line` (that strip, for a widget with no one-line form: not checked) or `below` (not checked). */
export type Fit = "full" | "one-line" | "no-one-line" | "below";

export function fitOf(mod: Pick<DashboardModule, "minCols" | "minRows" | "oneLine"> | undefined, px: { w: number; h: number }): Fit {
  const w = spanSize(mod?.minCols ?? 1, MIN_CELL_PX, MIN_GAP_PX);
  const h = spanSize(mod?.minRows ?? 1, MIN_CELL_PX, MIN_GAP_PX);
  // a px short of a cell is no less: spans are whole cells of a panel whose cell is a fraction of a px
  if (px.w >= w - 1 && px.h >= h - 1) return "full";
  if (!(lowStrip(px.h) && px.w >= w - 1 && px.h >= MIN_LINE_PX)) return "below";
  return mod?.oneLine === false ? "no-one-line" : "one-line";
}

/** The px a kind of frame is aimed at, by shape class: a one-line strip, a tile, a wide strip, a column, a box and a roomy box. */
export const SIZE_TARGETS: readonly { shape: string; w: number; h: number }[] = [
  { shape: "one-line", w: 320, h: 40 },
  { shape: "tile", w: 160, h: 160 },
  { shape: "strip", w: 480, h: 110 },
  { shape: "column", w: 110, h: 320 },
  { shape: "box", w: 360, h: 240 },
  { shape: "roomy", w: 600, h: 360 },
];

/** A size a widget has on one of the owner's screens: its cells there, on that screen's panel. */
export interface ScreenSize {
  screen: string;
  panel: Panel;
  cols: number;
  rows: number;
}

/** What Sizes draws: unset, the spans that suit the panel; `spans`, exactly those; `classic`, the old fixed list. */
export interface SizesRule {
  spans?: readonly [number, number][];
  classic?: boolean;
  /** The widget's sizes on the owner's screens, marked "on <screen>". */
  screens?: readonly ScreenSize[];
}

export interface FramePlan {
  c: number;
  r: number;
  /** Smaller than the module's minimum: drawn as a dimmed placeholder, not rendered. */
  below: boolean;
}

/** Under the minimum: either side smaller than the widget's (unset: 1). */
const isBelow = (mod: Pick<DashboardModule, "minCols" | "minRows"> | undefined, c: number, r: number) => c < (mod?.minCols ?? 1) || r < (mod?.minRows ?? 1);

export function framePlan(mod: Pick<DashboardModule, "minCols" | "minRows">, spans: [number, number][]): FramePlan[] {
  return spans.map(([c, r]) => ({ c, r, below: isBelow(mod, c, r) }));
}

/** What the planner reads of a widget: its id and minimum (a `DashboardModule` is one). */
export type WidgetRef = Pick<DashboardModule, "id" | "minCols" | "minRows" | "oneLine"> & Partial<Pick<DashboardModule, "defaultSize">>;

export interface PlanInput {
  canvas: Canvas;
  /** Sizes and free: the widget drawn. Screen: only its zones; unset, every zone. */
  widget?: WidgetRef;
  panel: Panel;
  /** Sizes: the spans; unset, what suits the panel (`planSizesFor`), or with `classic` the old fixed list. */
  spans?: readonly [number, number][];
  classic?: boolean;
  /** Sizes: the widget's sizes on the owner's screens. */
  screens?: readonly ScreenSize[];
  /** Screen: `my-default` or a screen template id. */
  layout?: string;
  /** Screen: the page, 1-based; unset, 1. */
  page?: number;
  /** Free: the size in px. */
  free?: readonly [number, number];
  /** Screen: the widgets whose minimums its zones are held to; a zone's widget not in it has none. */
  catalog?: readonly WidgetRef[];
  /** Screen: the sensors a template binds its roles to. */
  sensors?: TemplateInput["sensors"];
  /** Screen: live data, so a widget package draws as itself, not a placeholder. */
  live?: boolean;
}

export interface Frame {
  /** `<widget>@<c>x<r>`, `<widget>@zone:<placement id>`, `<widget>@free:<w>x<h>` or `AppSurfaces@surface:<surface id>:<c>x<r>`: the same on every plan of the same input. */
  key: string;
  widget: string;
  canvas: Canvas;
  span: { cols: number; rows: number };
  /** The frame's size in px on the Panel. */
  px: { w: number; h: number };
  /** The Panel's cell in px. */
  cell: { w: number; h: number };
  /** The Panel it is planned on. */
  panel: Panel;
  below: boolean;
  /** Sizes by the panel: under the full minimum but a strip wide enough for one line, so checked against the one-line rules. */
  oneLine?: boolean;
  /** Sizes by the panel: that strip, for a widget with no one-line form (`oneLine: false` in its meta): drawn greyed, not checked. */
  noOneLine?: boolean;
  /** Sizes: the owner's screens this size is placed at, as "on <screen>"; such a frame is checked even under the minimum, as the owner places the widget there. */
  onScreen?: string;
  /** Screen: the zone's placement and the layout it is on. */
  placement?: Placement;
  layout?: string;
  /** Screen: a widget package on fixture data, drawn as a labelled placeholder and not checked. */
  placeholder?: boolean;
  /** Surfaces: the app's surface drawn (`SURFACES`), and whether it is chrome (the theme check holds pack decoration off it). */
  surface?: string;
  chrome?: boolean;
}

export interface Plan {
  frames: Frame[];
  /** Screen: why it cannot be drawn (an unknown layout, a grid too small for its widgets). */
  refused?: string;
  /** Screen: what the build could not do (roles with no sensor here). */
  note?: string;
  /** Screen: what was built, the page drawn (past the last page, the last) and the layout's own grid (a note's `at` names a grid that differs). */
  screen?: { profile: MonitorProfile; applied?: AppliedTheme; page: number; grid: { cols: number; rows: number } };
}

const DEFAULT_SPAN_LIST = parseSpans(DEFAULT_SPANS);

function sizeFrame(widget: WidgetRef, panel: Panel, c: number, r: number, fit?: Fit, onScreen?: string): Frame {
  const cell = cellPx(panel);
  const px = { w: spanSize(c, cell.w, panel.gap), h: spanSize(r, cell.h, panel.gap) };
  const below = fit ? (fit === "below" || fit === "no-one-line") && !onScreen : isBelow(widget, c, r);
  return { key: `${widget.id}@${c}x${r}`, widget: widget.id, canvas: "sizes", span: { cols: c, rows: r }, px, cell, panel, below, ...(fit === "one-line" ? { oneLine: true } : {}), ...(fit === "no-one-line" && below ? { noOneLine: true } : {}), ...(onScreen ? { onScreen } : {}) };
}

/** The frames of a widget at each span, once each, judged in whole cells against its minimum. */
export function planSizes(widget: WidgetRef, panel: Panel, spans: readonly [number, number][] = DEFAULT_SPAN_LIST): Frame[] {
  const seen = new Set<string>();
  return spans.flatMap(([c, r]) => {
    const key = `${widget.id}@${c}x${r}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [sizeFrame(widget, panel, c, r)];
  });
}

/** A span on `panel` as the px of an `n`-cell span on `from` projects to. */
const projected = (n: number, axis: "w" | "h", from: Panel, panel: Panel, max: number) => Math.min(max, spanOf(spanSize(n, cellPx(from)[axis], from.gap), cellPx(panel)[axis], panel.gap));

/**
 * The frames Sizes draws for a panel: a px target per shape class and the widget's default size, each projected onto the panel's cells
 * (`spanOf`), smallest first and each span once, those under the widget's minimum left out; then the sizes the widget has on the owner's
 * screens, marked "on <screen>" and kept even under the minimum, and checked (the owner places the widget there). A one-line strip of a widget with no
 * one-line form is kept greyed, not checked. Whole cells of a 110 px grid would put 1x1 and
 * 2x1 on the same 1x3 of a 156x42 cell, so the targets are in px.
 */
export function planSizesFor(widget: WidgetRef, panel: Panel, screens: readonly ScreenSize[] = []): Frame[] {
  const cell = cellPx(panel);
  const span = (w: number, h: number, up = false): [number, number] => {
    const n = (px: number, c: number) => (up ? Math.max(1, Math.ceil((px + panel.gap) / (c + panel.gap) - 1e-6)) : spanOf(px, c, panel.gap));
    return [Math.min(panel.cols, n(w, cell.w)), Math.min(panel.rows, n(h, cell.h))];
  };
  const [dc, dr] = widget.defaultSize ?? [2, 2];
  const own = new Map<string, { c: number; r: number; on: string[]; keep: boolean }>();
  const add = (c: number, r: number, keep: boolean, on?: string) => {
    const key = `${c}x${r}`;
    const have = own.get(key);
    own.set(key, { c, r, on: [...(have?.on ?? []), ...(on && !have?.on.includes(on) ? [on] : [])], keep: keep || !!have?.keep });
  };
  for (const t of SIZE_TARGETS) add(...span(t.w, t.h), false);
  // the default rounds up: it is the size the widget is made for, so never under its own minimum
  add(...span(spanSize(dc, MIN_CELL_PX, MIN_GAP_PX), spanSize(dr, MIN_CELL_PX, MIN_GAP_PX), true), true);
  for (const s of screens) add(projected(s.cols, "w", s.panel, panel, panel.cols), projected(s.rows, "h", s.panel, panel, panel.rows), true, s.screen);
  return [...own.values()]
    .sort((a, b) => spanSize(a.c, cell.w, panel.gap) * spanSize(a.r, cell.h, panel.gap) - spanSize(b.c, cell.w, panel.gap) * spanSize(b.r, cell.h, panel.gap) || a.c - b.c)
    .map((e) => sizeFrame(widget, panel, e.c, e.r, fitOf(widget, { w: spanSize(e.c, cell.w, panel.gap), h: spanSize(e.r, cell.h, panel.gap) }), e.on.join(", ")))
    .filter((f) => !f.below || f.noOneLine || own.get(`${f.span.cols}x${f.span.rows}`)!.keep);
}

/** The frames of Sizes under a rule: exact spans, the classic list, or what suits the panel. */
export function planSizesBy(widget: WidgetRef, panel: Panel, rule: SizesRule = {}): Frame[] {
  if (rule.spans?.length) return planSizes(widget, panel, rule.spans);
  if (rule.classic) return planSizes(widget, panel);
  return planSizesFor(widget, panel, rule.screens);
}

/** A widget's free frame: its px as given, its span the nearest whole cells of the Panel. */
export function planFree(widget: WidgetRef, panel: Panel, [w, h]: readonly [number, number]): Frame {
  const cell = cellPx(panel);
  const span = { cols: spanOf(w, cell.w, panel.gap), rows: spanOf(h, cell.h, panel.gap) };
  return { key: `${widget.id}@free:${w}x${h}`, widget: widget.id, canvas: "free", span, px: { w, h }, cell, panel, below: isBelow(widget, span.cols, span.rows) };
}

/** A layout's page as frames, one per visible zone (two of the same widget are two frames), built at the Panel's size and grid. */
export async function planScreen(input: Pick<PlanInput, "widget" | "panel" | "layout" | "page" | "catalog" | "sensors" | "live">): Promise<Plan> {
  const layout = input.layout ?? "";
  const built = await buildScreen(askOf(layout, input.panel), input.sensors);
  if ("refused" in built) return { frames: [], refused: built.refused };
  const { n, view } = screenPage(built.profile, input.page ?? 1);
  const cell = cellPx(input.panel);
  const mins = new Map((input.catalog ?? []).map((w) => [w.id, w]));
  const frames = screenZones(view, input.live ?? false)
    .filter((z) => !input.widget || z.placement.module === input.widget.id)
    .map(({ placement: p, placeholder }): Frame => {
      const span = { cols: Math.max(1, Math.min(view.cols, p.colSpan)), rows: Math.max(1, p.rowSpan) };
      return {
        key: `${p.module}@zone:${p.id}`,
        widget: p.module,
        canvas: "screen",
        span,
        px: { w: spanSize(span.cols, cell.w, input.panel.gap), h: spanSize(span.rows, cell.h, input.panel.gap) },
        cell,
        panel: input.panel,
        below: isBelow(mins.get(p.module), span.cols, span.rows),
        placement: p,
        layout,
        ...(placeholder ? { placeholder } : {}),
      };
    });
  return { frames, ...(built.note ? { note: built.note } : {}), screen: { profile: built.profile, applied: built.applied, page: n, grid: built.grid } };
}

/** The app's surfaces as frames of `AppSurfaces`, each at its own px; its span the nearest whole cells of the Panel (a surface has no minimum). */
export function planSurfaces(panel: Panel): Frame[] {
  const cell = cellPx(panel);
  return SURFACES.map((s): Frame => {
    const span = { cols: spanOf(s.px.w, cell.w, panel.gap), rows: spanOf(s.px.h, cell.h, panel.gap) };
    return { key: `${SURFACES_ID}@surface:${s.id}:${span.cols}x${span.rows}`, widget: SURFACES_ID, canvas: "surfaces", span, px: { ...s.px }, cell, panel, below: false, surface: s.id, ...(s.chrome ? { chrome: true } : {}) };
  });
}

/** The frames a canvas draws. Sizes and free without a widget (or free without a size) draw none; surfaces need none. */
export async function planFrames(input: PlanInput): Promise<Plan> {
  if (input.canvas === "screen") return planScreen(input);
  if (input.canvas === "surfaces") return { frames: planSurfaces(input.panel) };
  if (!input.widget) return { frames: [] };
  if (input.canvas === "free") return { frames: input.free ? [planFree(input.widget, input.panel, input.free)] : [] };
  return { frames: planSizesBy(input.widget, input.panel, { spans: input.spans, classic: input.classic, screens: input.screens }) };
}
