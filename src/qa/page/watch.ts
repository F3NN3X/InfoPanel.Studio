import { useCallback, useEffect, useRef, useState } from "react";
import { diffStates, frameState, type FrameState, type ProofDiff } from "@/qa/capture/proof";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import type { Frame } from "@/qa/engine";
import { storeKey, type FoundStore } from "./store";

/**
 * Watch mode (4.7), dev only: when Vite reloads a widget's files, the shown frames of that widget are read before and after and what changed
 * is told: findings new and gone, and the boxes, fonts and colours of the named parts (the proof's diff, src/qa/capture/proof.ts). The page
 * keeps the state before in `sessionStorage`, so a reload that draws the page anew still has it.
 */

/** What changed on a widget's shown frames since Vite last reloaded its files: the page's `qa_findings` returns it as `changedSinceReload`. */
export interface Reloaded {
  widget: string;
  /** The files Vite reloaded, by name (`cards.tsx`). */
  files: string[];
  /** When the reload's result was read (ms). */
  at: number;
  /** One line: "CodingAgents reloaded (cards.tsx): 1 finding gone · value: font … · no new findings". */
  summary: string;
  gone: string[];
  added: string[];
  changes: string[];
  /** Frames with no state from before the reload. */
  unread?: string[];
}

const FOLDERS = new Map(Object.entries(WIDGET_FILES).map(([widget, { folder }]) => [folder, widget]));
const STORE_KEY = "qa-watch";

/** The widgets whose folder `paths` (a Vite update's, `/src/widgets/coding-agents/cards.tsx`) are in, each with its files' names. */
export function widgetsOf(paths: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const path of paths) {
    const [, folder, file] = /\/src\/widgets\/([^/]+)\/(.+)$/.exec(path.replaceAll("\\", "/")) ?? [];
    const widget = folder && FOLDERS.get(folder);
    if (widget) out.set(widget, [...new Set([...(out.get(widget) ?? []), file])]);
  }
  return out;
}

/** The one line that tells a reload's diff: nothing changed, or the proof's summary (findings gone, parts changed, findings new). */
export function reloadLine(widget: string, files: readonly string[], diff: Pick<ProofDiff, "summary" | "gone" | "added" | "changes" | "unread">): string {
  const same = !diff.gone.length && !diff.added.length && !diff.changes.length && !diff.unread?.length;
  return `${widget} reloaded (${files.join(", ")}): ${same ? "no change in findings, boxes or styles" : diff.summary}`;
}

/** What changed from `before` to `after` (the frames of one widget): its diff and the line that tells it. */
export function reloadedOf(widget: string, files: readonly string[], before: readonly FrameState[], after: readonly FrameState[], at: number): Reloaded {
  const diff = diffStates(
    after.map((a) => before.find((b) => b.frameKey === a.frameKey)),
    after
  );
  return { widget, files: [...files], at, summary: reloadLine(widget, files, diff), gone: diff.gone, added: diff.added, changes: diff.changes, ...(diff.unread ? { unread: diff.unread } : {}) };
}

interface Pending {
  files: string[];
  before: FrameState[];
  /** The widget's frames were dropped and are checked again (or the page drew anew): the result is read once they are all checked. */
  ready: boolean;
  /** The revision the redraw is under (`vite:afterUpdate`); none: the page reloaded. */
  rev?: string;
}

const most = 12;

const kept = (): Record<string, Pending> => {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "{}") as Record<string, Pending>;
  } catch {
    return {};
  }
};

const keep = (pending: ReadonlyMap<string, Pending>) => {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(pending)));
  } catch {
    // storage full: a reload then tells nothing
  }
};

interface WatchPage {
  /** The frames drawn now. */
  frames: readonly Frame[];
  store: FoundStore;
  /** The revisions the page gives widgets after a hot update (merged into the checks' revisions, so those widgets' frames are checked again). */
  revisions: ReadonlyMap<string, string>;
  revise: (widgets: readonly string[], rev: string) => void;
  /** An embedded page (a Compare column) watches nothing and keeps nothing in the session. */
  off?: boolean;
}

