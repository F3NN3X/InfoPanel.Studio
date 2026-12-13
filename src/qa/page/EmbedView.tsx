import { cn } from "@/lib/utils";
import { QaScreen, wornBackground } from "@/qa/look/theme";
import { FrameBox } from "./FrameBox";
import type { QaPage } from "./use-qa-page";

/** The padding round the frame in an embedded page, in px: Compare sizes the iframe as the frame's px plus this on each side. */
export const EMBED_PAD = 8;

/**
 * Embed mode (`embed=1`, a Compare column's iframe): only the planned frame at its real px, through the same plan, mount and Look as the Sizes
 * canvas, on the stage's dark ground (a worn pack draws its own). No chrome, and none of the page's side effects (`useQaPage` holds those off).
 */
export function EmbedView({ panel, frames, view, worn }: QaPage) {
  const frame = frames.find((f) => !f.below && !f.placeholder);
  return (
    <QaScreen theme={worn} fx="" script>
      <div data-qa2-embed={frame?.key ?? ""} className={cn("min-h-screen w-fit min-w-full text-zinc-100", !wornBackground(worn) && "bg-zinc-950")} style={{ padding: EMBED_PAD }}>
        {panel && frame && <FrameBox frame={frame} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(frame.widget)} onBox={view.onBox} />}
      </div>
    </QaScreen>
  );
}
