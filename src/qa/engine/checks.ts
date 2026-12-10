/**
 * The checks, each `(box, ctx) => Finding[]` on a settled frame's zone box: the probe (overflow, overlap, clipping), a screen zone's
 * bleeds, the empty state and, under a worn Look, the theme check. A check that reads something for a whole batch first has a
 * `prepare` (the theme check's palettes, `primePalettes`), so a batch restyles the page once, not once per frame.
 */
import { checkAdoption, primePalettes, type CheckOptions, type Flag } from "./adoption";
import type { CacheScope } from "./cache";
import { bleedFindings, emptyFindings, flagFindings, issueFindings, type Finding } from "./findings";
import type { Frame } from "./frames";
import { zoneBleeds } from "./overlap";
import { emptyState, probeElements, type Probed } from "./probe";

/** What the checks run under: the cache's axes and, with a Look worn, the theme check's colours and fonts. */
export interface RunScope extends CacheScope {
  /** Unset: no Look is worn, the theme check does not run. */
  adoption?: CheckOptions;
}

/** What the checks read before it became findings, for a caller that shows it as read: the elements an issue is about, the flags. */
export interface RawReads {
  probed?: (probed: readonly Probed[]) => void;
  flags?: (flags: readonly Flag[]) => void;
}

export interface CheckContext extends RunScope {
  frame: Frame;
  /** Told what each check read; unset: nobody asks. */
  raw?: RawReads;
}

export interface Check {
  (box: HTMLElement, ctx: CheckContext): Finding[];
  /** Reads for every box of a batch before any check runs; the returned function runs after them. */
  prepare?: (boxes: HTMLElement[], scope: RunScope) => () => void;
}

/** What overflows, overlaps or is clipped in the box (`probe.ts`). */
export const probeCheck: Check = (box, { frame, raw }) => {
  const probed = probeElements(box);
  raw?.probed?.(probed);
  return issueFindings(frame, probed.map((p) => p.issue));
};

/** A screen zone's content across its edge (`overlap.ts`); a frame outside a screen has no neighbours and finds none. */
export const bleedCheck: Check = (box, { frame, raw }) => {
  const probed = zoneBleeds(box);
  raw?.probed?.(probed);
  return bleedFindings(frame, probed.map((b) => b.issue));
};

/** The empty state the frame draws, if any. */
export const emptyCheck: Check = (box, { frame }) => emptyFindings(frame, emptyState(box));

/** The theme check (`adoption.ts`), under a worn Look only. */
export const adoptionCheck: Check = Object.assign(
  (box: HTMLElement, { frame, adoption, raw }: CheckContext) => {
    if (!adoption) return [];
    const flags = checkAdoption(box, adoption);
    raw?.flags?.(flags);
    return flagFindings(frame, flags);
  },
  {
    prepare: (boxes: HTMLElement[], { adoption }: RunScope) => (adoption && !adoption.contrastOnly ? primePalettes(boxes) : () => {}),
  }
);

export const DEFAULT_CHECKS: readonly Check[] = [probeCheck, bleedCheck, emptyCheck, adoptionCheck];

/** Every check's `prepare` for a batch, as one; its returned function undoes them all. */
export function prepareAll(checks: readonly Check[], boxes: HTMLElement[], scope: RunScope): () => void {
  const undo = checks.map((c) => c.prepare?.(boxes, scope));
  return () => {
    for (const u of undo) u?.();
  };
}

/** Every check on one box. */
export const runChecks = (checks: readonly Check[], box: HTMLElement, ctx: CheckContext): Finding[] => checks.flatMap((c) => c(box, ctx));
