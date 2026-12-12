import { SURFACES_MODULE } from "@/qa/data/catalog";
import { planSizesBy, planSurfaces, SURFACES_ID, type Canvas, type Frame, type Panel, type QaUrl, type SizesRule } from "@/qa/engine";
import type { DashboardModule } from "@/modules/types";
import { ownerSizes, type UserScreens } from "./user-screens";

/** Sizes: the spans asked for, the classic list, or what suits the Panel with the sizes the widget has on the user's screens. */
export const sizeRuleOf = (url: Pick<QaUrl, "spans" | "classic">, user: UserScreens | undefined, widget: string): SizesRule => ({ spans: url.spans, classic: url.classic, screens: ownerSizes(user, widget) });

/** What a listed entry draws for Check all and the list's dots: a widget at the sizes, the app's surfaces once. */
export const framesFor = (m: Pick<DashboardModule, "id" | "minCols" | "minRows" | "defaultSize">, panel: Panel, rule: SizesRule): Frame[] => (m.id === SURFACES_ID ? planSurfaces(panel) : planSizesBy(m, panel, rule));

/**
 * The entry the page is about: on Surfaces always the app's (a `w=` beside it is the widget Sizes and Free come back to), otherwise the
 * widget `w` names (never the surfaces entry), else the first listed widget.
 */
export function subjectOf(canvas: Canvas, w: string, catalog: readonly DashboardModule[], listed: readonly DashboardModule[]): DashboardModule | undefined {
  if (canvas === "surfaces") return SURFACES_MODULE;
  return catalog.find((m) => m.id === w && m.id !== SURFACES_ID) ?? listed.find((m) => m.id !== SURFACES_ID);
}
