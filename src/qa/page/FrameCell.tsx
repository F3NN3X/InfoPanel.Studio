import { useRef, type ReactNode } from "react";
import type { Frame } from "@/qa/engine";
import { cn } from "@/lib/utils";
import { EvidenceMark } from "./EvidenceMark";
import { FrameToolbar } from "./FrameToolbar";
import { MarkupOverlay } from "./MarkupOverlay";
import { StickyNote } from "lucide-react";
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
 * severity's colour, and its label. A click selects it. While a picture is taken (`view.capturing`) none of the marks is drawn: the pin
 * sits over the box's top right corner, and a capture would keep it.
 */
export function FrameCell({ frame, label, view, children, handle }: FrameCellProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const open = view.found(frame).filter((f) => f.status !== "fixed");
  const marks = !view.capturing;
  const tone = marks && worst(open);
  const selected = view.selected === frame.key;
  const evidence = marks && view.evidence?.frameKey === frame.key ? view.evidence : undefined;
  const bubble = view.bubble?.(frame);
  return (
    <figure data-qa2-frame={frame.key} data-qa2-checked={view.checked(frame) ? "" : undefined} data-qa2-selected={selected ? "" : undefined} className="m-0 flex scroll-m-6 flex-col gap-1.5">
      <div className="flex items-baseline gap-1.5 font-ui-mono text-micro text-zinc-400">
        <figcaption className={cn(!marks && "invisible")}>{label}</figcaption>
        {marks && selected && <span aria-hidden>· selected</span>}
      </div>
      <div ref={wrap} className="relative w-fit cursor-pointer" onClick={() => view.onSelect(frame.key)}>
        {children}
        {view.markup && <MarkupOverlay frameKey={frame.key} markup={view.markup} />}
        {marks && <div aria-hidden className={cn("pointer-events-none absolute -inset-1.5 rounded-ui-md", selected ? "outline-2 outline-ui-accent" : "outline-1 outline-white/10")} style={{ outlineStyle: "solid" }} />}
        {marks && selected && !handle && <Handles />}
        {evidence && <EvidenceMark boxOf={() => wrap.current?.querySelector<HTMLElement>("[data-qa2-box]")} finding={evidence.finding} fixture={evidence.fixture} id={evidence.id} />}
        {tone && (
          <span aria-hidden className={cn("pointer-events-none absolute -right-2.5 -top-2.5 z-20 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 font-ui-mono text-nano font-semibold text-white", SEVERITY_DOT[tone])}>
            {open.length}
          </span>
        )}
        {marks && handle}
        {marks && bubble && (
          <div data-qa2-note-bubble={frame.key} data-qa2-note-sent={bubble.sent} className={cn("pointer-events-none absolute z-20", selected ? "left-full top-0 ml-3.5 w-48 rounded-ui-lg rounded-tl-ui-sm border border-ui-strong bg-ui-chrome p-2 shadow-ui-modal" : "-left-2.5 -top-2.5 grid h-5 w-5 place-items-center rounded-full border border-ui-strong bg-ui-chrome shadow-ui-modal")} style={{ transform: "scale(calc(1 / var(--qa-zoom, 1)))", transformOrigin: selected ? "left top" : "center" }}>
            {selected ? (
              <>
                <span className="flex items-center gap-1.5 text-micro font-medium text-ui-1">
                  <StickyNote aria-hidden className="h-3 w-3 text-ui-accent-icon" strokeWidth={2} />
                  {`Note on ${bubble.label.replace("x", "×")}`}
                </span>
                <span className="mt-0.5 line-clamp-3 block text-micro leading-snug text-ui-2">{bubble.text}</span>
                <span className={cn("mt-1 block font-ui-mono text-nano", bubble.sent === "read" ? "text-ui-ok-text" : "text-ui-3")}>{bubble.sent === "none" ? "Not sent" : bubble.sent === "read" ? "Sent · read" : "Sent · unread"}</span>
              </>
            ) : (
              <StickyNote aria-hidden className="h-3 w-3 text-ui-accent-icon" strokeWidth={2} />
            )}
          </div>
        )}
        {marks && selected && view.toolbar && <FrameToolbar actions={view.toolbar} />}
      </div>
    </figure>
  );
}

/** The selection's four corner handles, on the outline (-6 px out): a mark, not a control. */
function Handles() {
  return (
    <>
      {["-left-2.25 -top-2.25", "-right-2.25 -top-2.25", "-bottom-2.25 -left-2.25", "-bottom-2.25 -right-2.25"].map((at) => (
        <span key={at} aria-hidden className={cn("pointer-events-none absolute z-10 h-1.5 w-1.5 rounded-xs border border-ui-accent bg-white", at)} />
      ))}
    </>
  );
}
