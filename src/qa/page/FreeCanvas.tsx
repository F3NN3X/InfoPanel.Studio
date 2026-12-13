import { useContext, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { cellPx, planFree, spanOf, spanSize, type Frame, type Panel, type WidgetRef } from "@/qa/engine";
import type { BreakLine } from "./free-log";
import { KIND_NAME } from "./Findings";
import { FrameBox, type OnBox } from "./FrameBox";
import { FrameCell } from "./FrameCell";
import { StageZoom, ZoomContext } from "./StageZoom";
import { rowsLayout } from "./zoom";
import type { StageView } from "./tone";

/** The free frame's size bounds (`parseFree`). */
const clamp = (v: number) => Math.min(2000, Math.max(40, Math.round(v)));

/** A widget's free frame before one is dragged: its default size (never under its minimum) on the Panel. */
export function defaultFree(widget: WidgetRef & { defaultSize?: [number, number] }, panel: Panel): [number, number] {
  const cell = cellPx(panel);
  const [c, r] = widget.defaultSize ?? [2, 2];
  return [clamp(spanSize(Math.max(c, widget.minCols ?? 1), cell.w, panel.gap)), clamp(spanSize(Math.max(r, widget.minRows ?? 1), cell.h, panel.gap))];
}

/** What a drag on the corner holds: the size it draws, and the keys held (Shift snaps to cells, Alt resizes from the centre), and where it began. */
interface Drag {
  size: [number, number];
  shift: boolean;
  alt: boolean;
  from: [number, number];
}

/**
 * The free frame's corner: drag it to resize (Shift snaps to the Panel's cells, Alt resizes from the centre); the size lands in the URL on
 * release. A drag the browser takes back (a cancelled pointer, a capture lost, a move with the button no longer down) leaves the size as it was.
 * While it is dragged a tag at the corner says the size in mono and the cells it snaps to.
 */
function ResizeHandle({ w, h, snap, onResize, onCancel, tag }: { w: number; h: number; snap: (px: number, axis: "w" | "h") => number; onResize: (w: number, h: number, done: boolean, keys: { shift: boolean; alt: boolean }) => void; onCancel: () => void; tag?: string }) {
  const from = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  // the pointer moves in screen px, the frame is drawn at the stage's zoom: a px on the frame is `zoom` of a screen px
  const zoom = useContext(ZoomContext) || 1;
  const size = (e: ReactPointerEvent, f: NonNullable<typeof from.current>): [number, number] => {
    // from the centre the frame grows on both sides: twice the pointer's way
    const k = e.altKey ? 2 : 1;
    const [nw, nh] = [clamp(f.w + (k * (e.clientX - f.x)) / zoom), clamp(f.h + (k * (e.clientY - f.y)) / zoom)];
    return e.shiftKey ? [snap(nw, "w"), snap(nh, "h")] : [nw, nh];
  };
  const cancel = () => {
    if (!from.current) return;
    from.current = null;
    onCancel();
  };
  return (
    <div
      role="separator"
      aria-label="Resize the free frame"
      title="Drag to resize (Shift snaps to the Panel's cells, Alt from the centre)"
      data-qa2-resize=""
      className="absolute -bottom-3 -right-3 z-30 h-4 w-4 cursor-nwse-resize rounded-ui-sm border-ui-accent"
      style={{ borderStyle: "solid", borderWidth: "0 2px 2px 0" }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, y: e.clientY, w, h };
      }}
      onPointerMove={(e) => {
        if (!from.current) return;
        if (!(e.buttons & 1)) return cancel();
        onResize(...size(e, from.current), false, { shift: e.shiftKey, alt: e.altKey });
      }}
      onPointerUp={(e) => {
        if (!from.current) return;
        onResize(...size(e, from.current), true, { shift: e.shiftKey, alt: e.altKey });
        from.current = null;
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      {tag && (
        <span data-qa2-free-tag="" className="pointer-events-none absolute right-0 top-6 whitespace-nowrap rounded-ui-sm border border-ui-strong bg-ui-chrome px-1.5 py-0.5 font-ui-mono text-micro text-ui-1 shadow-ui-modal" style={{ transform: "scale(calc(1 / var(--qa-zoom, 1)))", transformOrigin: "right top" }}>
          {tag}
        </span>
      )}
    </div>
  );
}

/** Shift held in a drag: the Panel's cells as a faint grid from the frame's corner, and a dashed ghost of the size it snaps to. */
function SnapGuides({ frame, panel }: { frame: Frame; panel: Panel }) {
  const { cell, span } = frame;
  const cols = Math.min(panel.cols, span.cols + 1);
  const rows = Math.min(panel.rows, span.rows + 1);
  const ghost = { w: spanSize(span.cols, cell.w, panel.gap), h: spanSize(span.rows, cell.h, panel.gap) };
  return (
    <>
      <div aria-hidden data-qa2-free-grid="" className="pointer-events-none absolute left-0 top-0 z-10 grid" style={{ gridTemplateColumns: `repeat(${cols}, ${cell.w}px)`, gridAutoRows: `${cell.h}px`, gap: panel.gap }}>
        {Array.from({ length: cols * rows }, (_, i) => (
          <i key={i} className="border border-ui-accent/30 bg-ui-accent/5" />
        ))}
      </div>
      <div aria-hidden data-qa2-free-ghost={`${span.cols}x${span.rows}`} className="pointer-events-none absolute left-0 top-0 z-10 rounded-xs border-2 border-dashed border-ui-accent" style={{ width: ghost.w, height: ghost.h }} />
    </>
  );
}

/** A zoomed free frame on the canvas: its unscaled copy is the one checked. */
const UNCHECKED: OnBox = () => undefined;

/** The sizes the chips offer. */
const COMMON: readonly [number, number][] = [[320, 240], [480, 320], [800, 480]];

const CHIP = "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border border-ui-subtle px-2.5 font-ui-mono text-micro text-ui-2 hover:border-ui-hover-edge hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent";

/** One size field: a number kept as typed until Enter or leaving it, then clamped to the free frame's bounds. */
function SizeField({ axis, value, onCommit }: { axis: "w" | "h"; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const done = () => {
    const v = Number(draft);
    setDraft(undefined);
    if (draft !== undefined && Number.isFinite(v) && clamp(v) !== value) onCommit(clamp(v));
  };
  return (
    <input type="number" inputMode="numeric" min={40} max={2000} aria-label={axis === "w" ? "Width" : "Height"} data-qa2-free-size={axis} className={cn(FIELD_BOX, "h-7 w-18 px-2 text-right font-ui-mono text-caption")} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), e.preventDefault())} />
  );
}

