import type { DashboardModule } from "@/modules/types";
import { formatPanel, type Frame, type Panel, type QaUrl } from "@/qa/engine";
import { BUILD } from "./use-checks";
import type { RunConfig } from "./runs-store";

/** How long a frame the cache answered is drawn again before its looks reads are taken (Check all's run record). */
export const LOOKS_SETTLE_MS = 400;

/** What a Check all covers, taken when it starts: its frames and the widgets they belong to, and the config the run is recorded under. */
export interface RunSnapshot {
  frames: readonly Frame[];
  listed: readonly Pick<DashboardModule, "id" | "defaultSize">[];
  config: RunConfig;
}

/** The config a run is of: the Panel, the spans (or Classic sizes), the Look, the data and the build. */
export const runConfigOf = (url: Pick<QaUrl, "look" | "variant" | "data" | "spans" | "classic">, panel: Panel): RunConfig => ({
  panel: formatPanel(panel),
  spans: url.classic ? "classic" : url.spans.map(([c, r]) => `${c}x${r}`).join(","),
  look: url.look,
  variant: url.variant,
  data: url.data,
  build: BUILD,
});
