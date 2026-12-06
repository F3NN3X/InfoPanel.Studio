/**
 * The per-widget frame-rate data source: `auto`, `rtss` or `presentmon`.
 *
 * The choice is a family, not an API-specific plugin: `rtss` resolves to
 * RustPanel.RTSS or InfoPanel.RTSS (whichever the active Data API provides),
 * and `presentmon` resolves to RustPanel.FPS or InfoPanel.FPS. A widget never
 * falls back to the other family. `auto` only resolves when exactly one
 * family is present; with both, the user must choose.
 *
 * The setting lives in the widget's stored settings. The renderer puts the
 * resolved choice on the flat data object (`setFpsSourceForData`) so the
 * existing `fpsReader(data)` call sites follow the widget without prop
 * drilling.
 */
import type { ModuleSetting } from "@/modules/types";

export type FpsSourceChoice = "auto" | "rtss" | "presentmon";

/** The widget ids that read frame-rate data through `fpsReader`. */
export const FPS_READING_WIDGETS: ReadonlySet<string> = new Set([
  "FpsMonitor",
  "GameSpotlight",
  "GpuMonitor",
  "SystemOverview",
  "OsdStrip",
  "KpiTiles",
  "StatusBar",
  "ServiceHealth",
  "FrameHistogram",
]);

export const FPS_SOURCE_SETTING: ModuleSetting = {
  key: "fpsSource",
  label: "Data source",
  type: "select",
  default: "auto",
  options: [
    { value: "auto", label: "Auto" },
    { value: "rtss", label: "RTSS" },
    { value: "presentmon", label: "PresentMon" },
  ],
  tab: "data",
  group: "Data source",
  hint: "RTSS or PresentMon. The InfoPanel/Rust Panel plugin for the chosen family is used, so the same widgets work on either Data API. Auto needs exactly one family to be present.",
  keywords: ["fps", "rtss", "presentmon", "source", "plugin"],
};

export function normalizeFpsSource(value: unknown): FpsSourceChoice {
  return value === "rtss" || value === "presentmon" ? value : "auto";
}

const choices = new WeakMap<object, FpsSourceChoice>();

/** Attach a widget's choice to the flat data object the widget reads. */
export function setFpsSourceForData(data: object, value: unknown): void {
  const choice = normalizeFpsSource(value);
  if (choice === "auto") choices.delete(data);
  else choices.set(data, choice);
}

/** The choice attached to a flat data object (`auto` when the widget has none). */
export const fpsSourceForData = (data: object): FpsSourceChoice => choices.get(data) ?? "auto";
