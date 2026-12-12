import { SURFACES_MODULE } from "@/qa/data/catalog";
import { planSizes, planSurfaces, SURFACES_ID, type Canvas, type Frame, type Panel } from "@/qa/engine";
import type { DashboardModule } from "@/modules/types";

/** What a listed entry draws for Check all and the list's dots: a widget at the sizes, the app's surfaces once. */
export const framesFor = (m: Pick<DashboardModule, "id" | "minCols" | "minRows">, panel: Panel, spans: [number, number][]): Frame[] => (m.id === SURFACES_ID ? planSurfaces(panel) : planSizes(m, panel, spans));

/**
 * The entry the page is about: on Surfaces always the app's (a `w=` beside it is the widget Sizes and Free come back to), otherwise the
 * widget `w` names (never the surfaces entry), else the first listed widget.
 */
export function subjectOf(canvas: Canvas, w: string, catalog: readonly DashboardModule[], listed: readonly DashboardModule[]): DashboardModule | undefined {
  if (canvas === "surfaces") return SURFACES_MODULE;
  return catalog.find((m) => m.id === w && m.id !== SURFACES_ID) ?? listed.find((m) => m.id !== SURFACES_ID);
}
