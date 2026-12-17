/**
 * The editor's state for one opened gauge (spec §6). A profile gauge writes through: each change is one
 * config change (one studio undo step; a slider drag coalesces by `key`). Anything else is a working copy
 * with its own undo stack, saved to the library on request, and kept while the page is closed.
 */
import { useEffect, useMemo, useState } from "react";
import { listLibrary } from "@/lib/library";
import { linkOf, linkedItem, type GaugeLink } from "@/lib/gauge-studio/gauge-link";
import type { StudioBridge } from "@/components/library/library-actions";
import { configGauges, sourceKey, withGauge, withGaugeName, type GaugeEntry } from "@/lib/gauge-studio/model";
import type { EditorOpen } from "@/lib/gauge-studio/open";
import { autosaves, canRedo, canUndo, editCopy, isDirty, markDrafted, markSaved, openCopy, redoCopy, renameCopy, undoCopy, type WorkingCopy } from "@/lib/gauge-studio/working-copy";
import type { VectorGauge } from "@/lib/infopanel/gauges/vector";
import { useSessionCopy } from "./use-session-copy";

type Editable = Extract<EditorOpen, { kind: "profile" | "copy" }>;

export interface GaugeEdit {
  /** The edit as it is now: what a write goes by, as it may run after a change not drawn yet, or with the page away. */
  now: () => GaugeEdit;
  name: string;
  /** Null when a profile gauge is gone from the page (deleted behind the editor). */
  gauge: VectorGauge | null;
  /** The profile gauge being edited in place. */
  entry: GaugeEntry | null;
  writeThrough: boolean;
  origin: WorkingCopy["origin"];
  /** A profile gauge: the library item Save updates (null: the first Save creates one). */
  saveTo: string | null;
  /** Where a profile gauge is linked from; null for anything else. */
  link: GaugeLink | null;
  dirty: boolean;
  /** Its library item is a draft the autosave made (P-3), not saved on purpose yet. */
  draft: boolean;
  /** The library is written without being asked: a draft being edited, or a copy with no item on its first edit. */
  autosave: boolean;
  /** Working copy only: the studio's own undo covers a profile gauge. */
  history: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean } | null;
  /** A new spec; the same `key` within half a second is one undo step. */
  commit: (next: VectorGauge, key?: string) => void;
  /** With `from`, only while it is still called that. */
  rename: (name: string, from?: string) => void;
  saved: (origin: NonNullable<WorkingCopy["origin"]>, written?: { name: string; gauge: VectorGauge }) => void;
  /** The autosave wrote `written` as the library item `origin`. */
  drafted: (origin: NonNullable<WorkingCopy["origin"]>, written: { name: string; gauge: VectorGauge }) => void;
}

/** The name of the library item a profile gauge is linked to; reloaded after each Save. */
function useLinkedName(link: GaugeLink | null, version: number): string | null {
  const [name, setName] = useState<string | null>(null);
  const key = link ? JSON.stringify(link) : null;
  useEffect(() => {
    if (!link) return;
    let live = true;
    listLibrary().then(
      (items) => live && setName(linkedItem(items, link)?.name ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is `link` by value
  }, [key, version]);
  return name;
}

export function useGaugeEdit(bridge: StudioBridge, open: Editable, editorId: number): GaugeEdit {
  const { copy, now, change } = useSessionCopy<WorkingCopy | null>(editorId, () => (open.kind === "copy" ? openCopy(open.name, open.gauge, open.origin) : null));
  const setWc = (next: (w: WorkingCopy) => WorkingCopy) => change((w) => w && next(w));
  const source = open.kind === "profile" ? open.source : null;
  const entry = useMemo(
    () => (source ? (configGauges(bridge.config).find((e) => e.key === sourceKey(source)) ?? null) : null),
    [bridge.config, source],
  );

  // A gauge on another screen or page links from where it is, not from the canvas.
  const link = source ? linkOf(entry?.on ?? bridge, source) : null;
  const [saves, setSaves] = useState(0);
  const saveTo = useLinkedName(link, saves);

  if (source) {
    const edit: GaugeEdit = {
      now: () => edit,
      name: entry?.name ?? "Gauge",
      gauge: entry?.gauge ?? null,
      entry,
      writeThrough: true,
      origin: null,
      saveTo,
      link,
      dirty: false,
      draft: false,
      autosave: false,
      history: null,
      commit: (next, key) => bridge.setConfig((c) => withGauge(c, source, next) ?? c, key ? `gauge:${sourceKey(source)}:${key}` : undefined),
      rename: (name, from) => {
        const called = (c: typeof bridge.config) => configGauges(c).find((e) => e.key === sourceKey(source))?.name;
        bridge.setConfig((c) => (from !== undefined && called(c) !== from ? c : (withGaugeName(c, source, name) ?? c)), `gauge:${sourceKey(source)}:name`);
      },
      saved: () => setSaves((n) => n + 1),
      drafted: () => {},
    };
    return edit;
  }
  const editOf = (copy: WorkingCopy): GaugeEdit => ({
    now: () => editOf(now()!),
    name: copy.name,
    gauge: copy.gauge,
    entry: null,
    writeThrough: false,
    origin: copy.origin,
    saveTo: null,
    link: null,
    dirty: isDirty(copy),
    draft: copy.draft,
    autosave: autosaves(copy),
    history: {
      undo: () => setWc(undoCopy),
      redo: () => setWc(redoCopy),
      canUndo: canUndo(copy),
      canRedo: canRedo(copy),
    },
    commit: (next, key) => setWc((w) => editCopy(w, next, key)),
    rename: (name, from) => setWc((w) => (from !== undefined && w.name !== from ? w : renameCopy(w, name))),
    saved: (origin, written) => setWc((w) => markSaved(w, origin, written)),
    drafted: (origin, written) => setWc((w) => markDrafted(w, origin, written)),
  });
  return editOf(copy!);
}
