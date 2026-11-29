/**
 * The toolbar's Clean up popover (spec §3): what could go, in one place. Not used, Large files and Duplicates open their
 * node; Older versions has Update all; "Remove these files…" asks to remove every unused file (a file a screen uses stays).
 */
import type { ReactNode } from "react";
import { BrushCleaning } from "lucide-react";
import { PopoverParts } from "@/components/ui/popover";
import { formatBytes } from "@/lib/assets";
import { cleanupTotal, type CollectionId } from "@/lib/my-library/model";
import { cn } from "@/lib/utils";
import { TOOL } from "./library-tool";

export interface CleanupModel {
  duplicates: number;
  unused: number;
  large: number;
  largeBytes: number;
  /** Items saved by an older version. */
  older: number;
  /** Unused images, videos and SVGs that "Remove these files…" would ask about. */
  removable: number;
}

export interface CleanupPopoverProps {
  model: CleanupModel;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (id: CollectionId) => void;
  onUpdateOlder: () => void;
  onRemoveUnused: () => void;
}

const ROW = "flex h-8 w-full items-center gap-2 rounded-ui-md px-2 text-left text-body text-ui-2 hover:bg-ui-hover disabled:pointer-events-none disabled:opacity-40";

function Row({ label, count, note, onClick }: { label: string; count: number; note?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" disabled={count === 0} onClick={onClick} className={ROW}>
      <span className="flex-1">{label}</span>
      {note && <span className="text-caption text-ui-3">{note}</span>}
      <span className="tabular-nums text-caption text-ui-3">{count}</span>
    </button>
  );
}

export function CleanupPopover({ model, open, onOpenChange, onPick, onUpdateOlder, onRemoveUnused }: CleanupPopoverProps) {
  const total = cleanupTotal(model);
  const close = () => onOpenChange(false);
  return (
    <PopoverParts.Root open={open} onOpenChange={onOpenChange}>
      <PopoverParts.Trigger className={cn(TOOL, "data-popup-open:bg-ui-active")}>
        <BrushCleaning className="h-3.5 w-3.5" aria-hidden />
        Clean up{total > 0 && ` · ${total}`}
      </PopoverParts.Trigger>
      <PopoverParts.Content align="start" className="flex w-72 flex-col p-1">
        <PopoverParts.Title className="px-2 py-1.5 text-caption font-medium text-ui-3">Clean up</PopoverParts.Title>
        <Row label="Not used" count={model.unused} onClick={() => (onPick("unused"), close())} />
        <Row label="Large files" count={model.large} note={model.large > 0 ? formatBytes(model.largeBytes) : undefined} onClick={() => (onPick("large"), close())} />
        <Row label="Duplicates" count={model.duplicates} onClick={() => (onPick("duplicates"), close())} />
        <div className="flex h-8 items-center gap-2 px-2 text-body text-ui-2">
          <span className="flex-1">Older versions</span>
          <span className="tabular-nums text-caption text-ui-3">{model.older}</span>
          <button
            type="button"
            disabled={model.older === 0}
            onClick={() => (onUpdateOlder(), close())}
            title="Save them in today’s format; a copy of each as it was is kept in the Library"
            className="h-(--ui-h-control) rounded-ui-md border border-ui-default px-2.5 text-caption text-ui-1 hover:bg-ui-hover disabled:pointer-events-none disabled:opacity-40"
          >
            Update all
          </button>
        </div>
        <div role="separator" className="mx-1 my-1 h-px bg-ui-subtle" />
        <button
          type="button"
          disabled={model.removable === 0}
          onClick={() => (onRemoveUnused(), close())}
          title="Remove the unused images, videos and SVGs: a file a screen uses stays"
          className={cn(ROW, "hover:text-ui-danger")}
        >
          Remove these files…
          <span className="ml-auto text-caption text-ui-3">{model.removable}</span>
        </button>
      </PopoverParts.Content>
    </PopoverParts.Root>
  );
}
