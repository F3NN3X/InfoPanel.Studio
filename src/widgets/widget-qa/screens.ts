import type { ShapeClass } from "@/lib/infopanel/templates/layout";
import type { MonitorProfile, ProfileView } from "@/lib/layout";
import type { TemplateInput } from "@/lib/screen-templates/instantiate";
import { cellPx as panelCellPx, PANEL_PRESETS, panelOf, parseCells, parseSize, parseSpacing } from "@/qa/engine/panel";
import { buildScreen as build, pageNumber, screenPage as pageOf, type ScreenBuild } from "@/qa/engine/screens";
import type { QaState } from "./params";

export { SCREEN_LAYOUTS, screenZones, type ScreenBuild, type ScreenLayout, type ScreenZone } from "@/qa/engine/screens";

export interface ScreenSize {
  width: number;
  height: number;
  /** The panel it is ("7″ panel"), where it is a known one. */
  hint?: string;
  /** The shape class a picker groups it under. */
  shape: ShapeClass;
}

/** The app's own panel sizes, with the label and shape class the New screen dialog sorts them by. */
export const SCREEN_SIZES: readonly ScreenSize[] = PANEL_PRESETS.map((p) => ({ width: p.panel.width, height: p.panel.height, hint: p.hint, shape: p.shape }));

/** The screen a `screen=` view draws, with the size, grid and spacing the URL asks for (`buildScreen` in the engine). */
export function buildScreen(state: Pick<QaState, "screen" | "size" | "cells" | "spacing">, sensors?: TemplateInput["sensors"]): Promise<ScreenBuild> {
  return build({ layout: state.screen, size: parseSize(state.size), cells: parseCells(state.cells), spacing: parseSpacing(state.spacing) }, sensors);
}

/** The real size of one cell of a profile at its width and height, and the gap between cells (MyDefault: about 156x42). */
export function cellPx(profile: MonitorProfile): { w: number; h: number; gap: number } {
  const panel = panelOf(profile);
  return { ...panelCellPx(panel), gap: panel.gap };
}

/** The page a screen view draws (`page=`, 1-based; past the last page, the last) and that page as the kiosk's grid sees it. */
export const screenPage = (profile: MonitorProfile, page: string): { n: number; view: ProfileView } => pageOf(profile, pageNumber(page));
