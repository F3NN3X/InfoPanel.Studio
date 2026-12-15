/**
 * Removing a library item also deletes its files (a gauge's frames included) from the asset
 * store, unless something still uses them: anything saved (the server's `?unused=1` scan: the config and
 * its backups, the other items, the canvases), unsaved work in this browser, or the studio's live config
 * (`inUse`, scanned for hashes). An item that is one file (an image, a video, an SVG) is not removed at all
 * while its file is in use: the file is part of My library for as long as something shows it.
 */
import { AssetError, deleteUnused, listAssets, unusedAssets, type AssetUse } from "@/lib/assets";
import { deleteLibraryItem, type LibraryItem, type LibraryKind } from "@/lib/library";
import { heldIds } from "./adopt-uploads";
import { dataOf } from "./library-actions";

/** Files deleted, and files that should have gone but whose delete failed; `refused`: the item stayed. */
export interface RemoveResult {
  deleted: number;
  kept: number;
  /** Files that stay because something else uses them. */
  inUse?: number;
  /** Why none of the files could be deleted, when the server or this browser said so. */
  why?: string;
  refused?: RemoveBlock;
}

/** Why an item stays: a screen or another item uses its file, or only something outside them names it (`usedElsewhere`). */
export type RemoveBlock = "used" | "elsewhere";

/** The kinds that are one file: while that file is in use the item stays (else it would come back as an upload). */
export const FILE_KINDS: ReadonlySet<LibraryKind> = new Set<LibraryKind>(["image", "video", "svg"]);

/**
 * Why a file item can't be removed now, or null when it can: the studio's config names its file (a background, a
 * widget, or a canvas zone's asset table: canvases are inline in the live config), or another Library item holds
 * it (a saved InfoPanel profile or component lists its files, a gauge its frames). The server's unused scan can't
 * tell here, as the item itself still holds the file; `removeItem` runs it once the item is gone and deletes only
 * a file nothing else uses. Other kinds are never blocked: their files are kept as needed.
 */
export async function removeBlocked(item: Pick<LibraryItem, "kind" | "files">, inUse: () => string, others: readonly Pick<LibraryItem, "files" | "data">[] = []): Promise<RemoveBlock | null> {
  if (!FILE_KINDS.has(item.kind) || item.files.length === 0) return null;
  const config = inUse();
  const hashes = new Set(item.files.map((id) => id.slice(0, 64)));
  if ([...hashes].some((h) => config.includes(h))) return "used";
  return others.some((o) => heldIds(o).some((id) => hashes.has(id.slice(0, 64)))) ? "used" : null;
}

/** Whether the server has the item's file and something other than the item uses it. Rejects when that can't be known. */
async function fileUsed(item: Pick<LibraryItem, "id" | "files">, use: AssetUse): Promise<boolean> {
  const free = new Set((await unusedAssets(item.id, use)).map((a) => a.id));
  const used = item.files.filter((id) => !free.has(id));
  if (used.length === 0) return false;
  const stored = new Set((await listAssets()).map((a) => a.id));
  return used.some((id) => stored.has(id));
}

/**
 * Why a file item stays for what `removeBlocked` can't see, or null: the screens as they are saved now (another editor's
 * save, or one made since the page was left) or another item use its file, or only a draft, a backup or an older canvas does.
 * With `anyway` those last don't count. Rejects when it can't be known.
 */
export async function usedElsewhere(item: Pick<LibraryItem, "id" | "kind" | "files">, anyway = false): Promise<RemoveBlock | null> {
  if (!FILE_KINDS.has(item.kind) || item.files.length === 0) return null;
  if (!anyway && !(await fileUsed(item, "any"))) return null;
  if (await fileUsed(item, "current")) return "used";
  return anyway ? null : "elsewhere";
}

/** The ids of `held` not named in `inUse`: those to delete if nothing else uses them either. */
export function filesToDrop(held: readonly string[], inUse: string): string[] {
  return [...new Set(held)].filter((id) => !inUse.includes(id.slice(0, 64)));
}

/**
 * Delete the item, then its files nothing else uses. Rejects only when the item itself isn't
 * deleted; a file that fails to go is counted in `kept`. `inUse` is read just before the deletes.
 * `use`: what still keeps a file ("current" once someone chose to delete it anyway).
 */
export async function removeItem(item: LibraryItem, inUse: () => string, use: AssetUse = "any"): Promise<RemoveResult> {
  const held = [...new Set(heldIds({ files: item.files, data: await dataOf(item) }))];
  await deleteLibraryItem(item.id);
  if (held.length === 0) return { deleted: 0, kept: 0 };
  const drop = filesToDrop(held, inUse());
  const result = (deleted: number, kept: number, used: number): RemoveResult => ({ deleted, kept, ...(used > 0 && { inUse: used }) });
  const named = held.length - drop.length;
  if (drop.length === 0) return result(0, 0, named);
  try {
    const { deleted, used, failed } = await deleteUnused(drop, use);
    return result(deleted.length, failed.length, named + used.length);
  } catch (e) {
    return { ...result(0, drop.length, named), ...(e instanceof AssetError && { why: e.message }) };
  }
}

const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** What stayed of the files, or "". */
export function stayedText({ kept, inUse = 0, why }: Pick<RemoveResult, "kept" | "inUse" | "why">): string {
  return [inUse > 0 && `${files(inUse)} ${inUse === 1 ? "stays, as it is" : "stay, as they are"} still in use`, kept > 0 && `${files(kept)} could not be deleted${why ? `: ${why}` : ""}`].filter(Boolean).join("; ");
}

/** The message for an item that was removed. */
export function removedText(name: string, r: RemoveResult): string {
  const stayed = stayedText(r);
  if (!stayed) return `Removed ${name}${r.deleted === 0 ? "" : r.deleted === 1 ? " and its file" : ` and its ${r.deleted} files`}`;
  return `Removed ${name}${r.deleted === 0 ? "" : ` and ${r.deleted} of its files`}; ${stayed}`;
}
