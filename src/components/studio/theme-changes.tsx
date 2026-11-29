import { useRef } from "react";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ThemeChangesProps {
  /** "1 change from Field Kit", or "Matches Field Kit". */
  line: string;
  /** What changed ("Colors · Corners"). */
  what: string;
  /** Whether anything differs (the dot is filled and Reset is offered). */
  changed: boolean;
  /** Reset to ‹name›. */
  reset?: { name: string; onReset: () => void };
}

/** Under the preview: what changed from the theme, with Reset. */
export function ThemeChanges({ line, what, changed, reset }: ThemeChangesProps) {
  const lineRef = useRef<HTMLParagraphElement>(null);
  // Reset goes away with the change: focus goes to the line.
  const after = (el: () => HTMLElement | null | undefined) => requestAnimationFrame(() => el()?.focus());
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-1 text-body">
      <p ref={lineRef} tabIndex={-1} data-testid="theme-changes" className="flex min-w-0 items-center gap-2 text-ui-2 outline-none">
        <span aria-hidden className={cn("h-1.75 w-1.75 shrink-0 rounded-full", changed ? "bg-ui-accent" : "border border-ui-hint")} />
        <span className="text-ui-1">{line}</span>
        {what && <span className="truncate text-ui-3">{what}</span>}
      </p>
      {reset && changed && (
        <button type="button" onClick={() => {
            reset.onReset();
            after(() => lineRef.current);
          }}
          className={cn("rounded-ui-sm text-ui-2 hover:text-ui-1 hover:underline", FOCUS_RING)}>
          Reset to {reset.name}
        </button>
      )}
    </div>
  );
}
