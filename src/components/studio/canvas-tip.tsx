import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { CANVAS_TIP_KEY, dismissTips, TIPS, tipsDismissed } from "./quick-tips";
import { useTipTurn } from "./tip-turn";

/**
 * The canvas's gestures as a point-of-use tip (it was the status bar's line): over the canvas, above the bottom bar, until the
 * first edit or its dismissal, remembered under its own key. Help's Studio and Shortcuts articles keep the words.
 */
export function CanvasTip({ edited }: { edited: boolean }) {
  const [open, setOpen] = useState(() => !tipsDismissed(undefined, CANVAS_TIP_KEY));
  useEffect(() => {
    if (!edited || !open) return;
    dismissTips(undefined, CANVAS_TIP_KEY);
    setOpen(false);
  }, [edited, open]);
  // It waits its turn behind the panel tips: one tip at a time.
  const turn = useTipTurn(CANVAS_TIP_KEY, open);
  if (!turn) return null;
  return (
    <div
      data-testid="canvas-tip"
      className="absolute bottom-18 left-1/2 z-20 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-start gap-2 rounded-ui-menu border border-ui-strong bg-ui-raised px-3 py-2 font-ui text-caption text-ui-2 shadow-ui-float"
    >
      <span className="min-w-0 flex-1">{TIPS.canvas}</span>
      <button
        type="button"
        title="Dismiss tip"
        aria-label="Dismiss tip"
        onClick={() => {
          dismissTips(undefined, CANVAS_TIP_KEY);
          setOpen(false);
        }}
        className="mt-0.5 shrink-0 text-ui-3 transition-colors hover:text-ui-1"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