interface FreeHeaderProps {
  widget: WidgetRef;
  panel: Panel;
  frame: Frame;
  onSize: (size: [number, number]) => void;
  onReset: () => void;
  onAdd: (span: { cols: number; rows: number }) => void;
  /** Where each kind of finding turned up, from the sizes checked this session. */
  breaks: readonly BreakLine[];
  checkedSizes: number;
}

/** Free's header over the canvas: the size as W × H fields, the widget's minimum, Fit to the nearest span, Common sizes, Reset, Add to spans; then where it breaks and what the keys do. */
function FreeHeader({ widget, panel, frame, onSize, onReset, onAdd, breaks, checkedSizes }: FreeHeaderProps) {
  const cell = frame.cell;
  const { cols, rows } = frame.span;
  const [minC, minR] = [widget.minCols ?? 1, widget.minRows ?? 1];
  const px = (c: number, r: number): [number, number] => [clamp(spanSize(c, cell.w, panel.gap)), clamp(spanSize(r, cell.h, panel.gap))];
  const [minW, minH] = px(minC, minR);
  const fit = px(cols, rows);
  return (
    <div data-qa2-free-header="" className="mb-4 flex max-w-[60rem] flex-col gap-2 rounded-ui-lg border border-ui-strong bg-ui-chrome px-3 py-2 text-caption text-ui-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex items-center gap-1.5">
          <SizeField axis="w" value={frame.px.w} onCommit={(w) => onSize([w, frame.px.h])} />
          <span aria-hidden className="text-ui-3">×</span>
          <SizeField axis="h" value={frame.px.h} onCommit={(h) => onSize([frame.px.w, h])} />
          <span className="font-ui-mono text-micro text-ui-3">px</span>
        </span>
        <span data-qa2-free-min={`${minC}x${minR}`} title="The widget's minimum span" className="font-ui-mono text-micro text-ui-3">{`Minimum ${minC}×${minR} · ${minW}×${minH}`}</span>
        <button type="button" data-qa2-free-fit={`${cols}x${rows}`} title={`Snap to the nearest whole cells: ${fit[0]}×${fit[1]} px`} className={CHIP} onClick={() => onSize(fit)}>
          {`Fit ${cols}×${rows}`}
        </button>
        <span className="flex items-center gap-1.5" role="group" aria-label="Common sizes">
          <span className="text-micro text-ui-3">Common</span>
          {COMMON.map(([w, h]) => (
            <button key={`${w}x${h}`} type="button" data-qa2-free-common={`${w}x${h}`} className={CHIP} onClick={() => onSize([w, h])}>
              {`${w}×${h}`}
            </button>
          ))}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <Button small variant="ghost" data-qa2-free-reset="" title="Back to the widget's default size on this Panel" onClick={onReset}>
            Reset
          </Button>
          <Button small data-qa2-free-add={`${cols}x${rows}`} title={`Add ${cols}×${rows} to spans=, so Sizes draws it`} onClick={() => onAdd(frame.span)}>
            {`Add ${cols}×${rows} to spans`}
          </Button>
        </span>
      </div>
      <p data-qa2-free-breaks={breaks.length} className="font-ui-mono text-micro leading-normal text-ui-3">
        <span className="font-ui text-ui-2">Where it breaks</span>
        {" · "}
        {breaks.length ? breaks.map((b) => `${KIND_NAME[b.kind]} seen up to ${b.widest} px wide and ${b.tallest} px tall (${b.at} of ${checkedSizes} sizes)`).join(" · ") : checkedSizes ? `nothing at the ${checkedSizes} ${checkedSizes === 1 ? "size" : "sizes"} checked so far` : "no size checked yet"}
        <span className="font-ui"> (only the sizes checked this session)</span>
      </p>
      <p data-qa2-free-hint="" className="text-micro text-ui-3">
        Drag the corner · Shift snaps to cells · Alt from the centre
      </p>
    </div>
  );
}