/**
 * Watch mode: `before(paths)` (Vite is about to reload them) keeps the state of the shown frames of each widget they belong to; `after`
 * (a hot update was applied) gives those widgets a new revision, so their frames are checked again (`revisions`); once every frame has its
 * result the diff is `reloaded`. A full reload keeps the state in `sessionStorage` and reads the result when the page has checked the frames.
 */
export function useWatch(page: WatchPage) {
  const now = useRef(page);
  now.current = page;
  const pending = useRef(new Map<string, Pending>(page.off ? [] : Object.entries(kept()).map(([w, p]) => [w, { ...p, ready: true }])));
  const [reloaded, setReloaded] = useState<Reloaded>();
  const reloadedNow = useRef(reloaded);
  reloadedNow.current = reloaded;

  const stateOf = (widget: string): FrameState[] => {
    const { frames, store } = now.current;
    return frames
      .filter((f) => f.widget === widget && !f.placeholder)
      .slice(0, most)
      .flatMap((f) => frameState(f.key, store.get().get(storeKey(f))?.findings.map((x) => x.id) ?? []) ?? []);
  };
  /** Reads the result of each widget whose frames are all checked again. */
  const read = useCallback(() => {
    const { frames, store } = now.current;
    const was = pending.current.size;
    for (const [widget, p] of pending.current) {
      if (!p.ready) continue;
      const shown = frames.filter((f) => f.widget === widget && !f.placeholder && !f.below);
      if (!shown.length) {
        // the page has frames, and none of this widget's: the reload is of one that is not shown
        if (frames.length) pending.current.delete(widget);
        continue;
      }
      if (!shown.every((f) => store.get().has(storeKey(f)))) continue;
      const after = stateOf(widget);
      if (after.length < shown.length) continue;
      pending.current.delete(widget);
      setReloaded(reloadedOf(widget, p.files, p.before, after, Date.now()));
    }
    if (pending.current.size !== was) keep(pending.current);
  }, []);

  const before = useCallback((paths: readonly string[]) => {
    if (now.current.off) return;
    const shown = new Set(now.current.frames.filter((f) => !f.placeholder).map((f) => f.widget));
    for (const [widget, files] of widgetsOf(paths)) if (shown.has(widget)) pending.current.set(widget, { files, before: stateOf(widget), ready: false });
    keep(pending.current);
  }, []);
  const after = useCallback((paths: readonly string[]) => {
    if (now.current.off) return;
    const rev = String(Date.now());
    const hit = [...widgetsOf(paths).keys()].filter((w) => pending.current.get(w)?.rev === undefined && pending.current.has(w));
    if (!hit.length) return;
    // the module has been applied; its components draw again a moment later, then the frames are checked again under a new revision
    setTimeout(() => {
      for (const w of hit) {
        const p = pending.current.get(w);
        if (p) pending.current.set(w, { ...p, rev });
      }
      now.current.revise(hit, rev);
    }, 120);
  }, []);

  // the frames were dropped under the new revision (a layout effect of the checks ran before this): from here a complete store is the result
  useEffect(() => {
    for (const [widget, p] of pending.current) if (p.rev !== undefined && page.revisions.get(widget) === p.rev) pending.current.set(widget, { ...p, ready: true });
    read();
  }, [page.revisions]);
  useEffect(() => now.current.store.subscribe(read), [page.store]);
  useEffect(read, [page.frames]);

  // Vite's events: dev only (`import.meta.hot` is none in a build)
  useEffect(() => {
    const hot = import.meta.hot;
    if (!hot || now.current.off) return;
    const paths = (p: { updates?: { path: string }[]; path?: string }) => [...(p.updates?.map((u) => u.path) ?? []), ...(p.path ? [p.path] : [])];
    const onBefore = (p: Parameters<typeof paths>[0]) => before(paths(p));
    const onAfter = (p: Parameters<typeof paths>[0]) => after(paths(p));
    hot.on("vite:beforeUpdate", onBefore);
    hot.on("vite:beforeFullReload", onBefore);
    hot.on("vite:afterUpdate", onAfter);
    return () => {
      hot.off("vite:beforeUpdate", onBefore);
      hot.off("vite:beforeFullReload", onBefore);
      hot.off("vite:afterUpdate", onAfter);
    };
  }, [before, after]);

  return { reloaded, reloadedNow, before, after };
}
