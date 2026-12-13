import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus } from "lucide-react";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import type { Canvas } from "@/qa/engine";
import { ZoomSlot } from "./Stage";
import { ZoomHandleContext } from "./stage-control";
import { fitLayout, OTHER_FIT, SIZES_FIT, stepZoom, useZoomMode, type Layout, type ZoomMode } from "./zoom";

/** The zoom the frames are drawn at now (1: their own px), for what is dragged on them (Free's corner takes screen px). */
export const ZoomContext = createContext(1);

/** The zoom pill, bottom right of the stage: Fit or 100 %, a step down and up with the zoom between, and what the canvas is drawn at. */
function ZoomPill({ mode, zoom, onMode }: { mode: ZoomMode; zoom: number; onMode: (m: ZoomMode) => void }) {
  const slot = useContext(ZoomSlot);
  if (!slot) return null;
  const percent = Math.round(zoom * 100);
  const BUTTON = "inline-flex h-6 w-6 items-center justify-center rounded-ui-sm text-ui-2 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent";
  return createPortal(
    <div data-qa2-zoom-pill="" className="flex items-center gap-2 rounded-full border border-ui-strong bg-ui-chrome py-1 pl-1 pr-3 shadow-ui-modal">
      <Segmented label="Zoom" mono options={[{ value: "fit", label: "Fit", title: "Zoom so everything fits the canvas" }, { value: "100", label: "100 %", title: "The frames at their own px" }]} value={mode === "fit" ? "fit" : mode === 1 ? "100" : null} onChange={(v) => onMode(v === "fit" ? "fit" : 1)} />
      <span className="flex items-center gap-0.5">
        <button type="button" data-qa2-zoom-out="" aria-label="Zoom out" title="Zoom out" className={BUTTON} onClick={() => onMode(stepZoom(zoom, -1))}>
          <Minus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
        </button>
        <span data-qa2-zoom-percent="" className="w-10 text-center font-ui-mono text-micro text-ui-1">
          {percent} %
        </span>
        <button type="button" data-qa2-zoom-in="" aria-label="Zoom in" title="Zoom in" className={BUTTON} onClick={() => onMode(stepZoom(zoom, 1))}>
          <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
        </button>
      </span>
      <span data-qa2-zoom={percent} className="font-ui-mono text-micro text-ui-2">
        drawn at {percent} %
      </span>
    </div>,
    slot
  );
}

interface StageZoomProps {
  canvas: Canvas;
  /** How the content lays out (`rowsLayout` for frames wrapped into rows, as a flex-wrap does): Fit and the box's height read it. */
  layout: Layout;
  /** A picture is being taken: everything is drawn at its own px for it, and goes back after. */
  capturing?: boolean;
  /** Where the canvas opens when the owner chose no zoom (the design scenes open Sizes fitted). */
  start?: ZoomMode;
  /**
   * The content at its own px, laid out in the width it is given (`scaled`: it is zoomed, so the checks must not read it: they read
   * `measured`, the same frames unscaled and off the canvas's edge, where Check all draws the frames it mounts).
   */
  children: (zoom: { scaled: boolean }) => ReactNode;
  measured?: ReactNode;
}

/**
 * The stage's zoom, the same on Sizes, Screen, Free and Surfaces: the content scaled by a transform on a wrapper (frames keep their real
 * px inside), Fit (`fitScale` over `items`) or a step, and the pill that says "drawn at N %". A scaled frame would be measured scaled, so
 * while zoomed the checks read the unscaled copy (`measured`); and a picture is taken with the zoom off, so it is of the frame's real px.
 */
export function StageZoom({ canvas, layout, capturing, start, children, measured }: StageZoomProps) {
  const root = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  const [mode, setMode] = useZoomMode(canvas, start);
  // the canvas's inner box: its size less the padding the stage gives it
  useLayoutEffect(() => {
    const el = root.current?.closest<HTMLElement>("[data-qa2-canvas]");
    if (!el) return;
    const read = () => {
      const pad = getComputedStyle(el);
      setAvail({ w: el.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), h: el.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom) });
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const zoom = mode === "fit" ? fitLayout(layout, avail, canvas === "sizes" ? SIZES_FIT : OTHER_FIT) : mode;
  // the stage's Zoom tool and Measure read the zoom, and step it, through this
  const handle = useContext(ZoomHandleContext);
  useLayoutEffect(() => {
    if (handle) handle.current = { zoom, step: (by) => setMode(stepZoom(zoom, by)) };
  });
  useLayoutEffect(() => () => void (handle && (handle.current = null)), [handle]);
  // zoomed (Fit from the first draw, before the zoom is known): the checks read the unscaled copies
  const scaled = mode === "fit" || zoom !== 1;
  const applied = capturing ? 1 : zoom;
  const width = avail.w / applied;
  const style: CSSProperties = { width, transform: `scale(${applied})`, transformOrigin: "0 0", "--qa-zoom": applied } as CSSProperties;
  return (
    <div ref={root} className="flex flex-col gap-4">
      <ZoomPill mode={mode} zoom={zoom} onMode={setMode} />
      <ZoomContext.Provider value={applied}>
        {scaled ? (
          // the layout box is the scaled size: a transform leaves the unscaled one behind
          <div style={{ width: avail.w, height: capturing ? undefined : Math.ceil(layout.height(width) * applied) }} className={cn(capturing && "min-h-0")}>
            <div style={style}>{children({ scaled })}</div>
          </div>
        ) : (
          children({ scaled })
        )}
      </ZoomContext.Provider>
      {scaled && measured}
    </div>
  );
}
