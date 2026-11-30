/** Browser preference: the contextual tips were dismissed (one flag, so one dismissal hides them all). */
export const TIPS_KEY = "studio.tipDismissed";
/** The canvas's first-edit tip has a key of its own: dismissing the others does not hide it. */
export const CANVAS_TIP_KEY = "studio.canvasTipDismissed";

/** The page inspector's move and resize tip, and the Add picker's presets tip, each dismissed on its own. */
export const PAGE_TIP_KEY = "studio.pageTipDismissed";
export const ADD_TIP_KEY = "studio.addTipDismissed";
/** The inspector's changed-dot tip. */
export const DOTS_TIP_KEY = "studio.dotsTipDismissed";
/** Theme's preview tip ("Click a widget to see what it changes"). */
export const THEME_TIP_KEY = "studio.themeTipDismissed";
/** The Library's drag tip ("Drag a card onto the canvas to place a copy"). */
export const LIBRARY_TIP_KEY = "studio.libraryTipDismissed";
/** The Gauges tab's select-and-edit tip ("Select a gauge to see it here"). */
export const GAUGES_TIP_KEY = "studio.gaugesTipDismissed";
/** The recipe builder's rail tip ("Click a block to add it by the selection…"). */
export const BUILDER_TIP_KEY = "studio.builderTipDismissed";
/** The gauge editor's theme-colors tip and the frames editor's tip. */
export const GAUGE_EDIT_TIP_KEY = "studio.gaugeEditTipDismissed";
export const FRAMES_TIP_KEY = "studio.framesTipDismissed";
/** The part inspector's "Not added" tip, and the block inspector's tip. */
export const GAUGE_PART_TIP_KEY = "studio.gaugePartTipDismissed";
export const BLOCK_TIP_KEY = "studio.blockTipDismissed";

/** The Screen settings drawer's tips: the fit rows, Performance, and the closed Advanced rows. */
export const SCREEN_SIZE_TIP_KEY = "studio.screenSizeTipDismissed";
export const SCREEN_PERF_TIP_KEY = "studio.screenPerfTipDismissed";
export const SCREEN_ADVANCED_TIP_KEY = "studio.screenAdvancedTipDismissed";

type TipStorage = Pick<Storage, "getItem" | "setItem">;

/** Whether the tips (or the one under `key`) were dismissed (storage that throws counts as not dismissed). */
export function tipsDismissed(storage?: TipStorage, key = TIPS_KEY): boolean {
  try {
    return (storage ?? localStorage).getItem(key) === "1";
  } catch {
    return false;
  }
}

/** Remember the dismissal (best effort). */
export function dismissTips(storage?: TipStorage, key = TIPS_KEY): void {
  try {
    (storage ?? localStorage).setItem(key, "1");
  } catch {
    // Private mode / blocked storage: the tip just comes back next time.
  }
}

/** The tips, each shown where it applies; `?` marks where the shortcuts keycap goes. */
export const TIPS = {
  /** Beside the page's grid settings. */
  move: "Drag to move · corner to resize · Shift-click to multi-select",
  /** Under the Layers header. */
  menu: "Right-click for more · ? for shortcuts",
  /** In the Add picker's Widgets list. */
  presets: "Styles are presets inside each widget",
  /** Under the inspector's tabs. */
  dots: "A blue dot means this differs from the theme. Hover it to reset.",
  /** Over the canvas until the first edit. */
  canvas: "Click to select · drag to move · hold Space to pan",
} as const;
