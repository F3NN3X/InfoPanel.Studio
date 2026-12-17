import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialogParts } from "@/components/ui/dialog";
import { clearDraft, type Draft, restorable } from "@/lib/config-drafts";
import { cn } from "@/lib/utils";
import { CONFIG_VERSION, type DashboardConfig } from "@/lib/layout";
import { exportConfigFile, listOf } from "./config-file";
import { placesOfFiles } from "./missing-files";

interface Props {
  config: DashboardConfig;
  draft?: Draft;
  base?: string;
  /** Saving stopped: another editor saved first, the saved config changed and it isn't known how, or this page was edited before the server copy loaded. */
  conflict: "" | "editor" | "changed" | "early";
  loadFailed: boolean;
  storageFailed: boolean;
  /** The save was refused: the edits use files (by hash) that were deleted from the server. */
  missing?: readonly string[];
  /** The server could not check whether those files were deleted. */
  unchecked?: boolean;
  /** Saves again, or (`anyway`) without the files. */
  onSaveAgain: (anyway: boolean) => void;
  onDismiss: () => void;
  onRestore: (draft: Draft) => void;
}

const button = "rounded-md border border-ui-default px-2 py-1 hover:bg-ui-hover";

export default function DraftNotice({ config, draft, base, conflict, loadFailed, storageFailed, missing, unchecked, onSaveAgain, onDismiss, onRestore }: Props) {
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  // The copy it was built on, or one only Settings changes the server still keeps lead to (the save applies them again).
  const canRestore = draft && restorable(draft, base) && draft.config.version === CONFIG_VERSION;

  const discard = () => {
    setAsking(false);
    if (!draft) return;
    if (clearDraft(draft.key, draft)) onDismiss();
    else setError("Could not remove the draft from this browser.");
  };

  const places = useMemo(() => (missing ? placesOfFiles(config, missing) : []), [config, missing]);
  // Edits go on while a file is missing, so it is a card that leaves the top bar (undo, the saved state, the window's
  // buttons) and the sidebar in reach.
  const below = missing && !draft && !conflict && !loadFailed;

  return (
    <div role="alert" className={cn(
        "fixed z-[60] flex flex-wrap items-center justify-center gap-3 border-ui-menu bg-ui-raised p-3 font-ui text-body text-ui-1",
        below ? "left-1/2 top-16 w-max max-w-[min(56rem,calc(100vw-9rem))] -translate-x-1/2 rounded-ui-menu border shadow-ui-float max-bar:top-12 max-bar:max-w-[calc(100vw-1rem)]" : "inset-x-0 top-0 border-b"
      )}>
      {storageFailed && <span>Could not store a local draft reliably. Export before leaving.</span>}
      {conflict === "editor" && <span>Another editor saved this config. Export your edits before reloading.</span>}
      {conflict === "changed" && <span>The saved config changed after this page last read it, so your edits were not saved. Export them before reloading.</span>}
      {conflict === "early" && <span>You changed something before the server copy finished loading. Export your edits, then reload to keep editing.</span>}
      {loadFailed && <span>Could not load the server copy. Export your edits and reload before saving.</span>}
      {missing && (
        <>
          <span className="max-w-3xl">
            Not saved: {unchecked && "the server can't check right now whether "}
            {missing.length === 1 ? "a file your edits use was" : `${missing.length} files your edits use were`} deleted{!unchecked && " from the server"}
            {places.length > 0 && ` (${listOf(places)})`}.{" "}
            {unchecked ? "Choose Try again in a moment." : `Upload ${missing.length === 1 ? "it" : "them"} again and choose Try again, or use something else there.`}
            {!storageFailed && " Your edits are kept in this browser."}
          </span>
          <button type="button" className={button} onClick={() => onSaveAgain(false)}>
            Try again
          </button>
          <button type="button" className={button} title={unchecked ? "Saves your edits; a file that was deleted stays blank" : "Saves your edits; the missing files stay blank"} onClick={() => onSaveAgain(true)}>
            Save anyway
          </button>
        </>
      )}
      {draft && (
        <span>
          Unsaved draft from {new Date(draft.time).toLocaleString()}.{" "}
          {canRestore ? "Restore to save it to the server." : "The saved copy could not be matched. Export to keep it."}
        </span>
      )}
      {canRestore && (
        <button type="button" className={button} onClick={() => { onRestore(draft); onDismiss(); }}>
          Restore draft
        </button>
      )}
      <button type="button" className={button} onClick={() => void exportConfigFile(draft?.config ?? config, setError)}>
        Export draft
      </button>
      {draft && (
        <>
          <button type="button" className={button} onClick={onDismiss}>Later</button>
          <button type="button" className={button} onClick={() => setAsking(true)}>Discard draft</button>
          {/* Not window.confirm: the desktop app's answers later, so it would discard without waiting. */}
          <AlertDialogParts.Root open={asking} onOpenChange={setAsking}>
            <AlertDialogParts.Content initialFocus={keep} className="z-[70]" backdropClassName="z-[70]">
              <AlertDialogParts.Title>Discard this unsaved draft?</AlertDialogParts.Title>
              <AlertDialogParts.Description>The edits in it are deleted from this browser. Undo can’t bring them back.</AlertDialogParts.Description>
              <div className="flex justify-end gap-2 pt-1">
                <Button ref={keep} onClick={() => setAsking(false)}>Keep draft</Button>
                <Button variant="danger" onClick={discard}>Discard draft</Button>
              </div>
            </AlertDialogParts.Content>
          </AlertDialogParts.Root>
        </>
      )}
      {error && <span>{error}</span>}
    </div>
  );
}