/** Free: the widget at a size dragged by its corner, checked at that size; its span is the nearest whole cells of the Panel. */
export function FreeCanvas({ widget, panel, free, onFree, onAdd, breaks, checkedSizes, view }: { widget: WidgetRef & { defaultSize?: [number, number] }; panel: Panel; free: [number, number]; onFree: (size: [number, number]) => void; onAdd: (span: { cols: number; rows: number }) => void; breaks: readonly BreakLine[]; checkedSizes: number; view: StageView }) {
  const [drag, setDrag] = useState<Drag>();
  const frame: Frame = planFree(widget, panel, drag?.size ?? free);
  const cell = frame.cell;
  const snap = (v: number, axis: "w" | "h") => {
    const n = axis === "w" ? cell.w : cell.h;
    return clamp(spanSize(spanOf(v, n, panel.gap), n, panel.gap));
  };
  const box = (onBox: OnBox) => <FrameBox frame={frame} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(frame.widget)} onBox={onBox} />;
  // the cells the size snaps to, for the tag
  const near = { cols: spanOf(frame.px.w, cell.w, panel.gap), rows: spanOf(frame.px.h, cell.h, panel.gap) };
  const tag = drag ? `${frame.px.w}×${frame.px.h} · snaps to ${near.cols}×${near.rows} (${Math.round(spanSize(near.cols, cell.w, panel.gap))}×${Math.round(spanSize(near.rows, cell.h, panel.gap))})` : undefined;
  // from the centre, the frame keeps its middle where it was: it moves by half of what it grew
  const shift = drag?.alt ? { x: -(frame.px.w - drag.from[0]) / 2, y: -(frame.px.h - drag.from[1]) / 2 } : undefined;
  return (
    <>
      <FreeHeader widget={widget} panel={panel} frame={frame} onSize={onFree} onReset={() => onFree(defaultFree(widget, panel))} onAdd={onAdd} breaks={breaks} checkedSizes={checkedSizes} />
      <StageZoom
        canvas="free"
        layout={rowsLayout([frame])}
        capturing={view.capturing}
        measured={
          <div aria-hidden data-qa2-measured="" className="pointer-events-none fixed top-0" style={{ left: -20000 }}>
            {box(view.onBox)}
          </div>
        }
      >
        {({ scaled }) => (
          <div style={shift ? { transform: `translate(${shift.x}px, ${shift.y}px)` } : undefined}>
            <FrameCell
              frame={frame}
              label={`free · ${frame.px.w}×${frame.px.h} · ${frame.span.cols}x${frame.span.rows} cells`}
              view={view}
              handle={
                <>
                  {drag?.shift && <SnapGuides frame={{ ...frame, span: near }} panel={panel} />}
                  <ResizeHandle
                    w={frame.px.w}
                    h={frame.px.h}
                    snap={snap}
                    tag={tag}
                    onResize={(w, h, done, keys) => {
                      if (!done) return setDrag((d) => ({ size: [w, h], ...keys, from: d?.from ?? [frame.px.w, frame.px.h] }));
                      setDrag(undefined);
                      onFree([w, h]);
                    }}
                    onCancel={() => setDrag(undefined)}
                  />
                </>
              }
            >
              {box(scaled ? UNCHECKED : view.onBox)}
            </FrameCell>
          </div>
        )}
      </StageZoom>
    </>
  );
}
