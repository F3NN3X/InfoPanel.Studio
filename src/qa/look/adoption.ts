import { CLASSIC_LOOK, DEFAULT_SKIN_LOOK } from "@/looks/ids";
import { lookColours, type CheckOptions } from "@/qa/engine/adoption";
import type { QaTheme } from "./theme";

/** The fonts the adoption check holds a worn pack's text to: its Look's faces, its pack faces and the family each of its CSS rules sets first; none for a Look that is not a pack. */
export function packFonts(theme: QaTheme): string[] {
  const pack = theme.pack;
  if (!pack) return [];
  // the first family of each `font-family` its CSS sets is its own choice (Paper's labels: ui-monospace), as are its pack faces
  const named = [...(pack.css ?? "").matchAll(/font-family\s*:\s*([^;}]+)/g)].map((m) => m[1].split(",")[0].trim().replace(/^["']|["']$/g, ""));
  return [...new Set([...Object.values(pack.look.fonts ?? {}).filter((f): f is string => !!f), ...(pack.css?.match(/pack-[\w-]+/g) ?? []), ...named])];
}

/**
 * What the theme check holds frames to under a Look: the colour and font checks run under a worn Look only, never Classic's (its colours
 * are what the others are held to); under Classic, the default skin or none the check reads contrast alone, which every Look is held to
 * (docs/theming.md).
 */
export function adoptionOptions(look: string, worn: QaTheme): CheckOptions {
  return look && look !== CLASSIC_LOOK && look !== DEFAULT_SKIN_LOOK ? { colours: lookColours(worn.pack?.look, worn.pack?.css, worn.variant), fonts: packFonts(worn) } : { colours: [], fonts: [], contrastOnly: true };
}
