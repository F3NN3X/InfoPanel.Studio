/**
 * "Older versions": the copies the app kept before it updated a gauge, as a short list. Open one in the editor, or duplicate it
 * to get it back as a gauge of its own (the restore: nothing is overwritten). One whose gauge is gone is listed all the same.
 */
import { Copy, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogParts } from "@/components/ui/dialog";
import type { GaugeEntry } from "@/lib/gauge-studio/model";
import { olderName, type OlderVersion } from "./older-versions";

export interface OlderVersionsDialogProps {
  open: boolean;
  onClose: () => void;
  versions: readonly OlderVersion[];
  /** The gauge the list is for (its detail's link); unset = every gauge's. */
  forName?: string;
  onOpen: (entry: GaugeEntry) => void;
  onDuplicate: (entry: GaugeEntry) => void;
}

export function OlderVersionsDialog({ open, onClose, versions, forName, onOpen, onDuplicate }: OlderVersionsDialogProps) {
  return (
    <DialogParts.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogParts.Content className="w-[min(32rem,calc(100vw-2rem))]">
        <DialogParts.Title>{forName ? `Older versions of ${forName}` : "Older versions"}</DialogParts.Title>
        <DialogParts.Description>Kept before the app updated a gauge. Duplicate one to get it back as a gauge of its own.</DialogParts.Description>
        {versions.length === 0 ? (
          <p className="rounded-ui-lg border border-dashed border-ui-strong px-4 py-5 text-center text-caption text-ui-3">No older versions.</p>
        ) : (
          <ul className="divide-y divide-ui-subtle overflow-hidden rounded-ui-lg border border-ui-default">
            {versions.map((v) => (
              <li key={v.entry.key} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body text-ui-1">{olderName(v.entry.name)}</span>
                  <span className="block truncate text-caption text-ui-3">{v.of.name ? `A copy of ${v.of.name}` : "Its gauge is not in your library any more"}</span>
                </span>
                <Button small icon={<Pencil strokeWidth={1.5} />} aria-label={`Open ${v.entry.name}`} onClick={() => (onClose(), onOpen(v.entry))}>
                  Open
                </Button>
                <Button small icon={<Copy strokeWidth={1.5} />} aria-label={`Duplicate ${v.entry.name} as a new gauge`} onClick={() => (onClose(), onDuplicate(v.entry))}>
                  Duplicate as a new gauge
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-end pt-1">
          <DialogParts.Close render={<Button />}>Close</DialogParts.Close>
        </div>
      </DialogParts.Content>
    </DialogParts.Root>
  );
}
