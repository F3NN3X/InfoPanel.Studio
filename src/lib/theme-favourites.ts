// The theme favourites: a studio preference (never per screen, never in config.json), a short list of theme ids: Look
// ids, imported-pack ids and saved-theme ids. The server keeps it (studio.themeFavourites in /api/studio-prefs,
// sidegrid-server's studio_prefs.rs); localStorage holds this browser's copy.

export const THEME_FAVOURITES_KEY = "studio.themeFavourites";
/** The most themes a list holds (the server refuses more). */
export const FAVOURITES_MAX = 50;
/** The longest id the server takes. */
const FAVOURITE_ID_MAX = 200;

/** A list from what the server or localStorage held (an array, or its JSON text): its ids once each, in order, up to the cap; anything else is none. */
export function parseFavourites(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const ids = list.filter((id): id is string => typeof id === "string" && id !== "" && id.length <= FAVOURITE_ID_MAX);
  return [...new Set(ids)].slice(0, FAVOURITES_MAX);
}

/** The list with `id` added at the end, or taken out when it is there; the same list when it is full. */
export function toggleFavourite(list: readonly string[], id: string): string[] {
  if (list.includes(id)) return list.filter((x) => x !== id);
  return list.length >= FAVOURITES_MAX ? [...list] : [...list, id];
}

/** The theme a level wears as a card id: its snapshot when that is a saved theme here, else its Look. */
export function appliedThemeId(snapshotId: string | undefined, savedIds: readonly string[], lookId: string): string {
  return snapshotId !== undefined && savedIds.includes(snapshotId) ? snapshotId : lookId;
}
