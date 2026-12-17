import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialogParts } from "@/components/ui/dialog";
import type { QaPage } from "./use-qa-page";

/** Clear fixed, for the Notes tab and the Notes screen: `dialog` asks, then the fixed notes go. Read-only notes are only copied without them, so nothing is asked. */
export function useClearFixed({ fixedNotes, readOnly, commit, chrome }: Pick<QaPage, "fixedNotes" | "readOnly" | "commit" | "chrome">): { clearFixed: () => void; dialog: ReactNode } {
  const [asking, setAsking] = useState(false);
  // Nothing left to ask about (an agent or another tab cleared them), or nothing to delete here any more.
  useEffect(() => {
    if (!fixedNotes || readOnly) setAsking(false);
  }, [fixedNotes, readOnly]);
  // Keep is the safe way out, so it has focus.
  const keep = useRef<HTMLButtonElement>(null);
  const noun = fixedNotes === 1 ? "note" : "notes";
  const clear = () => void commit({ clear: "fixed" }, `Cleared ${fixedNotes} fixed ${noun}.`);
  // Not window.confirm: the desktop app's answers later, so it would clear without waiting.
  const dialog = (
    <AlertDialogParts.Root open={asking} onOpenChange={setAsking}>
      {/* drawn outside the page's root, so it takes the root's light or dark tokens here; the page's keys (c, n, j) wait while it asks, and Escape is the dialog's own */}
      <AlertDialogParts.Content initialFocus={keep} style={chrome} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
        <AlertDialogParts.Title>{`Remove the ${fixedNotes} fixed ${noun}?`}</AlertDialogParts.Title>
        <AlertDialogParts.Description>{fixedNotes === 1 ? "It is deleted from the notes file." : "They are deleted from the notes file."} The other notes stay.</AlertDialogParts.Description>
        <div className="flex justify-end gap-2 pt-1">
          <Button ref={keep} onClick={() => setAsking(false)}>
            Keep {noun}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setAsking(false);
              if (asking) clear();
            }}
          >
            Remove {noun}
          </Button>
        </div>
      </AlertDialogParts.Content>
    </AlertDialogParts.Root>
  );
  return { clearFixed: () => (readOnly ? clear() : setAsking(true)), dialog };
}
