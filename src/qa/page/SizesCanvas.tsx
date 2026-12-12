import { useLayoutEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/toggle";
import type { Frame } from "@/qa/engine";
import { FrameBox } from "./FrameBox";
import { FrameCell } from "./FrameCell";
import { frameLabel, type StageView } from "./tone";

/** Space between Sizes' frames (`gap-7`), and what a frame's caption adds under it, in px. */
const GAP = 28;
const CAPTION = 24;
/** What the header over the frames takes, with the gap under it. */
const HEADER = 56;
/** Zoom to fit never draws a frame smaller than half or larger than four times its px. */
const FIT_RANGE = [0.5, 4] as const;

/**
 * What the Sizes header says and does (3.1): which rule picked the sizes, the zoom (fit to the canvas, or the frames' own px: 100 %) and
 * the old fixed list ("Classic sizes"). Fixture-backed until the engine picks sizes by the panel's cell (V1).
 */
export interface SizesDesign {
  /** "Sizes for 156×42 cells · 2 from your screens". */
  rule: string;
  fit: boolean;
  onFit: (fit: boolean) => void;
  classic: boolean;
  onClassic: (classic: boolean) => void;
}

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

/** The header over Sizes' frames: the rule, the zoom and the Classic toggle. */
function SizesHeader({ design, zoom }: { design: SizesDesign; zoom: number }) {
  return (
    <header data-qa2-sizes-header="" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 data-qa2-sizes-rule="" className="text-caption font-medium text-zinc-100">
        {design.rule}
      </h2>
      <Segmented label="Zoom" mono options={[{ value: "fit", label: "Fit", title: "Zoom so every frame fits the canvas" }, { value: "100", label: "100 %", title: "The frames at their own px" }]} value={design.fit ? "fit" : "100"} onChange={(v) => design.onFit(v === "fit")} />
      <span data-qa2-zoom={Math.round(zoom * 100)} className="font-ui-mono text-micro text-zinc-400">
        drawn at {Math.round(zoom * 100)} %
      </span>
      <label className="flex items-center gap-2 text-micro text-zinc-300">
        <Toggle label="Classic sizes" checked={design.classic} onChange={design.onClassic} />
        Classic sizes
      </label>
    </header>
  );
}

/**
 * Sizes: the widget at each span at the Panel's real cell px; the spans under its minimum are counted, not drawn, or with `below`
 * (`below=1`) drawn in place as greyed placeholders saying the minimum they fail. With `design`: a header with the rule, the zoom and the
 * Classic toggle, and the frames fitted to the canvas.
 */
export function SizesCanvas({ frames, min, below, view, design }: { frames: readonly Frame[]; min: string; below?: boolean; view: StageView; design?: SizesDesign }) {
  const drawn = frames.filter((f) => !f.below);
  const under = frames.length - drawn.length;
  const shown = below || design ? frames : drawn;
  const root = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  // the canvas's inner width: its box less the padding the stage gives it
  useLayoutEffect(() => {
    const canvas = root.current?.closest<HTMLElement>("[data-qa2-canvas]");
    if (!design || !canvas) return;
    const read = () => {
      const pad = getComputedStyle(canvas);
      // less the header over the frames and the gap under it
      setAvail({ w: canvas.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), h: canvas.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom) - HEADER });
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(canvas);
    return () => watch.disconnect();
  }, [!!design]);
  const zoom = design?.fit ? fitScale(shown, avail) : 1;
  const width = design?.fit ? avail.w / zoom : undefined;
  const row = (
    <div className="flex flex-wrap items-start gap-7" style={design?.fit ? { width, transform: `scale(${zoom})`, transformOrigin: "0 0" } : undefined}>
      {shown.map((f) =>
        f.below ? (
          <div key={f.key} data-qa-below="" className={design ? "flex flex-col gap-1.5" : "flex flex-col gap-1.5 opacity-40"}>
            <div className={design ? "grid place-items-center rounded-ui-md border border-dashed border-zinc-600 bg-white/5 font-ui-mono text-nano text-zinc-300" : "grid place-items-center rounded-ui-md border border-dashed border-zinc-500 font-ui-mono text-nano text-zinc-400"} style={{ width: f.px.w, height: f.px.h }}>
              {design ? (
                <span className="text-center">
                  not checked
                  <br />
                  needs {min}
                </span>
              ) : (
                <>below min {min}</>
              )}
            </div>
            <span className="font-ui-mono text-micro text-zinc-400">{frameLabel(f)}</span>
          </div>
        ) : (
          <FrameCell key={f.key} frame={f} label={frameLabel(f)} view={view}>
            <FrameBox frame={f} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(f.widget)} onBox={view.onBox} />
          </FrameCell>
        )
      )}
    </div>
  );
  return (
    <div ref={root} className="flex flex-col gap-4">
      {design && <SizesHeader design={design} zoom={zoom} />}
      {design?.fit ? (
        // the layout box is the scaled size: a transform leaves the unscaled one behind
        <div style={{ width: avail.w, height: Math.ceil(rowsHeight(shown, width!) * zoom) }}>{row}</div>
      ) : (
        row
      )}
      {!below && !design && under > 0 && (
        <p data-qa2-below={under} className="font-ui-mono text-micro text-zinc-400">
          {under} {under === 1 ? "size" : "sizes"} under the minimum ({min}) not drawn
        </p>
      )}
    </div>
  );
}
