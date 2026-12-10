import { useEffect, useRef, type DependencyList } from "react";
import { BATCH_MS, createBatcher, SETTLE_MS, type Prepare } from "@/qa/engine/settle";
import { DEFAULT_CHECKS, runChecks as runEngineChecks } from "@/qa/engine/checks";
import type { Frame } from "@/qa/engine/frames";
import { DEFAULT_PANEL } from "@/qa/engine/panel";
import type { CheckOptions, Flag } from "./adoption";
import { readFrame } from "./inspector/reads";
import type { Issue, Probed } from "./probe";
import { tallyFrame } from "./tally";

let prepare: Prepare | undefined;
// the page's one queue: a gallery frame and a screen zone settle into the same batches (`settle.ts`)
const batcher = createBatcher(() => prepare);

/** What the page reads for a batch of frames before their checks run (its returned function runs after them); unset: nothing. */
export function prepareChecks(fn: Prepare | undefined): void {
  prepare = fn;
}

/**
 * Calls `onSettled` with the box once its content has mounted and settled (`armed`), and again after each change of `deps`; checked in
 * a batch with every box that settles in the same 100 ms. `box` and `onSettled` are read when it fires, so a callback made anew on each
 * render never re-arms it: only `armed` and `deps` do. A gallery frame (`Frame`) and a screen view's zone (`ScreenView`) share it.
 */
export function useSettled(box: () => HTMLElement | null, armed: boolean, deps: DependencyList, onSettled?: (box: HTMLElement) => void): void {
  const read = useRef(box);
  read.current = box;
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    if (!armed) return;
    let drop: (() => void) | undefined;
    const t = setTimeout(() => {
      drop = batcher.whenSettled(
        () => read.current(),
        () => {
          const el = read.current();
          if (el) settled.current?.(el);
        }
      );
    }, SETTLE_MS - BATCH_MS);
    return () => {
      clearTimeout(t);
      drop?.();
    };
  }, [armed, ...deps]);
}

/** What one frame's checks found. */
export interface FrameChecks {
  probed: Probed[];
  issues: Issue[];
  /** The empty state it draws (`emptyState`); unset: it draws content. */
  empty?: string;
  /** The theme check's flags; none when it does not run. */
  flags: Flag[];
}

/**
 * The frame the engine's checks name in their findings, for a frame of this page (`<module>--<key>`): only its key and widget are read,
 * and only the empty state is taken from the findings; the rest is read as the checks read it (`raw`).
 */
const frameOf = (id: string, box: HTMLElement): Frame => ({
  key: id,
  widget: id.split("--")[0],
  canvas: "sizes",
  span: { cols: 1, rows: 1 },
  px: { w: box.offsetWidth, h: box.offsetHeight },
  cell: { w: 0, h: 0 },
  panel: DEFAULT_PANEL,
  below: false,
});

/** The cache axes the engine's checks take; this page keeps no cache. */
const NO_SCOPE = { look: "", variant: "", data: "", build: "" };

/**
 * A settled frame's checks, the engine's own (`DEFAULT_CHECKS`: the probe, a screen zone's bleeds, the empty state and, with `adoption`,
 * the theme check), read as they read it: the issues with their elements and the flags. What they found goes to the top bar's summary
 * (`tally.ts`) and, with `inspect`, to the inspector's lists (`inspector/reads.ts`), outside the frames' render path.
 */
export function runChecks(id: string, box: HTMLElement, o: { adoption?: CheckOptions; inspect: boolean }): FrameChecks {
  const probed: Probed[] = [];
  const flags: Flag[] = [];
  const found = runEngineChecks(DEFAULT_CHECKS, box, { ...NO_SCOPE, adoption: o.adoption, frame: frameOf(id, box), raw: { probed: (p) => void probed.push(...p), flags: (f) => void flags.push(...f) } });
  const issues = probed.map((p) => p.issue);
  const empty = found.find((f) => f.kind === "empty")?.detail;
  tallyFrame(id, issues.length, flags.length);
  if (o.inspect) readFrame(id, { probed, flags, ...(empty ? { empty } : {}) });
  return { probed, issues, empty, flags };
}
