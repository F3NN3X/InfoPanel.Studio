import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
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
  /** Starts Check all (or joins the one running), `onProgress` told as it goes; true once every frame was checked, false when it was cancelled. */
  checkAll: (frames: readonly Frame[], mount: (frame: Frame) => Promise<Mounted>, onProgress?: (done: number, total: number) => void) => Promise<boolean>;
  cancel: () => void;
}

/**
 * The engine's runner for one scope (`key`: the Panel, Look, data and the theme check's colours), what it found, and Check all. Nothing
 * is checked until `ready` (the worn Look has loaded), so no result is read against a Look half worn. A widget whose revision changes
 * (`revisions`, the scope's `revision` reads them) is forgotten, and its frames, which draw again, are checked again; the rest stand.
 */
export function usePageChecks(scope: RunScope, key: string, ready: boolean, revisions: ReadonlyMap<string, string> = new Map()): PageChecks {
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
  // before the frames' own effects ask for their checks again (a layout effect runs first), so a cached answer is not dropped after it lands
  const revised = useRef(revisions);
  useLayoutEffect(() => {
    const was = revised.current;
    revised.current = revisions;
    const changed = new Set([...was.keys(), ...revisions.keys()].filter((id) => was.get(id) !== revisions.get(id)));
    if (changed.size) store.drop((f) => changed.has(f.widget));
  }, [revisions]);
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
  const checkAll = (frames: readonly Frame[], mount: (frame: Frame) => Promise<Mounted>, onProgress?: (done: number, total: number) => void) => {
    const stop = onProgress && runner.subscribe((e) => e.type === "progress" && onProgress(e.done, e.total));
    return slot.start(runner, () => runner.checkAll(frames, mount), frames.filter((f) => !f.below && !f.placeholder).length).finally(() => stop?.());
  };
  return { store, onBox, seed, job: slot.state(runner), checkAll, cancel: slot.cancel };
}
