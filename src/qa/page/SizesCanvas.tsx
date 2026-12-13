import { Toggle } from "@/components/ui/toggle";
import type { Frame } from "@/qa/engine";
import { FrameBox, type OnBox } from "./FrameBox";
import { FrameCell } from "./FrameCell";
import { StageZoom } from "./StageZoom";
import { frameLabel, type StageView } from "./tone";
import { rowsLayout, type ZoomMode } from "./zoom";

/** A zoomed frame on the canvas: its unscaled copy (`Measured`) is the one checked. */
const UNCHECKED: OnBox = () => undefined;

/**
 * What the Sizes header says and does (3.1): which rule picked the sizes and the old fixed list ("Classic sizes", `sizes=classic`). The zoom
 * is the stage's (`StageZoom`): a scaled frame would be measured scaled, so while the canvas is zoomed the checks read an unscaled copy of
 * each frame instead (`Measured`).
 */
export interface SizesHeaderState {
  /** "Sizes for 156×42 cells · 2 from your screens". */
  rule: string;
  classic: boolean;
  onClassic: (classic: boolean) => void;
}

/** A frame's caption: its span and px, and the owner's screen(s) it is placed at. */
const captionOf = (f: Frame): string => (f.onScreen ? `${frameLabel(f)} · on ${f.onScreen}` : frameLabel(f));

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
export function SizesCanvas({ frames, min, plain, view, zoom }: { frames: readonly Frame[]; min: string; plain?: boolean; view: StageView; /** Where the canvas opens when no zoom was chosen. */ zoom?: ZoomMode }) {
  return (
    <StageZoom canvas="sizes" layout={rowsLayout(frames)} capturing={view.capturing} start={zoom} measured={<Measured frames={frames} view={view} />}>
      {({ scaled }) => (
        <div className="flex flex-wrap items-start gap-7">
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
      )}
    </StageZoom>
  );
}
