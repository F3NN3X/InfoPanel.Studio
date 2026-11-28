import { useEffect, useState } from "react";
import { rederived, type Look } from "@/looks/look";
import type { Placement, ProfileView } from "@/lib/layout";
import { followedZoneSnapshot } from "@/lib/theme-derived-colours";
import type { ModuleSettings } from "@/modules/types";

/** The built-in Looks with variants, once their chunk has loaded (none meanwhile): what an accent pick derives a variant's colours again from. */
export function useVariantLooks(): readonly Look[] {
  const [looks, setLooks] = useState<readonly Look[]>([]);
  useEffect(() => {
    let live = true;
    void import("@/looks/samples").then((m) => live && setLooks(Object.values(m.SAMPLE_LOOKS).filter((l) => (l.variants ?? []).length > 0)));
    return () => {
      live = false;
    };
  }, []);
  return looks;
}

/**
 * The colours one of `looks`' variants derived from the level's accent as it was (`values`), derived again from `to`
 * (`rederived`); none where the level shows no variant's or its accent is not its own.
 */
export function derivedFor(looks: readonly Look[], values: ModuleSettings, to: unknown): Record<string, string> | undefined {
  const from = values.accent;
  if (typeof to !== "string" || typeof from !== "string" || from === "" || to === from) return undefined;
  for (const look of looks) {
    const hit = rederived(look, values, to, from);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * A widget Accent knob's edit of the page (`ids`: the widgets it edits, `edit`: the knob's write into one): each widget's patch
 * with the colours a variant of its own derived from its old accent derived from the new one (`derivedFor`), and the screen's
 * snapshot of what a theme wrote into that widget following them (`followedZoneSnapshot`), so a Look picked next still takes them
 * back. One view, so one undo step.
 */
export function withKnobOnView(view: ProfileView, ids: ReadonlySet<string>, looks: readonly Look[], patch: ModuleSettings, edit: (z: Placement, patch: ModuleSettings) => Placement): ProfileView {
  let applied = view.appliedTheme;
  const placements = view.placements.map((z) => {
    if (!ids.has(z.id)) return z;
    const derived = derivedFor(looks, z.settings ?? {}, patch.accent);
    if (derived && applied) applied = followedZoneSnapshot(applied, z.id, z.settings ?? {}, derived);
    return edit(z, derived ? { ...patch, ...derived } : patch);
  });
  return { ...view, placements, ...(applied !== view.appliedTheme ? { appliedTheme: applied } : null) };
}
