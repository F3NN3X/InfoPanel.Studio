import type { Frame } from "@/qa/engine";
import { FrameBox } from "./FrameBox";
import { FrameCell } from "./FrameCell";
import { frameLabel, type StageView } from "./tone";

/** Sizes: the widget at each span at the Panel's real cell px; the spans under its minimum are counted, not drawn. */
export function SizesCanvas({ frames, min, view }: { frames: readonly Frame[]; min: string; view: StageView }) {
  const drawn = frames.filter((f) => !f.below);
  const under = frames.length - drawn.length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-7">
        {drawn.map((f) => (
          <FrameCell key={f.key} frame={f} label={frameLabel(f)} view={view}>
            <FrameBox frame={f} data={view.data} appearance={view.appearance} onBox={view.onBox} />
          </FrameCell>
        ))}
      </div>
      {under > 0 && (
        <p data-qa2-below={under} className="font-ui-mono text-micro text-zinc-400">
          {under} {under === 1 ? "size" : "sizes"} under the minimum ({min}) not drawn
        </p>
      )}
    </div>
  );
}
