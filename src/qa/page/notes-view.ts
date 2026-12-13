import { isAcceptKey, noteAt, noteStatus, noteText, SURFACES_ID, type Note, type NotesFile } from "@/qa/engine";
import type { AcceptedNote } from "@/qa/engine/notes-file";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import type { Proposal } from "./channel";

/** What the Notes screen groups by: a note is open or fixed, an accepted finding is neither. */
export type NoteState = "open" | "fixed" | "accepted";
/** Where a note is written: on a frame (a span or a view), on the widget as a whole, or on an app surface. */
export type NoteScope = "frame" | "widget" | "surface";
/** The Status filter: Agent says fixed is every note that holds a proposal. */
export type StatusFilter = NoteState | "agent";

export interface NoteItem {
  widget: string;
  key: string;
  state: NoteState;
  scope: NoteScope;
  /** The frame key it is on, for Open in QA: its own, or an accepted finding's frame. */
  place: string;
  /** The key as the card says it: `2×1`, `2×1~2`, `Whole widget`, `view:gauge`. */
  tag: string;
  /** A note's text; an accepted finding's reason. */
  text: string;
  at?: string;
  note: Note;
  /** The proposal the agent has on this note. */
  proposal?: Proposal;
}

export interface NoteFilter {
  status: StatusFilter;
  scope?: NoteScope;
  widget?: string;
  /** Words that must all be in the note's text (case does not matter); none: every note. */
  text?: string;
}

/** A span key as the page says it (`2x1~2` is `2×1~2`); a view's or the widget's stays as it is. */
export const tagOf = (key: string): string => (key === "*" ? "Whole widget" : /^\d+x\d+(~\d+)?$/.test(key) ? key.replace("x", "×") : key);

const scopeOf = (widget: string, key: string): NoteScope => (widget === SURFACES_ID ? "surface" : key === "*" ? "widget" : "frame");

/** The accepted finding's frame key as a note key: the span or view after the `@`. */
const spanOf = (frameKey: string): string => frameKey.slice(frameKey.indexOf("@") + 1);

/** Every note and accepted finding in the file, with the proposal on it; the file's order within a widget. */
export function noteItems(file: Readonly<NotesFile>, proposals: readonly Proposal[]): NoteItem[] {
  return Object.entries(file).flatMap(([widget, byKey]) =>
    Object.entries(byKey).map(([key, note]): NoteItem => {
      const accepted = isAcceptKey(key) && typeof note !== "string" && "finding" in note ? (note as AcceptedNote) : undefined;
      const place = accepted ? spanOf(accepted.finding.frameKey) : key;
      const proposal = accepted ? undefined : proposals.find((p) => p.noteKey.widget === widget && p.noteKey.span === key);
      return { widget, key, place, state: accepted ? "accepted" : noteStatus(note), scope: scopeOf(widget, place), tag: tagOf(place), text: noteText(note), ...(noteAt(note) ? { at: noteAt(note) } : {}), note, ...(proposal ? { proposal } : {}) };
    })
  );
}

const hasStatus = (i: NoteItem, status: StatusFilter): boolean => (status === "agent" ? !!i.proposal : i.state === status);

/** How many each Status row counts. */
export function statusCounts(items: readonly NoteItem[]): Record<StatusFilter, number> {
  const n = (s: StatusFilter) => items.filter((i) => hasStatus(i, s)).length;
  return { open: n("open"), fixed: n("fixed"), accepted: n("accepted"), agent: n("agent") };
}

/** The items under the filter; scope and widget are each unset for all. */
export function filterNotes(items: readonly NoteItem[], f: NoteFilter): NoteItem[] {
  const words = (f.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => hasStatus(i, f.status) && (!f.scope || i.scope === f.scope) && (!f.widget || i.widget === f.widget) && words.every((w) => i.text.toLowerCase().includes(w)));
}

/** How many items per scope and per widget, in the Status the filter has (the other two filters leave them as they are). */
export function facetCounts(items: readonly NoteItem[], status: StatusFilter): { scope: Record<NoteScope, number>; widget: Map<string, number> } {
  const inStatus = items.filter((i) => hasStatus(i, status));
  const widget = new Map<string, number>();
  for (const i of inStatus) widget.set(i.widget, (widget.get(i.widget) ?? 0) + 1);
  return { scope: { frame: inStatus.filter((i) => i.scope === "frame").length, widget: inStatus.filter((i) => i.scope === "widget").length, surface: inStatus.filter((i) => i.scope === "surface").length }, widget };
}

/** The items by widget, the widgets in the order of `titleOf`; a widget with none is left out. */
export function groupNotes(items: readonly NoteItem[], titleOf: (widget: string) => string): { widget: string; title: string; items: NoteItem[] }[] {
  const by = new Map<string, NoteItem[]>();
  for (const i of items) by.set(i.widget, [...(by.get(i.widget) ?? []), i]);
  return [...by].map(([widget, list]) => ({ widget, title: titleOf(widget), items: list })).sort((a, b) => a.title.localeCompare(b.title));
}

/** A widget's main source file as the group header names it (`src/widgets/agents/CodingAgents.tsx`); its folder when it has no component file; none for an app surface or a package. */
export function widgetPath(widget: string, files: typeof WIDGET_FILES = WIDGET_FILES): string | undefined {
  const entry = Object.hasOwn(files, widget) ? files[widget] : undefined;
  if (!entry) return undefined;
  const main = entry.files.find((f) => /^[A-Z].*\.tsx$/.test(f)) ?? entry.files.find((f) => f === "widget.ts") ?? entry.files[0];
  return `src/widgets/${entry.folder}/${main ?? ""}`.replace(/\/$/, "");
}

/** The id a note being edited on the Notes screen has as `composing.card`: no finding card has it, so the right card draws no editor for it. */
export const NOTES_SCREEN_CARD = "notes-screen:";
