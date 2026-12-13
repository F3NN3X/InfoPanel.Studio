import type { ReactNode } from "react";
import { Check, Columns2, Crosshair, ExternalLink, Pencil, Plus, Send } from "lucide-react";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import type { FrameActions } from "./tone";

const BUTTON = "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-ui-md px-2 text-caption text-ui-2 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent";

function Tool({ id, icon, title, onClick, children }: { id: string; icon: ReactNode; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" data-qa2-frame-tool={id} title={title} className={BUTTON} onClick={onClick}>
      <span aria-hidden className="grid h-3.5 w-3.5 place-items-center [&>svg]:h-3.5 [&>svg]:w-3.5">
        {icon}
      </span>
      {children}
    </button>
  );
}

/**
 * The toolbar 8 px under the selected frame: its actions are the page's own (a note, another note, Pick, Send to agent, Compare, the frame on Free,
 * Mark fixed), drawn at the frame. It keeps its size when the canvas is zoomed (`--qa-zoom`, set by the zoomed row).
 */
export function FrameToolbar({ actions, className }: { actions: FrameActions; className?: string }) {
  return (
    <div
      role="toolbar"
      aria-label="Frame actions"
      data-qa2-frame-toolbar=""
      onClick={(e) => e.stopPropagation()}
      className={cn("absolute z-30 flex w-max items-center gap-0.5 rounded-ui-lg border border-ui-strong bg-ui-chrome p-1 text-ui-1 shadow-ui-modal", className)}
      style={{ left: -6, top: "calc(100% + 8px / var(--qa-zoom, 1))", transform: "scale(calc(1 / var(--qa-zoom, 1)))", transformOrigin: "left top" }}
    >
      <Tool id="note" icon={<Pencil />} title="A note on this frame (n)" onClick={actions.onNote}>
        Note
      </Tool>
      {actions.onAnother && (
        <Tool id="another" icon={<Plus />} title="Another note on this frame, beside the one it holds" onClick={actions.onAnother}>
          Another note…
        </Tool>
      )}
      <Tool id="pick" icon={<Crosshair />} title="Pick an element in a frame (p)" onClick={actions.onPick}>
        Pick
        <Kbd>p</Kbd>
      </Tool>
      <Tool id="send" icon={<Send />} title="Send what this page shows to the agent (Shift+C)" onClick={actions.onSend}>
        Send to agent
      </Tool>
      {actions.onCompare && (
        <Tool id="compare" icon={<Columns2 />} title="This frame under other Looks, side by side" onClick={actions.onCompare}>
          Compare
        </Tool>
      )}
      {actions.onFree && (
        <Tool id="free" icon={<ExternalLink />} title="This widget at this size, on Free" onClick={actions.onFree}>
          Open in Free
        </Tool>
      )}
      {actions.onFixed && (
        <Tool id="fixed" icon={<Check />} title="Mark this frame's open note fixed" onClick={actions.onFixed}>
          Mark fixed
        </Tool>
      )}
    </div>
  );
}
