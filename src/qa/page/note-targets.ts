import { freeNoteKey, isAcceptKey, noteAt, noteFrameOf, noteKeyOf, noteStatus, noteText, SURFACES_ID, type Frame, type NotesFile, type Plan, type QaUrl, type SeenOn, type WidgetNotes } from "@/qa/engine";

/**
 * What a note is written on: a widget's frame, filed under its span (`2x1`; zones and free frames alike; a surface under `view:surface-<id>`),
 * or the widget (`*`); another note on a frame that holds one goes under its next `~<n>` (`2x1~2`, `anotherTarget`).
 */
export interface NoteTarget {
  widget: string;
  key: string;
  /** How the page names it: "2x1", "NowPlaying · 3x2", "the widget". */
  label: string;
  /** The frame it is written from, whose `at` it takes (`writtenNote`); unset: a finding's card or the widget alone, which keep the note's own. */
  frame?: Frame;
}

export const spanKey = (f: Pick<Frame, "span">): string => `${f.span.cols}x${f.span.rows}`;

/** A note on a frame (its first, which `n` writes or edits), under the frame's label (`frameLabels`). */
export const frameTarget = (frame: Frame, label: string): NoteTarget => ({ widget: frame.widget, key: noteKeyOf(frame), label, frame });

/** A note on the widget as a whole; `frame`, when one is selected, still says where it was seen. */
export const widgetTarget = (widget: string, frame?: Frame): NoteTarget => ({ widget, key: "*", label: "the widget", ...(frame && frame.widget === widget ? { frame } : {}) });

/** Another note beside the one `target` holds in `held` (the widget's notes), under the next `~<n>`; none held there: none (write that one). */
export const anotherTarget = (target: NoteTarget, held: Readonly<WidgetNotes> | undefined): NoteTarget | undefined =>
  held && Object.hasOwn(held, target.key) ? { ...target, key: freeNoteKey(held, target.key) } : undefined;

/** Where a frame is seen, for its note's `at`: its canvas, px and Panel, and on a screen the layout's name, page and own grid. */
export function seenOn(frame: Frame, plan: Plan | undefined, layoutName: string): SeenOn {
  const { width, height, cols, rows } = frame.panel;
  const screen = frame.canvas === "screen" && plan?.screen ? { name: layoutName, page: plan.screen.page, grid: plan.screen.grid } : undefined;
  return { canvas: frame.canvas, px: frame.px, panel: { width, height, cols, rows }, ...(screen ? { screen } : {}) };
}

/** One note in the All widgets list. */
export interface NoteRow {
  widget: string;
  key: string;
  text: string;
  at?: string;
}

/** Every open note (an accepted finding is none), widget by widget, and how many are fixed (what Clear fixed removes). */
export function allNotes(notes: Readonly<NotesFile>): { open: NoteRow[]; fixed: number } {
  const all = Object.entries(notes).flatMap(([widget, byKey]) => Object.entries(byKey).filter(([key]) => !isAcceptKey(key)).map(([key, n]) => ({ widget, key, n })));
  const open = all.filter(({ n }) => noteStatus(n) === "open").map(({ widget, key, n }): NoteRow => ({ widget, key, text: noteText(n), ...(noteAt(n) ? { at: noteAt(n) } : {}) }));
  return { open, fixed: all.length - open.length };
}

/**
 * The frame a selection names: a frame's own key, or for a surface a note's (`AppSurfaces@view:surface-toast`, as a note row or a Claude
 * proposal names it, whose frame key also carries its span); a selection no frame has stays as it was.
 */
export const resolveSel = (sel: string, frames: readonly Pick<Frame, "key" | "widget" | "span" | "surface">[]): string =>
  frames.find((f) => f.key === sel)?.key ?? frames.find((f) => f.surface && `${f.widget}@${noteKeyOf(f)}` === sel)?.key ?? sel;

/** Where a row of All widgets goes: its widget on Sizes (a screen has no one widget), its frame selected (the widget's own: none). */
export const noteRowPatch = (row: Pick<NoteRow, "widget" | "key">, canvas: QaUrl["canvas"]): Partial<QaUrl> => {
  const frame = noteFrameOf(row.key);
  return { w: row.widget, ...(canvas === "screen" && row.widget !== SURFACES_ID ? { canvas: "sizes" as const } : {}), sel: frame === "*" ? "" : `${row.widget}@${frame}` };
};
