import { useEffect, useRef, useState } from "react";
import { AlertDialogParts } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { updateText, type ConfigUpdate } from "@/lib/config-update-text";
import { type ConfigBaseline, isRemoteEditRefusal, isUnreachable, pushConfig, type SaveResult } from "@/lib/dashboard-server";
import type { DashboardConfig } from "@/lib/layout";
import { logFrontend } from "@/lib/desktop";

const BUTTON = "h-8 rounded-ui-md border px-3.5 text-body transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent disabled:opacity-60";
const PRIMARY = cn(BUTTON, "border-transparent bg-ui-inverse font-medium text-ui-inverse-fg hover:bg-white");
const OUTLINE = cn(BUTTON, "border-ui-strong bg-ui-raised text-ui-1 hover:bg-ui-hover");

interface ConfigUpdateDialogProps {
  /** The version the saved config is updated from (`updateFrom`). */
  from: number;
  /** The config as loaded, migrated in memory: what Update now saves. */
  config: DashboardConfig;
  baseline?: ConfigBaseline;
  /** The server took it: the studio may push again. */
  onSaved: (config: DashboardConfig, result: SaveResult) => void;
  /** A save the server refused: a newer version saved the config meanwhile. */
  onFailed: (err: unknown) => void;
  onClose: () => void;
}

/**
 * The one-time "your screens need an update" message (`lib/config-update.ts`): Update now saves the migrated config, the
 * server keeping the old file first and naming it (`config.backup-before-v<N>.json`); the studio pushes nothing until then.
 */
export function ConfigUpdateDialog({ from, config, baseline, onSaved, onFailed, onClose }: ConfigUpdateDialogProps) {
  const [update, setUpdate] = useState<ConfigUpdate>({ state: "ask", from });
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), [update.state]);
  const { title, body } = updateText(update);
  const done = update.state === "done";

  const save = () => {
    setUpdate({ state: "saving", from });
    pushConfig(config, false, baseline)
      .then((result) => {
        const { backup } = result;
        onSaved(config, result);
        setUpdate({ state: "done", from, ...(backup ? { backup } : {}) });
        void logFrontend("warn", `Config updated from version ${from}${backup ? `; backup at ${backup}` : ""}`).catch(() => {});
      })
      .catch((err: unknown) => {
        onFailed(err);
        const error = isUnreachable(err)
          ? "The server couldn't be reached."
          : isRemoteEditRefusal(err)
            ? "Editing from other devices is off: update from the PC running InfoPanel Studio."
            : err instanceof Error
              ? err.message
              : String(err);
        setUpdate({ state: "failed", from, error });
      });
  };

  return (
    // Always open while mounted; Esc only dismisses it once the update is done (before that it gates the migration).
    <AlertDialogParts.Root open onOpenChange={(open) => !open && done && onClose()}>
      <AlertDialogParts.Content layout="panel" backdropClassName="z-[70]" className="z-[70] flex w-110 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-ui-lg bg-ui-panel p-5">
        <AlertDialogParts.Title className="m-0 text-lead font-medium text-ui-1">{title}</AlertDialogParts.Title>
        <AlertDialogParts.Description className="m-0 break-words text-body leading-[1.5] text-ui-2">{body}</AlertDialogParts.Description>
        <div className="flex justify-end gap-2">
          <button ref={button} type="button" disabled={update.state === "saving"} onClick={done ? onClose : save} className={done ? OUTLINE : PRIMARY}>
            {done ? "Continue" : update.state === "saving" ? "Updating…" : update.state === "failed" ? "Try again" : "Update now"}
          </button>
        </div>
      </AlertDialogParts.Content>
    </AlertDialogParts.Root>
  );
}
