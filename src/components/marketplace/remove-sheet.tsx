// The question before a Remove that deletes more than the package its row shows, or one that may be whole: it says what goes.
import { Button } from "@/components/ui/button";
import { AlertDialogParts } from "@/components/ui/dialog";
import type { KeptCopies } from "./marketplace-api";
import { canPutBack } from "./marketplace-model";

interface RemoveSheetProps {
  /** What is asked about; nothing is asked without it. */
  name: string | undefined;
  what: string;
  onCancel: () => void;
  onRemove: () => void;
}

/** What the Remove of an installed package deletes, as the question says it. */
export const removalText = (unreadable?: boolean) =>
  `This deletes the package and any copies kept of it on this computer.${unreadable ? " It can't be read right now and may be whole: you can wait and look again first." : ""}`;

export function RemoveSheet({ name, what, onCancel, onRemove }: RemoveSheetProps) {
  return (
    <AlertDialogParts.Root open={!!name} onOpenChange={(open) => !open && onCancel()}>
      {name && (
        <AlertDialogParts.Content>
          <AlertDialogParts.Title>Remove {name}?</AlertDialogParts.Title>
          <AlertDialogParts.Description>{what}</AlertDialogParts.Description>
          <div className="flex justify-end gap-2">
            <Button small variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button small variant="danger" onClick={onRemove}>
              Remove
            </Button>
          </div>
        </AlertDialogParts.Content>
      )}
    </AlertDialogParts.Root>
  );
}

/** On an install's sheet, when copies of that package wait (waiting-packages.tsx), or may: what becomes of them, and the way to keep one if there is one. */
export function KeptCopiesGo({ kept: { copies, sure } }: { kept: KeptCopies }) {
  const gone = "Installing deletes the copies kept of it from a change that was cut short.";
  const wait = "can't be read right now and may be whole: you can wait and look again first.";
  return (
    <p className="text-caption text-ui-warn">
      {!sure
        ? "The app can't tell right now whether copies of it were kept from a change that was cut short. Installing deletes any there are: you can wait and look again first."
        : copies?.some(canPutBack)
          ? `${gone} If you want one of them, put it back under Installed instead.`
          : !copies
            ? `${gone} They ${wait}`
            : copies.some((c) => c.unreadable)
              ? `${gone} One of them ${wait}`
              : `${gone} None of them can be put back.`}
    </p>
  );
}
