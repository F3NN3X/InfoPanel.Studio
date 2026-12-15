import { useState } from "react";
import { clearDraft, type Draft } from "@/lib/config-drafts";
import { CONFIG_VERSION, type DashboardConfig } from "@/lib/layout";
import { exportConfigFile } from "./config-file";

interface Props {
  config: DashboardConfig;
  draft?: Draft;
  base?: string;
  /** Saving stopped: another editor saved first, or this page was edited before the server copy loaded. */
  conflict: "" | "editor" | "early";
  loadFailed: boolean;
  storageFailed: boolean;
  onDismiss: () => void;
  onRestore: (draft: Draft) => void;
}

const button = "rounded-md border border-ui-default px-2 py-1 hover:bg-ui-hover";

export default function DraftNotice({ config, draft, base, conflict, loadFailed, storageFailed, onDismiss, onRestore }: Props) {
  const [error, setError] = useState("");
  // The copy it was built on, or one only Settings changes the server still keeps lead to (the save applies them again).
  const canRestore = draft && base && (draft.base === base || draft.lineage) && draft.config.version === CONFIG_VERSION;

  const discard = () => {
    if (!draft || !window.confirm("Discard this unsaved draft?")) return;
    if (clearDraft(draft.key, draft)) onDismiss();
    else setError("Could not remove the draft from this browser.");
  };

  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-[60] flex flex-wrap items-center justify-center gap-3 border-b border-ui-menu bg-ui-raised p-3 font-ui text-body text-ui-1">
      {storageFailed && <span>Could not store a local draft reliably. Export before leaving.</span>}
      {conflict === "editor" && <span>Another editor saved this config. Export your edits before reloading.</span>}
      {conflict === "early" && <span>You changed something before the server copy finished loading. Export your edits, then reload to keep editing.</span>}
      {loadFailed && <span>Could not load the server copy. Export your edits and reload before saving.</span>}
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
          <button type="button" className={button} onClick={discard}>Discard draft</button>
        </>
      )}
      {error && <span>{error}</span>}
    </div>
  );
}
