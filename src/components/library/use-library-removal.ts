/**
 * Taking things out of the Library: one item (a saved panel from the config, the rest through the Library's remove), the
 * ticked cards together, and every unused file. Each asks first through a dialog the page renders from what this returns;
 * a file a screen uses stays, checked again on the live config.
 */
import { useState, type MutableRefObject } from "react";
import type { ShowToast } from "@/components/ui/toast";
import type { DashboardConfig } from "@/lib/layout";
import type { LibraryItem } from "@/lib/library";
import { isConfigItem } from "@/lib/my-library/model";
import { deletePanelPreset } from "@/components/studio/panel-preset-actions";
import { isSavedPanel } from "./library-actions";
import { deleteConfigItems, isSavedInConfig, planDelete, type DeletePlan } from "./multi-delete";
import { removedText, stayedText, type RemoveBlock } from "./remove-item";
import type { MyLibrary } from "./use-my-library";

export interface RemovalArgs {
  lib: MyLibrary;
  toast: ShowToast;
  setConfig: (update: (c: DashboardConfig) => DashboardConfig) => void;
  undo?: () => void;
  /** The studio's config as it is now, read when a removal decides which files to delete. */
  configRef: MutableRefObject<DashboardConfig>;
  items: readonly LibraryItem[];
  /** The file hashes the config names. */
  used: ReadonlySet<string>;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  /** The cards ticked for a multi-delete. */
  picked: readonly string[];
  setPicked: (ids: string[]) => void;
}

const keptWhy = (why: RemoveBlock) =>
  why === "used" ? "a screen uses its file. Take it off the screen first" : "its file is still named outside your screens, by an unsaved draft, a backup an update kept or an earlier version of an imported canvas";

interface Removed {
  removed: number;
  /** Items that stayed as a screen uses their file, and those something else does. */
  stayed: number;
  elsewhere: number;
  failed: number;
  /** Why the first of those failed. */
  why?: string;
  /** Files of the removed items that stayed. */
  files: { kept: number; inUse: number; why?: string };
}

const summary = (verb: string, r: Removed) =>
  [`${verb} ${r.removed} item${r.removed === 1 ? "" : "s"}`, r.stayed && `${r.stayed} kept: a screen uses ${r.stayed === 1 ? "its file" : "their files"}`, r.elsewhere && `${r.elsewhere} kept: ${r.elsewhere === 1 ? "its file is" : "their files are"} in use elsewhere`, stayedText(r.files), r.failed && `${r.failed} could not be removed${r.why ? `: ${r.why}` : "; try again"}`].filter(Boolean).join("; ");

export function useLibraryRemoval(a: RemovalArgs) {
  const { lib, toast, selectedId } = a;
  const [confirmRemove, setConfirmRemove] = useState<LibraryItem | null>(null);
  /** The Not used node's and Clean up's "Remove these files…", waiting for its confirm. */
  const [confirmMany, setConfirmMany] = useState<LibraryItem[] | null>(null);
  /** The multi-delete waiting for its confirm. */
  const [confirmPicked, setConfirmPicked] = useState<DeletePlan | null>(null);

  const askDeletePicked = () => setConfirmPicked(planDelete(a.picked.map((id) => a.items.find((i) => i.id === id)).filter((i): i is LibraryItem => !!i), a.used));

  /** A saved panel goes from the config (one undo step); copies already placed stay. */
  const deleteSavedPanel = (item: LibraryItem) => {
    if (selectedId === item.id) a.setSelectedId(null);
    a.setConfig((c) => deletePanelPreset(c, (item.data as { id: string }).id));
    toast(`Deleted ${item.name}`, a.undo ? { action: { label: "Undo", onClick: a.undo }, ms: 8000 } : undefined);
  };

  const askRemove = (item: LibraryItem) => {
    // Delete on a ticked card deletes the whole ticked set.
    if (a.picked.length > 1 && a.picked.includes(item.id)) return askDeletePicked();
    if (isSavedPanel(item)) return deleteSavedPanel(item);
    if (!isConfigItem(item)) setConfirmRemove(item);
  };

  const remove = (item: LibraryItem, anyway = false) => {
    // The live config: it may hold a file the saved config doesn't yet.
    lib.remove(item, () => JSON.stringify(a.configRef.current), anyway).then(
      (r) => {
        if (r.refused === "elsewhere") return toast(`Kept ${item.name}: ${keptWhy(r.refused)}`, { action: { label: "Delete anyway", onClick: () => remove(item, true) } });
        if (r.refused) return toast(`Kept ${item.name}: ${keptWhy(r.refused)}`);
        if (selectedId === item.id) a.setSelectedId(null);
        toast(removedText(item.name, r));
      },
      (e: Error) => toast(`Not removed: ${e.message}`),
    );
  };

  /** Remove each in turn; one whose file a screen uses stays (checked again here, on the live config). */
  const removeEach = async (items: readonly LibraryItem[]) => {
    let removed = 0;
    let stayed = 0;
    let elsewhere = 0;
    let failed = 0;
    let why: string | undefined;
    const files: Removed["files"] = { kept: 0, inUse: 0 };
    for (const item of items) {
      try {
        const r = await lib.remove(item, () => JSON.stringify(a.configRef.current));
        if (r.refused === "used") stayed++;
        else if (r.refused) elsewhere++;
        else removed++;
        files.kept += r.kept;
        files.inUse += r.inUse ?? 0;
        files.why ??= r.why;
      } catch (e) {
        failed++;
        why ??= (e as Error).message;
      }
    }
    if (selectedId && items.some((i) => i.id === selectedId)) a.setSelectedId(null);
    return { removed, stayed, elsewhere, failed, why, files };
  };

  const removeMany = async (items: readonly LibraryItem[]) => toast(summary("Removed", await removeEach(items)));

  /** The multi-delete: saved Styles and panels from the config in one edit, the rest through the Library's remove. */
  const deletePicked = async (items: readonly LibraryItem[]) => {
    const own = items.filter(isSavedInConfig);
    if (own.length > 0) a.setConfig((c) => deleteConfigItems(c, own));
    const r = await removeEach(items.filter((i) => !isSavedInConfig(i)));
    a.setPicked([]);
    toast(summary("Deleted", { ...r, removed: r.removed + own.length }));
  };

  return {
    confirmRemove,
    closeRemove: () => setConfirmRemove(null),
    confirmMany,
    askRemoveMany: setConfirmMany,
    closeMany: () => setConfirmMany(null),
    confirmPicked,
    closePicked: () => setConfirmPicked(null),
    askRemove,
    askDeletePicked,
    deleteSavedPanel,
    remove: (item: LibraryItem) => remove(item),
    removeMany,
    deletePicked,
  };
}
