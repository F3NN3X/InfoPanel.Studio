import type { ReactNode } from "react";
import type { Frame } from "@/qa/engine";
import { cn } from "@/lib/utils";
import { MarkupOverlay } from "./MarkupOverlay";
import { SEVERITY_DOT, worst, type StageView } from "./tone";

interface FrameCellProps {
  frame: Frame;
  label: string;
  view: StageView;
  children: ReactNode;
  /** Drawn over the frame's corner (the Free frame's handle). */
  handle?: ReactNode;
}

/**
 * A frame on the stage with the page's own marks outside its box: the selection's outline, a pin counting what is open on it in its worst
 * severity's colour, and its label. A click selects it.
 */
export function FrameCell({ frame, label, view, children, handle }: FrameCellProps) {
  const open = view.found(frame).filter((f) => f.status !== "fixed");
  const tone = worst(open);
  const selected = view.selected === frame.key;
  return (
    <figure data-qa2-frame={frame.key} data-qa2-checked={view.checked(frame) ? "" : undefined} data-qa2-selected={selected ? "" : undefined} className="m-0 flex scroll-m-6 flex-col gap-1.5">
      <div className="relative w-fit cursor-pointer" onClick={() => view.onSelect(frame.key)}>
        {children}
        {view.markup && <MarkupOverlay frameKey={frame.key} markup={view.markup} />}
        <div aria-hidden className={cn("pointer-events-none absolute -inset-1.5 rounded-ui-md", selected ? "outline-2 outline-ui-accent" : "outline-1 outline-white/10")} style={{ outlineStyle: "solid" }} />
        {tone && (
          <span aria-hidden className={cn("pointer-events-none absolute -right-2.5 -top-2.5 z-20 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 font-ui-mono text-nano font-semibold text-white", SEVERITY_DOT[tone])}>
            {open.length}
          </span>
        )}
        {handle}
      </div>
      <figcaption className="font-ui-mono text-micro text-zinc-400">{label}</figcaption>
    </figure>
  );
}
