import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { cacheKey, createCache, createRunner, type Finding, type Frame, type Mounted, type RunScope } from "@/qa/engine";
import { version } from "../../../package.json";
import type { OnBox } from "./FrameBox";
import { createFound, createJobSlot, storeKey, type FoundStore, type JobProgress } from "./store";

/** What a result was read on: a new version of the app draws anew. */
export const BUILD = version;

// one cache for the page's life: a scope it has checked before (another Look, then back) comes back at once, the list's dots too (`seed`)
const CACHE = createCache<Finding[]>();

export interface PageChecks {
  store: FoundStore;
  /** Has a drawn frame checked once it settles (`enqueue`); the frames' `onBox`. */
  onBox: OnBox;
  /** Puts what the cache already holds for these frames in the store (a scope checked before comes back without a check). */
  seed: (frames: readonly Frame[]) => void;
  /** The Check all job's progress; null: none running for this scope. */
  job: JobProgress | null;
  /** Starts Check all (or joins the one running); true once every frame was checked, false when it was cancelled. */
  checkAll: (frames: readonly Frame[], mount: (frame: Frame) => Promise<Mounted>) => Promise<boolean>;
  cancel: () => void;
}

/**
 * The engine's runner for one scope (`key`: the Panel, Look, data and the theme check's colours), what it found, and Check all. Nothing
 * is checked until `ready` (the worn Look has loaded), so no result is read against a Look half worn.
 */
export function usePageChecks(scope: RunScope, key: string, ready: boolean): PageChecks {
  const runner = useMemo(() => createRunner({ cache: CACHE, scope }), [key]);
  const store = useMemo(() => createFound(), [key]);
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [slot] = useState(() => createJobSlot(changed));
  useEffect(
    () =>
      runner.subscribe((e) => {
        if (e.type === "frame-done") store.set(e.frame, e.findings);
        else if (e.type === "progress") slot.progress(runner, e.done, e.total);
      }),
    [runner, store]
  );
  // a new scope drops the job of the one before (its progress already reads as none: `slot.state(runner)`)
  useEffect(() => () => slot.cancel(), [runner]);
  const onBox = useCallback<OnBox>(
    (frame, box) => {
      if (!ready) return undefined;
      const q = runner.enqueue(frame, box);
      return q.cancel;
    },
    [runner, ready]
  );
  const seed = (frames: readonly Frame[]) => {
    for (const f of frames) {
      const hit = CACHE.get(cacheKey(f, scope));
      if (hit && !store.get().has(storeKey(f))) store.set(f, hit);
    }
  };
  const checkAll = (frames: readonly Frame[], mount: (frame: Frame) => Promise<Mounted>) =>
    slot.start(runner, () => runner.checkAll(frames, mount), frames.filter((f) => !f.below && !f.placeholder).length);
  return { store, onBox, seed, job: slot.state(runner), checkAll, cancel: slot.cancel };
}
