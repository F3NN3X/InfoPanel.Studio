import { useEffect, useRef, type DependencyList } from "react";
import { checkAdoption, type CheckOptions, type Flag } from "./adoption";
import { readFrame } from "./inspector/reads";
import { emptyState, probeElements, type Issue, type Probed } from "./probe";
import { tallyFrame } from "./tally";

/** How long a frame's widget gets to measure and lay itself out before `onSettled` reads it. */
const SETTLE_MS = 1500;

// Frames that settle together are checked together: each check reads layout and style (the probe, the theme check), and a frame's
// result writes state (its badges, the summary). One at a time, each read had the browser lay out and restyle the whole page again
// after the write before. Queued, the frames settled in the same 100 ms are read in one task, after `prepare` (the theme check's
// palettes, read for them all at once), and React draws what they found in one render after it.
const BATCH_MS = 100;
const due: { box: () => HTMLElement | null; check: () => void }[] = [];
let batch: ReturnType<typeof setTimeout> | undefined;
let prepare: ((boxes: HTMLElement[]) => () => void) | undefined;

/** What the page reads for a batch of frames before their checks run (its returned function runs after them); unset: nothing. */
export function prepareChecks(fn: typeof prepare): void {
  prepare = fn;
}

function whenSettled(box: () => HTMLElement | null, check: () => void): () => void {
  const entry = { box, check };
  due.push(entry);
  if (batch === undefined)
    batch = setTimeout(() => {
      batch = undefined;
      const now = due.splice(0);
      const done = prepare?.(now.flatMap((e) => e.box() ?? []));
      try {
        for (const e of now) e.check();
      } finally {
        done?.();
      }
    }, BATCH_MS);
  return () => {
    const at = due.indexOf(entry);
    if (at >= 0) due.splice(at, 1);
  };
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
      drop = whenSettled(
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
 * A settled frame's checks: the probe (`probe.ts`) and what `extra` adds to it (a screen zone's bleeds), its empty state and, with
 * `adoption`, the theme check (`adoption.ts`). What they found goes to the top bar's summary (`tally.ts`) and, with `inspect`, to the
 * inspector's lists (`inspector/reads.ts`), outside the frames' render path.
 */
export function runChecks(id: string, box: HTMLElement, o: { adoption?: CheckOptions; inspect: boolean; extra?: (box: HTMLElement) => Probed[] }): FrameChecks {
  const probed = [...probeElements(box), ...(o.extra?.(box) ?? [])];
  const issues = probed.map((p) => p.issue);
  const empty = emptyState(box);
  const flags = o.adoption ? checkAdoption(box, o.adoption) : [];
  tallyFrame(id, issues.length, flags.length);
  if (o.inspect) readFrame(id, { probed, flags, ...(empty ? { empty } : {}) });
  return { probed, issues, empty, flags };
}
