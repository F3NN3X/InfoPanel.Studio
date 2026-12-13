import type { Capture } from "@/qa/capture";
import type { Markup } from "@/qa/capture/markup";
import { noteExtras, NOTE_IMAGES_MAX, type Note, type NoteAnchor, type NoteExtras, type NoteMarkup } from "@/qa/engine/notes-file";
import type { Finding } from "@/qa/engine";
import type { NoteRef } from "./channel";
import type { MarkupDraft } from "./MarkupOverlay";

/** What a note being written holds of V3 (4.1, 4.2, 4.4), besides its text. */
export interface NoteDraft {
  /** The anchor kept: the picked element's when it is in the frame the note is written from, else the note's own; none: the owner took it off. */
  anchor?: NoteAnchor;
  /** The frame the note is written from, and what is drawn on it. A card or the widget alone has no frame: the note's markup and before image stay as they were. */
  frameKey?: string;
  markup?: MarkupDraft;
  images: readonly string[];
}

/** The open notes among `findings` that hold an anchor, markup or pictures, as Send to Claude names them for `qa_inbox`. */
export function refsWithExtras(findings: readonly Finding[], file: Readonly<Record<string, Record<string, Note>>>): NoteRef[] {
  return findings
    .filter((f) => f.kind === "note" && f.status !== "fixed")
    .map((f) => ({ widget: f.widget, key: f.evidence ?? "*" }))
    .filter(({ widget, key }) => Object.hasOwn(file, widget) && Object.hasOwn(file[widget], key) && Object.keys(noteExtras(file[widget][key])).length > 0);
}

/** The note's markup as the file keeps it: the drawn box and arrow as one box and one arrow; none when nothing is drawn. */
export function markupOf(draft: MarkupDraft | undefined): NoteMarkup | undefined {
  if (!draft || (!draft.box && !draft.arrow)) return undefined;
  const r = (n: number) => Math.round(n * 10000) / 10000;
  const { box: b, arrow: a } = draft;
  return { ...(b ? { boxes: [{ x: r(b.x), y: r(b.y), w: r(b.w), h: r(b.h) }] } : {}), ...(a ? { arrows: [{ x1: r(a.x1), y1: r(a.y1), x2: r(a.x2), y2: r(a.y2) }] } : {}) };
}

/** A note's markup as the page draws it on `frameKey`: its first box and arrow. */
export function draftOf(markup: NoteMarkup | undefined, frameKey: string): MarkupDraft | undefined {
  const box = markup?.boxes?.[0];
  const arrow = markup?.arrows?.[0];
  return box || arrow ? { frameKey, ...(box ? { box } : {}), ...(arrow ? { arrow } : {}) } : undefined;
}

/** A note's markup in the px of the frame as drawn (`w`×`h`), for a capture. */
export const markupPx = (m: NoteMarkup, w: number, h: number): Markup => ({
  ...(m.boxes ? { boxes: m.boxes.map((b) => ({ x: b.x * w, y: b.y * h, w: b.w * w, h: b.h * h })) } : {}),
  ...(m.arrows ? { arrows: m.arrows.map((a) => ({ x1: a.x1 * w, y1: a.y1 * h, x2: a.x2 * w, y2: a.y2 * h })) } : {}),
});

/** The pictures a note's markup is kept as: the frame's size as drawn, a capture with the markup on it, and the image store. */
export interface Taking {
  size: () => { w: number; h: number } | undefined;
  capture: (markup: Markup) => Promise<Capture>;
  keep: (png: Uint8Array) => Promise<string>;
}

/**
 * The V3 fields a note is written with, and what to tell the owner. Markup drawn on the frame is captured as the note's **before** image
 * when it changed (the frame as it is now, with the markup on it); one that did not change keeps the before image it has. Where no image can
 * be taken (no capture path, the store refuses it) the note keeps the coordinates and the notice says no image was taken.
 */
export async function extrasOf(draft: NoteDraft, was: Note | undefined, taking: Taking): Promise<{ extras: NoteExtras; notice?: string }> {
  const had = was ? noteExtras(was) : {};
  const images = draft.images.slice(0, NOTE_IMAGES_MAX);
  const anchor = draft.anchor;
  if (draft.frameKey === undefined) return { extras: noteExtras({ text: "", ...(anchor ? { anchor } : {}), ...(had.markup ? { markup: had.markup } : {}), ...(images.length ? { images: [...images] } : {}), ...(had.before ? { before: had.before } : {}), ...(had.tweak ? { tweak: had.tweak } : {}) }) };
  const markup = markupOf(draft.markup);
  let before = markup && JSON.stringify(markup) === JSON.stringify(had.markup) ? had.before : undefined;
  let notice: string | undefined;
  if (markup && !before) {
    const size = taking.size();
    try {
      if (!size) throw new Error(`${draft.frameKey} is not drawn on the page now`);
      const shot = await taking.capture(markupPx(markup, size.w, size.h));
      if (!shot.ok) throw new Error(shot.why);
      before = { hash: await taking.keep(shot.png), path: shot.path };
    } catch (e) {
      notice = `No image was taken: ${(e as Error).message}. The note keeps what was drawn, as coordinates.`;
    }
  }
  return { extras: noteExtras({ text: "", ...(anchor ? { anchor } : {}), ...(markup ? { markup } : {}), ...(images.length ? { images: [...images] } : {}), ...(before ? { before } : {}), ...(had.tweak ? { tweak: had.tweak } : {}) }), ...(notice ? { notice } : {}) };
}
