import { useContext, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cellPx, planFree, spanOf, spanSize, type Frame, type Panel, type WidgetRef } from "@/qa/engine";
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

/**
 * The free frame's corner: drag it to resize (Shift snaps to the Panel's cells); the size lands in the URL on release. A drag the browser
 * takes back (a cancelled pointer, a capture lost, a move with the button no longer down) leaves the size as it was.
 */
function ResizeHandle({ w, h, snap, onResize, onCancel }: { w: number; h: number; snap: (px: number, axis: "w" | "h") => number; onResize: (w: number, h: number, done: boolean) => void; onCancel: () => void }) {
  const from = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  // the pointer moves in screen px, the frame is drawn at the stage's zoom: a px on the frame is `zoom` of a screen px
  const zoom = useContext(ZoomContext) || 1;
  const size = (e: ReactPointerEvent, f: NonNullable<typeof from.current>): [number, number] => {
    const [nw, nh] = [clamp(f.w + (e.clientX - f.x) / zoom), clamp(f.h + (e.clientY - f.y) / zoom)];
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
      title="Drag to resize (Shift snaps to the Panel's cells)"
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
        onResize(...size(e, from.current), false);
      }}
      onPointerUp={(e) => {
        if (!from.current) return;
        onResize(...size(e, from.current), true);
        from.current = null;
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    />
  );
}

/** A zoomed free frame on the canvas: its unscaled copy is the one checked. */
const UNCHECKED: OnBox = () => undefined;

/** Free: the widget at a size dragged by its corner, checked at that size; its span is the nearest whole cells of the Panel. */
export function FreeCanvas({ widget, panel, free, onFree, view }: { widget: WidgetRef; panel: Panel; free: [number, number]; onFree: (size: [number, number]) => void; view: StageView }) {
  const [dragged, setDragged] = useState<[number, number]>();
  const frame: Frame = planFree(widget, panel, dragged ?? free);
  const cell = frame.cell;
  const snap = (v: number, axis: "w" | "h") => {
    const n = axis === "w" ? cell.w : cell.h;
    return clamp(spanSize(spanOf(v, n, panel.gap), n, panel.gap));
  };
  const box = (onBox: OnBox) => <FrameBox frame={frame} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(frame.widget)} onBox={onBox} />;
  return (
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
        <FrameCell
          frame={frame}
          label={`free · ${frame.px.w}×${frame.px.h} · ${frame.span.cols}x${frame.span.rows} cells`}
          view={view}
          handle={
            <ResizeHandle
              w={frame.px.w}
              h={frame.px.h}
              snap={snap}
              onResize={(w, h, done) => {
                if (!done) return setDragged([w, h]);
                setDragged(undefined);
                onFree([w, h]);
              }}
              onCancel={() => setDragged(undefined)}
            />
          }
        >
          {box(scaled ? UNCHECKED : view.onBox)}
        </FrameCell>
      )}
    </StageZoom>
  );
}
