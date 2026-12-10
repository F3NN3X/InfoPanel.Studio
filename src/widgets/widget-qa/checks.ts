import { useEffect, useRef, type DependencyList } from "react";
import { BATCH_MS, createBatcher, SETTLE_MS, type Prepare } from "@/qa/engine/settle";
import { checkAdoption, type CheckOptions, type Flag } from "./adoption";
import { readFrame } from "./inspector/reads";
import { emptyState, probeElements, type Issue, type Probed } from "./probe";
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
 * A settled frame's checks: the probe (`probe.ts`) and what `extra` adds to it (a screen zone's bleeds), its empty state and, with
 * `adoption`, the theme check (`adoption.ts`). What they found goes to the top bar's summary (`tally.ts`) and, with `inspect`, to the
 * inspector's lists (`inspector/reads.ts`), outside the frames' render path.
 */
// The engine composes the same checks as `DEFAULT_CHECKS` (src/qa/engine/checks.ts); this copy goes with the old page in phase 5.
export function runChecks(id: string, box: HTMLElement, o: { adoption?: CheckOptions; inspect: boolean; extra?: (box: HTMLElement) => Probed[] }): FrameChecks {
  const probed = [...probeElements(box), ...(o.extra?.(box) ?? [])];
  const issues = probed.map((p) => p.issue);
  const empty = emptyState(box);
  const flags = o.adoption ? checkAdoption(box, o.adoption) : [];
  tallyFrame(id, issues.length, flags.length);
  if (o.inspect) readFrame(id, { probed, flags, ...(empty ? { empty } : {}) });
  return { probed, issues, empty, flags };
}
