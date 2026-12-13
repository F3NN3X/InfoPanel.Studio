import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/toggle";
import type { Frame } from "@/qa/engine";
import { FrameBox, type OnBox } from "./FrameBox";
import { FrameCell } from "./FrameCell";
import { ZoomSlot } from "./Stage";
import { frameLabel, type StageView } from "./tone";

/** Space between Sizes' frames (`gap-7`), and what a frame's caption adds under it, in px. */
const GAP = 28;
const CAPTION = 24;
/** Zoom to fit never draws a frame smaller than half or larger than four times its px. */
const FIT_RANGE = [0.5, 4] as const;
/** A zoomed frame on the canvas: its unscaled copy (`Measured`) is the one checked. */
const UNCHECKED: OnBox = () => undefined;

/**
 * What the Sizes header says and does (3.1): which rule picked the sizes and the old fixed list ("Classic sizes", `sizes=classic`). The zoom
 * (fit to the canvas, or the frames' own px: 100 %) is the design states' only. A scaled frame would be measured scaled, so while the canvas
 * is zoomed the checks read an unscaled copy of each frame instead (`Measured`).
 */
export interface SizesHeaderState {
  /** "Sizes for 156×42 cells · 2 from your screens". */
  rule: string;
  classic: boolean;
  onClassic: (classic: boolean) => void;
  fit?: boolean;
  onFit?: (fit: boolean) => void;
}

/** A frame's caption: its span and px, and the owner's screen(s) it is placed at. */
const captionOf = (f: Frame): string => (f.onScreen ? `${frameLabel(f)} · on ${f.onScreen}` : frameLabel(f));

/** The height `frames` take wrapped into rows of `width` px, a frame with its caption, in px. */
function rowsHeight(frames: readonly Pick<Frame, "px">[], width: number): number {
  let x = 0;
  let row = 0;
  let total = 0;
  for (const f of frames) {
    if (x > 0 && x + f.px.w > width) {
      total += row + GAP;
      x = 0;
      row = 0;
    }
    x += f.px.w + GAP;
    row = Math.max(row, f.px.h + CAPTION);
  }
  return total + row;
}

/** The largest zoom (in steps of 5 %, within the range) at which `frames` wrapped into rows fit `avail`'s width and height. */
export function fitScale(frames: readonly Pick<Frame, "px">[], avail: { w: number; h: number }): number {
  if (!frames.length || avail.w <= 0 || avail.h <= 0) return 1;
  for (let k = FIT_RANGE[1]; k > FIT_RANGE[0]; k = Math.round((k - 0.05) * 100) / 100) {
    const width = avail.w / k;
    if (frames.every((f) => f.px.w <= width) && rowsHeight(frames, width) * k <= avail.h) return k;
  }
  return FIT_RANGE[0];
}

/** The Sizes header in the stage's header row: the rule that picked the sizes and the Classic toggle. */
export function SizesHeader({ header }: { header: SizesHeaderState }) {
  return (
    <div data-qa2-sizes-header="" className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <h2 data-qa2-sizes-rule="" className="text-caption font-medium text-ui-1">
        {header.rule}
      </h2>
      <label className="flex items-center gap-2 text-micro text-ui-2">
        <Toggle label="Classic sizes" checked={header.classic} onChange={header.onClassic} />
        Classic sizes
      </label>
    </div>
  );
}

/** The zoom pill, bottom right of the stage (design states): Fit or the frames' own px, and what the canvas is drawn at. */
function ZoomPill({ header, zoom }: { header: SizesHeaderState; zoom: number }) {
  const slot = useContext(ZoomSlot);
  if (!slot || !header.onFit) return null;
  return createPortal(
    <div data-qa2-zoom-pill="" className="flex items-center gap-2 rounded-full border border-ui-strong bg-ui-chrome py-1 pl-1 pr-3 shadow-ui-modal">
      <Segmented label="Zoom" mono options={[{ value: "fit", label: "Fit", title: "Zoom so every frame fits the canvas" }, { value: "100", label: "100 %", title: "The frames at their own px" }]} value={header.fit ? "fit" : "100"} onChange={(v) => header.onFit!(v === "fit")} />
      <span data-qa2-zoom={Math.round(zoom * 100)} className="font-ui-mono text-micro text-ui-2">
        drawn at {Math.round(zoom * 100)} %
      </span>
    </div>,
    slot
  );
}

