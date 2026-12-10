import { noteAt, noteStatus, noteText, type Frame, type NotesFile, type Plan, type QaUrl, type SeenOn } from "@/qa/engine";

/** What a note is written on: a widget's frame, filed under its span (`2x1`; zones and free frames alike), or the widget (`*`). */
export interface NoteTarget {
  widget: string;
  key: string;
  /** How the page names it: "2x1", "NowPlaying · 3x2", "the widget". */
  label: string;
  /** The frame it is written from, whose `at` it takes (`writtenNote`); unset: a finding's card or the widget alone, which keep the note's own. */
  frame?: Frame;
}

export const spanKey = (f: Pick<Frame, "span">): string => `${f.span.cols}x${f.span.rows}`;

/** A note on a frame, under the frame's label (`frameLabels`). */
export const frameTarget = (frame: Frame, label: string): NoteTarget => ({ widget: frame.widget, key: spanKey(frame), label, frame });

/** A note on the widget as a whole; `frame`, when one is selected, still says where it was seen. */
export const widgetTarget = (widget: string, frame?: Frame): NoteTarget => ({ widget, key: "*", label: "the widget", ...(frame && frame.widget === widget ? { frame } : {}) });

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

/** Every open note, widget by widget, and how many are fixed (what Clear fixed removes). */
export function allNotes(notes: Readonly<NotesFile>): { open: NoteRow[]; fixed: number } {
  const all = Object.entries(notes).flatMap(([widget, byKey]) => Object.entries(byKey).map(([key, n]) => ({ widget, key, n })));
  const open = all.filter(({ n }) => noteStatus(n) === "open").map(({ widget, key, n }): NoteRow => ({ widget, key, text: noteText(n), ...(noteAt(n) ? { at: noteAt(n) } : {}) }));
  return { open, fixed: all.length - open.length };
}

/** Where a row of All widgets goes: its widget on Sizes (a screen has no one widget), its frame selected (the widget's own: none). */
export const noteRowPatch = (row: Pick<NoteRow, "widget" | "key">, canvas: QaUrl["canvas"]): Partial<QaUrl> => ({ w: row.widget, ...(canvas === "screen" ? { canvas: "sizes" as const } : {}), sel: row.key === "*" ? "" : `${row.widget}@${row.key}` });
