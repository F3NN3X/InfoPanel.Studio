import type { DashboardModule, ModuleSettings } from "@/modules/types";

export interface ViewPlan {
  id: string;
  name: string;
  c: number;
  r: number;
  /** What picks the view: its key and the settings it sets with it, over the page's. */
  settings: ModuleSettings;
}

/**
 * The views row of a widget with more than one view: each view at its default size (else the widget's, else 2x2), never
 * under its minimum, picked by the widget's view key with the settings the view brings.
 */
export function viewPlans(mod: Pick<DashboardModule, "views" | "viewKey" | "defaultSize" | "minCols" | "minRows">): ViewPlan[] {
  if (!mod.views || mod.views.length < 2) return [];
  const key = mod.viewKey ?? "view";
  return mod.views.map((v) => {
    const [dc, dr] = v.defaultSize ?? mod.defaultSize ?? [2, 2];
    const [mc, mr] = v.minSize ?? [mod.minCols ?? 1, mod.minRows ?? 1];
    return { id: v.id, name: v.name, c: Math.max(dc, mc), r: Math.max(dr, mr), settings: { ...v.applies, [key]: v.id } };
  });
}