/**
 * The frames as the checks read them while the canvas is zoomed: each at its own px, untransformed, off the canvas's edge (where Check all
 * draws the frames it mounts, on the same ground), with the boxes handed to the checks. The zoomed ones on the canvas are only shown.
 */
function Measured({ frames, view }: { frames: readonly Frame[]; view: StageView }) {
  return (
    <div aria-hidden data-qa2-measured="" className="pointer-events-none fixed top-0 flex flex-col items-start gap-4" style={{ left: -20000 }}>
      {frames.map((f) => !f.below && <FrameBox key={f.key} frame={f} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(f.widget)} onBox={view.onBox} />)}
    </div>
  );
}

/**
 * Sizes: the widget at each span at the Panel's real cell px, under a header with the rule that picked the sizes and the Classic toggle.
 * A span the widget cannot be checked at (under its minimum, or a strip it has no one-line form for) is drawn in place as a greyed
 * placeholder saying what it needs (`plain`, the `below=1` lever the look baselines pin: the original dimmed placeholder); a size placed on
 * the owner's screens says which.
 */
export function SizesCanvas({ frames, min, plain, view, header }: { frames: readonly Frame[]; min: string; plain?: boolean; view: StageView; header: SizesHeaderState }) {
  const root = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  const zoomed = !!header.onFit;
  // the canvas's inner width: its box less the padding the stage gives it
  useLayoutEffect(() => {
    const canvas = root.current?.closest<HTMLElement>("[data-qa2-canvas]");
    if (!zoomed || !canvas) return;
    const read = () => {
      const pad = getComputedStyle(canvas);
      // less the header over the frames and the gap under it
      setAvail({ w: canvas.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), h: canvas.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom) });
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(canvas);
    return () => watch.disconnect();
  }, [zoomed]);
  const fit = zoomed && header.fit;
  const zoom = fit ? fitScale(frames, avail) : 1;
  const width = fit ? avail.w / zoom : undefined;
  // zoomed (from the first draw, before the zoom is known): the checks read the unscaled copies
  const scaled = fit;
  const row = (
    <div className="flex flex-wrap items-start gap-7" style={fit ? ({ width, transform: `scale(${zoom})`, transformOrigin: "0 0", "--qa-zoom": zoom } as CSSProperties) : undefined}>
      {frames.map((f) =>
        f.below ? (
          <div key={f.key} data-qa-below="" className={plain ? "flex flex-col gap-1.5 opacity-40" : "flex flex-col gap-1.5"}>
            <div className={plain ? "grid place-items-center rounded-ui-md border border-dashed border-zinc-500 font-ui-mono text-nano text-zinc-400" : "grid place-items-center rounded-ui-md border border-dashed border-zinc-600 bg-white/5 font-ui-mono text-nano text-zinc-300"} style={{ width: f.px.w, height: f.px.h }}>
              {plain ? (
                <>{f.noOneLine ? "no one-line form" : `below min ${min}`}</>
              ) : (
                <span className="text-center">
                  not checked
                  <br />
                  {f.noOneLine ? "no one-line form" : `needs ${min}`}
                </span>
              )}
            </div>
            <span className="font-ui-mono text-micro text-zinc-400">{captionOf(f)}</span>
          </div>
        ) : (
          <FrameCell key={f.key} frame={f} label={captionOf(f)} view={view}>
            <FrameBox frame={f} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(f.widget)} onBox={scaled ? UNCHECKED : view.onBox} />
          </FrameCell>
        )
      )}
    </div>
  );
  return (
    <div ref={root} className="flex flex-col gap-4">
      <ZoomPill header={header} zoom={zoom} />
      {fit ? (
        // the layout box is the scaled size: a transform leaves the unscaled one behind
        <div style={{ width: avail.w, height: Math.ceil(rowsHeight(frames, width!) * zoom) }}>{row}</div>
      ) : (
        row
      )}
      {scaled && <Measured frames={frames} view={view} />}
    </div>
  );
}
