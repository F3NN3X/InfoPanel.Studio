/**
 * The probe's own limits, named so Widget QA's Settings can show them (read-only): the page, `tools/qa/report.mjs` and the baselines
 * all run this engine, so they read the same values. No imports: the probe reads them.
 */

/** An element may cross its zone by this many px before it counts as overflow (a bleed uses it too). */
export const OVERFLOW_TOLERANCE_PX = 1;
/** Two text boxes meeting by no more than this many px² are not an overlap. */
export const OVERLAP_MIN_AREA_PX2 = 2;
/** Text boxes that meet by less than this (px, either way) do not overlap: a line's content area pokes a pixel past its line box. */
export const TEXT_SLIVER_PX = 1.5;
/** A card shorter than this (px) is a low strip: two or more text lines in it read as stacked (`lowStrip`, src/widgets/core/layout.ts). */
export const STACKED_BELOW_PX = 56;
