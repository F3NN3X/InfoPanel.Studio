/**
 * The Widget QA engine: plan a canvas's frames on a Panel, check them, and read what was found as one list of findings. The `?qa`
 * page, the CLI and CI tools and the agent tools all call this, so they all get the same results. No React here.
 */

/** Panel: the screen checked on (size, grid, gap, padding); its cell px; the URL form `<w>x<h>/<cols>x<rows>[/<gap>,<padding>]`. */
export { cellPx, DEFAULT_PANEL, formatPanel, MIN_CELL_PX, PANEL_PRESETS, panelOf, parseCells, parsePanel, parseSize, parseSpacing, presetPanel, samePanel, type Panel, type PanelPreset } from "./panel";

/** Frames: what a canvas (sizes, screen, free, surfaces) draws, each with a stable key, span, px and whether it is under its minimum. */
export { CANVASES, DEFAULT_SPANS, parseFree, parseSpans, fitOf, MIN_LINE_PX, planFrames, planFree, planScreen, planSizes, planSizesBy, planSizesFor, planSurfaces, SIZE_TARGETS, spanOf, spanSize, type Canvas, type Fit, type Frame, type Plan, type PlanInput, type ScreenSize, type SizesRule, type WidgetRef } from "./frames";

/** Surfaces: the app's own surfaces the surfaces canvas draws. */
export { SURFACES, SURFACES_ID, type Surface } from "./surfaces";

/** Screens: the layouts a screen canvas offers and a layout built at a size and grid. */
export { askOf, buildScreen, SCREEN_LAYOUTS, screenPage, screenZones, type ScreenAsk, type ScreenBuild, type ScreenLayout, type ScreenZone } from "./screens";

/** Findings: one typed list of overflow, theme flags, bleeds, empty states and the owner's notes, with ids stable across runs. */
export { bleedFindings, emptyFindings, FINDING_KINDS, findingId, flagFindings, issueFindings, lookFindings, noteFindings, noteKeyOf, plainFinding, SEVERITIES, summarize, unsettledFindings, type Finding, type FindingElement, type FindingKind, type Severity, type Summary } from "./findings";

/** Looks: the four aesthetic reads (truncated, tiny, wasted, stacked), run only when asked. */
export { readLooks, STUB_CHARS, TINY_PX, TINY_UNIT_PX, WASTED_ALLOWED, WASTED_EXTENT, type LookKind, type LookRead } from "./looks";

/** Checks: `(box, ctx) => Finding[]` on a settled frame's zone box. */
export { adoptionCheck, bleedCheck, DEFAULT_CHECKS, elementOf, emptyCheck, prepareAll, probeCheck, runChecks, type Check, type CheckContext, type RawReads, type RunScope } from "./checks";

/** The runner: settle, batch, check, cache and tell; Check all as a cancellable background job. */
export { CHECK_ALL_AT_ONCE, createRunner, type Job, type Mounted, type Queued, type Runner, type RunnerEvent, type RunnerOptions } from "./runner";
export { BATCH_MS, createBatcher, FONTS_MS, MOTION_MS, motionQuiet, pageSettled, SETTLE_MS, type Batcher, type Prepare } from "./settle";

/** The cache: results by frame, cell px, Look, data and build, in a bounded LRU. */
export { CACHE_MAX, cacheKey, createCache, type Cache, type CacheScope } from "./cache";

/** The owner's notes file (`notes.json`): its shape, a note's text, status and where it was seen (`noteWhere`, the one rule for `at`), and an import's merge. */
export { freeNoteKey, importEdits, isAcceptKey, noteAt, noteFrameOf, noteStatus, noteText, noteExtras, noteWhere, TWEAK_PROPERTIES, writtenNote, type Note, type NoteEdit, type NotesFile, type NotesImport, type NoteStatus, type NoteTweak, type SeenOn, type TweakChange, type TweakProperty, type WidgetNotes } from "./notes-file";

/** What a list says of a widget: its dot (red only for an unaccepted issue at a checked size), its counts, the "most findings first" order, and which findings the notes accept. */
export { listStatus, mostFirst, statusCounts, withAccepted, type ListStatus, type StatusCounts } from "./status";
export { acceptEdit, acceptedFor, reopenEdit, type AcceptableFinding } from "./accepted";

/** One finding per cause: the same kind, element and edge across sizes as one group. */
export { groupFindings, type FindingGroup } from "./groups";

/** The `?qa` URL. */
export { DEFAULT_QA_URL, formatQaUrl, parseQaUrl, QA_DATA, type QaData, type QaUrl } from "./url";

/** The theme check's options, for a `RunScope`'s `adoption`. */
export { lookColours, TEXT_CONTRAST, type CheckOptions } from "./adoption";

// the probe's own limits
export { OVERFLOW_TOLERANCE_PX, OVERLAP_MIN_AREA_PX2, STACKED_BELOW_PX, TEXT_SLIVER_PX } from "./thresholds";
