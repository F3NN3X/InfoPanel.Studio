import { useEffect, useMemo, useState } from "react";
import type { DashboardModule } from "@/modules/types";
import { isCodeId, isPackageId, isRecipeId, recipeModule, useModulesVersion } from "@/widgets/recipe/resolve";
import { listUserWidgets } from "@/widgets/recipe/store";
import { packages, subscribePackages, widgetManifest } from "@/widgets/scripted/packages";

/**
 * The widgets the page draws beside the built-ins: the widget packages the server holds (installed, and a folder loaded under
 * Marketplace › Developer), its recipes and its code widgets, each drawn through the kiosk's own runtime (`recipeModule`) from the
 * server's data, never the fixtures. A server without them (a Vite dev server, a fresh scratch server) lists none, so the page's
 * frames, and every baseline read from them, are only the built-ins.
 */

/** The sections they are drawn in, after the built-ins' categories. */
export const USER_CATEGORIES = ["Packages", "Recipes"] as const;

/** An id the page draws through `recipeModule`: a widget package (`plugin.<publisher>.<name>`), a recipe (`recipe:<name>`) or a code widget (`ext:<publisher>.<name>`). */
export const isUserWidgetId = (id: string): boolean => isPackageId(id) || isRecipeId(id) || isCodeId(id);

export interface UserWidgetMeta {
  title?: string;
  /** `[default, min]` in cells, from a package's manifest. */
  size?: { default: [number, number]; min: [number, number] };
}

/** A user widget as the page draws it: its runtime module, under its own title and sizes, in the Packages or Recipes section. */
export function userModule(id: string, meta: UserWidgetMeta = {}): DashboardModule | undefined {
  const mod = recipeModule(id);
  if (!mod) return undefined;
  const size = meta.size;
  return {
    ...mod,
    title: meta.title || mod.title,
    category: isPackageId(id) ? "Packages" : "Recipes",
    ...(size ? { defaultSize: size.default, minCols: size.min[0], minRows: size.min[1] } : {}),
  };
}

/** A user widget the server lists: its id and what the page names and sizes it by. */
export interface UserWidget extends UserWidgetMeta {
  id: string;
  /** What its content is on the server (a package's version and manifest hash, a recipe's or code widget's version and size): another is another widget to check. */
  revision: string;
}

/** Every widget package (none refused), recipe and code widget the server lists, sorted by id. */
export async function listUserWidgetIds(): Promise<UserWidget[]> {
  const [listed, user] = await Promise.all([packages().catch(() => []), listUserWidgets()]);
  const fromPackages = listed.flatMap((p): UserWidget[] => {
    const m = p.problems?.length ? undefined : widgetManifest(p);
    return m ? [{ id: p.id, title: m.title, size: m.size, revision: `${p.version ?? ""}#${p.manifestSha256 ?? ""}` }] : [];
  });
  const fromWidgets = user.off ? [] : user.list.map((w): UserWidget => ({ id: w.id, title: w.name, revision: `${w.version}#${w.size}` }));
  return [...fromPackages, ...fromWidgets].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** A list's widgets and their revisions, as one text: two reads of the same content are the same. */
const signature = (list: readonly UserWidget[]): string => list.map((w) => `${w.id}=${w.revision}`).join("\n");

/**
 * The user widgets as modules, read once the page is up and again when the server's package list changes (a Developer folder
 * reloads); rebuilt when a module learns its settings late. `revisions` is each one's content on the server, by id: it changes only for a
 * widget whose content did, so what was checked on the others still holds. `read` is true once the first read ended, also when it failed.
 */
export function useUserWidgets(): { modules: DashboardModule[]; revisions: ReadonlyMap<string, string>; read: boolean } {
  const [listed, setListed] = useState<UserWidget[]>([]);
  const [ended, setEnded] = useState(false);
  const version = useModulesVersion();
  useEffect(() => {
    let live = true;
    const read = () =>
      void listUserWidgetIds()
        .then((l) => live && setListed(l))
        .finally(() => live && setEnded(true));
    read();
    const stop = subscribePackages(read);
    return () => {
      live = false;
      stop();
    };
  }, []);
  // `version` changes when a made module learned its settings: rebuild them then (what they draw is the same content)
  const modules = useMemo(() => listed.flatMap((w) => userModule(w.id, w) ?? []), [listed, version]);
  // a read that lists the same widgets at the same revisions keeps the revisions it had, so nothing is checked again for it
  const same = signature(listed);
  const revisions = useMemo(() => new Map(listed.map((w) => [w.id, w.revision])), [same]);
  return { modules, revisions, read: ended };
}

/** The `module=` ids that name a user widget the server has not listed (yet): drawn through the runtime all the same. */
export function namedUserModules(ids: readonly string[] | undefined, listed: readonly DashboardModule[]): DashboardModule[] {
  return (ids ?? []).filter((id) => isUserWidgetId(id) && !listed.some((m) => m.id === id)).flatMap((id) => userModule(id) ?? []);
}
