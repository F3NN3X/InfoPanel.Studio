import { parsePanel, type Finding, type Panel, type QaUrl, type Summary } from "@/qa/engine";
import type { FrameFlags } from "@/qa/engine/adoption";
import type { TripDiff } from "@/qa/look/round-trip";
import type { Overlay } from "@/qa/capture/overlay";
import type { CheckAllState } from "./relay";
import type { Reloaded } from "./watch";

/**
 * The page's URL: `?qa&w=<widget>&canvas=sizes|screen|free|surfaces&panel=<w>x<h>/<cols>x<rows>[/<gap>,<padding>]&look=&variant=&data=fixtures|stress|live
 * &layout=&page=&spans=&free=<w>x<h>&sel=` (the engine's `parseQaUrl`), then the test levers the specs and tools pin a run with, read once
 * as it loads and kept on every change (`url-state.ts`, `parseLevers`): `module=a,b` lists only those widgets (a widget package's id
 * too), `settings=<json>` and `surface=<name>` go over every Sizes and Free frame's demo settings, `below=1` draws the sizes under a
 * widget's minimum as placeholders.
 */

/** A change asked of the page from outside: a Panel may come as its URL text (`1920x550/12x12`). */
export type QaSet = Partial<Omit<QaUrl, "panel">> & { panel?: Panel | string };

/** A frame drawn now: its key (`<widget>@2x1`, `<widget>@zone:<id>`, `<widget>@free:<w>x<h>`, `AppSurfaces@surface:<surface id>:<span>`: the app's own surfaces are the one entry "App surfaces", `w=AppSurfaces`, which is `canvas=surfaces`), span, px and the view its card draws. */
export interface Qa2Frame {
  key: string;
  widget: string;
  /** `<cols>x<rows>`. */
  span: string;
  view?: string;
  px: { w: number; h: number };
  /** Its check is in the store (`findings()` holds what it found), read as it is now, not as the figure's attribute shows it. */
  checked: boolean;
}

/**
 * One of a widget's views (a widget with two or more): its id and name, the span it is drawn at (its default size, never under its
 * minimum) and the settings that pick it. Draw it with `?qa&w=<widget>&spans=<span>&settings=<settings as JSON>`.
 */
export interface Qa2View {
  id: string;
  name: string;
  /** `<cols>x<rows>`. */
  span: string;
  settings: Record<string, unknown>;
}

/** Check all's run as it is now, without the counts (`findings()` holds them). */
export type Qa2Progress = Omit<CheckAllState, "summary">;

/** The theme check on the frames drawn now: each frame (`<widget> <span>`, `<widget> zone:<id>`, `AppSurfaces surface:<surface id>:<span>`) with its flags, and the report as text. */
export interface Qa2Adoption {
  look: string;
  report: FrameFlags[];
  /** The frames asked for that have no box on the page yet, so were not read (call `ready()` first). */
  skipped: string[];
  text: string;
}

/** A switch round trip: from the Look worn, via another, back; what stayed against the fresh page (`round-trip.ts`). */
export interface Qa2Trip {
  from: string;
  via: string;
  diff: TripDiff;
}

/**
 * The page's hooks for tests, the CLI and the agent (`window.__qa2`); `_docs/plans/widget-qa-v2/phase5-api-map.md` maps the old page's
 * `__qa*` globals onto it.
 */
export interface Qa2 {
  /** The URL's state, with the Panel it draws on. */
  state(): QaUrl & { panel: Panel };
  /** A change, as a control makes it (another `data` loads the page again), drawn before it returns: `ready()` then waits on it. */
  set(change: QaSet): void;
  /** Resolves once the Panel and the Look have loaded and every frame drawn now has settled and been checked: true; false after `ms` (30 s). */
  ready(ms?: number): Promise<boolean>;
  /** The frames drawn now, none under its minimum and no screen placeholder. */
  frames(): Qa2Frame[];
  /** A listed widget's views (`widget`; unset: the one on the stage), none for a widget with one view or none. */
  views(widget?: string): Qa2View[];
  /** Every finding the page holds: each checked frame's and the notes on them; `detail` adds each overflow's, bleed's and flag's element. `looks` adds the four looks reads (truncated, tiny, wasted, stacked) of the frames drawn now, read as they are: `ready()` first. */
  findings(opts?: { detail?: boolean; looks?: boolean }): Finding[];
  /** Check all: every listed widget at its sizes, `onProgress` told as each frame is done; resolves to the counts of every finding held. */
  checkAll(onProgress?: (done: number, total: number) => void): Promise<Summary>;
  /** Check all's progress, for a caller that cannot pass `onProgress` (a tool polling the page). */
  progress(): Qa2Progress;
  /**
   * The theme check on the frames drawn now under the worn Look (none worn: contrast only); `only`: the frames whose name starts with it.
   * It does not wait: `ready()` first.
   */
  adoption(only?: string): Qa2Adoption;
  /** From the Look worn now (load the page with it, so it is a fresh load), wear `look` and come back; what stayed. */
  roundTrip(look: string, variant?: string): Promise<Qa2Trip>;
  /**
   * Watch mode (4.7), the calls Vite's hot-reload events make (`vite:beforeUpdate`, `vite:afterUpdate`), so a test can reload without Vite: `before`
   * keeps the state of the shown frames of the widgets `paths` (`/src/widgets/<folder>/<file>`) belong to; `after` has them checked again;
   * `reloaded` is what changed once they have been, or none.
   */
  watch: { before(paths: string[]): void; after(paths: string[]): void; reloaded(): Reloaded | undefined };
  /**
   * Draws a frame's tweaks as another page has them (`overlay`, src/qa/capture/overlay.ts), for a picture of this copy of the page (the dev
   * server's capture, shot-dev.ts); why not, if it cannot. They stay until the frame draws again.
   */
  tweak(frameKey: string, overlay: Overlay): string | undefined;
}

declare global {
  interface Window {
    __qa2?: Qa2;
  }
}

/** A change from outside as a patch: a Panel text that does not read is left out. */
export function patchOf(change: QaSet): Partial<QaUrl> {
  const { panel, ...rest } = change;
  const read = typeof panel === "string" ? parsePanel(panel) : panel;
  return read ? { ...rest, panel: read } : rest;
}
