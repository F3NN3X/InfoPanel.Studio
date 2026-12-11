import type { Appearance } from "@/lib/style-resolve";
import type { ModuleSettings } from "@/modules/types";
import type { Frame, QaData } from "@/qa/engine";
import { FrameBox, type OnBox } from "./FrameBox";
import { SurfaceBox } from "./SurfacesCanvas";

/** A frame Check all asked to have drawn, and who to tell its box. */
export interface MountAsk {
  frame: Frame;
  onBox: OnBox;
}

/**
 * Where Check all draws the frames that are not on the stage: inside the stage (the same ground for the contrast check), off its edge, a
 * dozen at a time (`CHECK_ALL_AT_ONCE`), each taken down once it is checked.
 */
export function MountHost({ asks, data, appearance, settings, revision }: { asks: readonly MountAsk[]; data: QaData; appearance?: Appearance; settings: ModuleSettings; revision: (widget: string) => string }) {
  if (!asks.length) return null;
  return (
    <div aria-hidden data-qa2-mounts="" className="pointer-events-none fixed top-0 flex flex-col items-start gap-4" style={{ left: -20000 }}>
      {asks.map((a) =>
        a.frame.surface ? (
          <SurfaceBox key={a.frame.key} frame={a.frame} data={data} appearance={appearance} onBox={a.onBox} />
        ) : (
          <FrameBox key={a.frame.key} frame={a.frame} data={data} appearance={appearance} settings={settings} revision={revision(a.frame.widget)} onBox={a.onBox} />
        )
      )}
    </div>
  );
}
