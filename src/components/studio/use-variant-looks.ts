import { useEffect, useState } from "react";
import { rederived, type Look } from "@/looks/look";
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

/** A knob's patch for one widget, with the colours a variant of its own derived from its old accent derived from the new one (`derivedFor` over its own values). */
export const withDerivedFor = (looks: readonly Look[], own: ModuleSettings | undefined, patch: ModuleSettings): ModuleSettings => {
  const derived = derivedFor(looks, own ?? {}, patch.accent);
  return derived ? { ...patch, ...derived } : patch;
};
