// CoreHeatmap's catalog entry: pure data, so the registry and the generator read it without the component.
import type { WidgetMeta } from "../core/types";

export const meta: WidgetMeta = {
  id: "CoreHeatmap",
  name: "Core Heatmap",
  category: "Hardware",
  icon: "grid_on",
  prefixes: [],
  defaultSize: [2, 2],
  minSize: [1, 1],
  oneLine: false,
  blurb: "Per-core load as a heatmap",
  tags: "cpu cores honeycomb waterfall",
  description: "Per-core CPU heatmap in four shapes: grid, honeycomb, radial and a scrolling waterfall, with selectable color ramps.",
};
