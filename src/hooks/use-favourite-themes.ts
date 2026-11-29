import { useEffect, useSyncExternalStore } from "react";
import { parseFavourites, THEME_FAVOURITES_KEY, toggleFavourite } from "@/lib/theme-favourites";
import { fetchStudioPrefs, saveStudioPref } from "@/lib/studio-prefs";

// One list for the whole page (the strip, Browse and the palette each read it): this session's copy, filled from
// localStorage the first time and then kept by the writes below.
let memory: string[] | undefined;
const listeners = new Set<() => void>();

function snapshot(): string[] {
  if (memory) return memory;
  try {
    memory = parseFavourites(localStorage.getItem(THEME_FAVOURITES_KEY));
  } catch {
    memory = [];
  }
  return memory;
}

/** Takes `next` as the list when it differs, in this browser (the copy in localStorage included) and for every reader. */
function take(next: string[]): boolean {
  const now = snapshot();
  if (next.length === now.length && next.every((id, i) => id === now[i])) return false;
  memory = next;
  try {
    localStorage.setItem(THEME_FAVOURITES_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: this page only.
  }
  for (const l of listeners) l();
  return true;
}

function subscribe(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_FAVOURITES_KEY || e.key === null) take(parseFavourites(e.newValue));
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Adds the theme to the favourites or takes it out, here and on the server. */
function toggle(id: string): void {
  const next = toggleFavourite(snapshot(), id);
  if (!take(next)) return;
  void saveStudioPref(THEME_FAVOURITES_KEY, next).catch(() => {
    // Server unreachable: saved in this browser only.
  });
}

export interface FavouriteThemes {
  /** The favourite themes' ids, in the order they were starred. */
  ids: readonly string[];
  has: (id: string) => boolean;
  toggle: (id: string) => void;
}

/**
 * The favourite themes. The server keeps them (/api/studio-prefs), so they follow the user between the app window and a
 * browser studio; localStorage holds this browser's copy, read at once. The server's is read on mount and whenever the
 * page comes back to the front, after a change made elsewhere. Ids that name no theme are the reader's to ignore.
 */
export function useFavouriteThemes(): FavouriteThemes {
  const ids = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    let alive = true;
    const pull = () =>
      void fetchStudioPrefs()
        .then((prefs) => {
          const saved = prefs[THEME_FAVOURITES_KEY];
          if (alive && saved !== undefined) take(parseFavourites(saved));
        })
        .catch(() => {
          // Server unreachable: this browser's copy stands.
        });
    const onVisible = () => {
      if (document.visibilityState === "visible") pull();
    };
    pull();
    window.addEventListener("focus", pull);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.removeEventListener("focus", pull);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return { ids, has: (id) => ids.includes(id), toggle };
}
