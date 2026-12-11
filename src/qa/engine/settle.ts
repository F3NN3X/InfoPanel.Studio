/** How long a frame's widget gets to measure and lay itself out before its checks read it. */
export const SETTLE_MS = 1500;

/**
 * Frames that settle together are checked together: each check reads layout and style (the probe, the theme check), and a frame's
 * result writes state (its badges, the summary). One at a time, each read had the browser lay out and restyle the whole page again
 * after the write before. Queued, the frames settled in the same 100 ms are read in one task, after `prepare` (the theme check's
 * palettes, read for them all at once), and whatever draws what they found does it once after it.
 */
export const BATCH_MS = 100;

/** What is read for a batch of boxes before their checks run; its returned function runs after them. */
export type Prepare = (boxes: HTMLElement[]) => () => void;

export interface Batcher {
  /** Queues `check` for the next batch (`box` read when it runs); the returned function takes it out again. */
  whenSettled(box: () => HTMLElement | null, check: () => void): () => void;
}

/** A queue that runs every check queued within `BATCH_MS` of the first in one task, after `prepare()` (read when the batch runs). */
export function createBatcher(prepare: () => Prepare | undefined = () => undefined): Batcher {
  const due: { box: () => HTMLElement | null; check: () => void }[] = [];
  let batch: ReturnType<typeof setTimeout> | undefined;
  return {
    whenSettled(box, check) {
      const entry = { box, check };
      due.push(entry);
      if (batch === undefined)
        batch = setTimeout(() => {
          batch = undefined;
          const now = due.splice(0);
          const done = prepare()?.(now.flatMap((e) => e.box() ?? []));
          // one check that throws leaves the rest of its batch to run; the first error is thrown after them
          const errors: unknown[] = [];
          try {
            for (const e of now) {
              try {
                e.check();
              } catch (error) {
                errors.push(error);
              }
            }
          } finally {
            done?.();
          }
          if (errors.length) throw errors[0];
        }, BATCH_MS);
      return () => {
        const at = due.indexOf(entry);
        if (at >= 0) due.splice(at, 1);
      };
    },
  };
}

/** How many 250 ms samples `pageSettled` takes at most: 30 s. */
const PAGE_SAMPLES = 120;

/**
 * Waits for the page to settle: the element count and the number of fetched files (a lazy chunk, a pack's parts) unchanged over 0.75 s
 * of samples. Lazy chunks and ResizeObserver re-renders land at load-dependent times, so a fixed wait let a slow run read a half-built
 * frame (ledger L50, L60). Text is left out: the demo streams keep changing it and would never settle. Bounded at 30 s; a cap that is
 * reached is logged and returned as false.
 */
export async function pageSettled(): Promise<boolean> {
  await document.fonts.ready;
  // The default buffer holds 250 entries; past that the count would stop growing and a late chunk would not keep the page unsettled (L70).
  performance.setResourceTimingBufferSize(5000);
  let last = -1;
  let still = 0;
  for (let i = 0; i < PAGE_SAMPLES && still < 3; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const now = document.body.getElementsByTagName("*").length + performance.getEntriesByType("resource").length / 1e4;
    still = now === last ? still + 1 : 0;
    last = now;
  }
  if (still < 3) console.warn(`the page did not settle within ${(PAGE_SAMPLES * 250) / 1000} s`);
  return still >= 3;
}
