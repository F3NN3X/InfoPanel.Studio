import { Archive, ChevronRight } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import type { LibraryItem } from "@/lib/library";
import { backupOf } from "@/lib/my-library/item-format";
import type { CollectionId } from "@/lib/my-library/model";
import { cn } from "@/lib/utils";

/** The row's words: `2 saved (1 backup)`. The saved profiles are those no screen uses; a backup is one the app kept before an update. */
export function backupsText(saved: readonly Pick<LibraryItem, "meta">[]): string {
  const backups = saved.filter((i) => backupOf(i) !== undefined).length;
  return `${saved.length} saved (${backups} ${backups === 1 ? "backup" : "backups"})`;
}

interface BackupsRowProps {
  /** The InfoPanel profiles saved in the Library that no screen uses. */
  saved: readonly Pick<LibraryItem, "meta">[];
  /** The Library node it opens: Screen backups when the Library has any, else InfoPanel profiles. */
  node?: CollectionId;
  onOpenLibrary: (node: CollectionId) => void;
}

/**
 * The one row that stands for the profiles saved in the Library: how many, how many are backups, and a link to where
 * they are placed, duplicated, renamed (the name in the detail panel) and deleted. Nothing when there are none.
 */
export function BackupsRow({ saved, node = "canvases", onOpenLibrary }: BackupsRowProps) {
  if (saved.length === 0) return null;
  return (
    <button
      type="button"
      onClick={() => onOpenLibrary(node)}
      title={`Open ${node === "backups" ? "the Screen backups" : "the InfoPanel profiles"} in your Library: place, duplicate, rename or delete them there`}
      className={cn(
        "flex w-full min-w-0 items-center gap-3 rounded-ui-lg border border-ui-default bg-ui-panel px-3 py-2.5 text-left transition-colors duration-(--ui-dur-fast) ease-ui hover:border-ui-hover-edge",
        FOCUS_RING,
      )}
    >
      <Archive className="h-4 w-4 shrink-0 text-ui-hint" strokeWidth={1.5} aria-hidden />
      <span className="text-body font-medium text-ui-1">Backups</span>
      <span className="min-w-0 flex-1 truncate text-caption text-ui-3">{backupsText(saved)}</span>
      <span className="flex shrink-0 items-center gap-0.5 text-caption text-ui-2">
        View in Library
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
      </span>
    </button>
  );
}
