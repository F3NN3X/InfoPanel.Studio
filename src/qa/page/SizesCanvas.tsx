import type { Frame } from "@/qa/engine";
import { FrameBox } from "./FrameBox";
import { FrameCell } from "./FrameCell";
import { frameLabel, type StageView } from "./tone";

/**
 * Sizes: the widget at each span at the Panel's real cell px; the spans under its minimum are counted, not drawn, or with `below`
 * (`below=1`) drawn in place as dimmed placeholders.
 */
export function SizesCanvas({ frames, min, below, view }: { frames: readonly Frame[]; min: string; below?: boolean; view: StageView }) {
  const drawn = frames.filter((f) => !f.below);
  const under = frames.length - drawn.length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-7">
        {(below ? frames : drawn).map((f) =>
          f.below ? (
            <div key={f.key} data-qa-below="" className="flex flex-col gap-1.5 opacity-40">
              <div className="grid place-items-center rounded-ui-md border border-dashed border-zinc-500 font-ui-mono text-nano text-zinc-400" style={{ width: f.px.w, height: f.px.h }}>
                {f.noOneLine ? "no one-line form" : `below min ${min}`}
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
      {!below && under > 0 && (
        <p data-qa2-below={under} className="font-ui-mono text-micro text-zinc-400">
          {under} {under === 1 ? "size" : "sizes"} under the minimum ({min}) not drawn
        </p>
      )}
    </div>
  );
}
