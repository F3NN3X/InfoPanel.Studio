import type { AppearancePreset } from "@/lib/appearance-presets";
import { SAMPLE_PRESET_GROUPS } from "@/lib/screen-templates/sample-presets";
import { GALLERY_IDS, lookName, lookPreset, lookPresetId } from "./look-gallery-model";

/**
 * The themes the palette names and applies by id (a favourite, the theme a level wears): a saved theme, a built-in
 * theme, or an imported pack. Its own chunk, loaded when the palette opens: the names and presets live with the gallery.
 */

export interface NamedTheme {
  id: string;
  name: string;
  /** What Apply writes. */
  preset: AppearancePreset;
  /** A Look or a pack (it keeps the level's own values), not a saved theme. */
  look: boolean;
}

const SAMPLES = SAMPLE_PRESET_GROUPS.flatMap((g) => g.presets);

/** The themes `ids` name, in order; an id that names none (a theme deleted or a pack removed since) is left out. */
export async function namedThemes(ids: readonly string[], saved: readonly AppearancePreset[]): Promise<NamedTheme[]> {
  const known = (id: string): NamedTheme | undefined => {
    const own = saved.find((p) => p.id === id);
    if (own) return { id, name: own.name, preset: own, look: false };
    if (!GALLERY_IDS.includes(id)) return undefined;
    const name = lookName(id);
    return { id, name, preset: lookPreset({ id, name, description: "" }, SAMPLES.find((p) => p.id === lookPresetId(id))), look: true };
  };
  const unknown = ids.filter((id) => !known(id));
  let packs: readonly { id: string; name: string }[] = [];
  if (unknown.length > 0) {
    try {
      const store = await import("@/looks/user-packs");
      await store.registerUserPacks();
      packs = await store.listUserPacks();
    } catch {
      // Packs unavailable: their favourites are left out.
    }
  }
  return ids.flatMap((id) => {
    const theme = known(id);
    const pack = packs.find((p) => p.id === id);
    return theme ? [theme] : pack ? [{ id, name: pack.name, preset: lookPreset({ id, name: pack.name, description: "" }), look: true }] : [];
  });
}
