// The recipes on the server as Add rows, for the studio's Add panel: listed, each loaded and validated (`store.ts`, shared with the
// recipe renderer) and made a row (`recipe-item.ts`), in a lazy chunk, so the studio entry carries only this hook.
// A recipe the validator refuses is not offered; with user widgets switched off on the server the list is empty.
import { useEffect, useState } from "react";
import type { AddItem } from "@/components/studio/add-catalog";

let pending: Promise<readonly AddItem[]> | undefined;
let loaded: readonly AddItem[] = [];

/** The Add rows of the recipes the server holds that pass the validator, loaded once (again after `reloadRecipes` or a change to either list). */
export const loadRecipeItems = (): Promise<readonly AddItem[]> => (pending ??= import("@/components/studio/recipe-item").then((m) => m.recipeItems()));

/** The user's widgets a page rail's slot can hold (P6), from the same chunk; read afresh each time (the rail editor opens). */
export const loadUserRailWidgets = () => import("@/components/studio/recipe-item").then((m) => m.userRailWidgets());

/** Whoever shows the rows (`useRecipeItems`): told when the list is to be read again. */
const listeners = new Set<() => void>();

/** Reads the list again (a package was installed, imported or removed): now, for every Add panel open, and on the next load. */
export const reloadRecipes = (): void => {
  pending = undefined;
  for (const l of listeners) l();
};

/** The recipes' Add rows, empty until the list has loaded; and whether the server couldn't give the lists they come from, so they may be old. */
export function useRecipeItems(): { rows: readonly AddItem[]; unread: boolean } {
  const [list, setList] = useState({ rows: loaded, unread: false });
  useEffect(() => {
    let live = true;
    const read = () =>
      void Promise.all([loadRecipeItems(), import("@/components/studio/recipe-item")]).then(([rows, m]) => {
        loaded = rows;
        if (live) setList({ rows, unread: m.rowsUnread() });
      });
    read();
    // read again when the store changes: an install from the Marketplace, a folder under test, a removal (in this window, or
    // seen in a list a page polls), or can be read again
    const again = () => {
      pending = undefined;
      read();
    };
    listeners.add(again);
    let stop: (() => void) | undefined;
    void import("@/components/studio/recipe-item").then((m) => {
      if (live) stop = m.watchRows(again);
    });
    return () => {
      live = false;
      listeners.delete(again);
      stop?.();
    };
  }, []);
  return list;
}
