import { listStatus, noteFindings, SEVERITIES, statusCounts, withAccepted, type Finding, type FindingKind, type Frame, type ListStatus, type NotesFile, type StatusCounts as EngineCounts, type WidgetNotes } from "@/qa/engine";

/** The findings list's chips: everything, or one family of finding. */
export type Chip = "all" | "issues" | "flags" | "notes";
export const CHIPS: readonly Chip[] = ["all", "issues", "flags", "notes"];

/**
 * Issues: what overflows or bleeds. Flags: the theme check's, and an empty state (the demo data's gap). Notes: the owner's. A frame read
 * before it settled (`unsettled`, info) is in none of them: All lists it.
 */
const CHIP_KINDS: Readonly<Record<Exclude<Chip, "all">, readonly FindingKind[]>> = { issues: ["overflow", "bleed"], flags: ["flag", "empty"], notes: ["note"] };

export const inChip = (f: Pick<Finding, "kind">, chip: Chip): boolean => chip === "all" || CHIP_KINDS[chip].includes(f.kind);

export const chipCounts = (findings: readonly Finding[]): Record<Chip, number> =>
  Object.fromEntries(CHIPS.map((c) => [c, findings.filter((f) => inChip(f, c)).length])) as Record<Chip, number>;

/** A scope's findings, worst first (errors, warnings, then the rest), each family in the order its frames are drawn; with `notes`, those the notes accept marked. */
export function scopeFindings(found: readonly Finding[], frames: readonly Pick<Frame, "key">[], notes?: Readonly<NotesFile>): Finding[] {
  const order = new Map(frames.map((f, i) => [f.key, i]));
  const at = (f: Finding) => order.get(f.frameKey) ?? frames.length;
  return [...(notes ? withAccepted(found, notes) : found)].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || at(a) - at(b));
}

/**
 * The owner's notes on what is shown: all of a widget's (Sizes, Free: a note for a span not drawn stands on its own key), or on a screen
 * (no `widget`) the ones for its zones' spans and each zone widget's own (`*`).
 */
export function scopeNotes(notes: Readonly<NotesFile>, frames: readonly Pick<Frame, "key" | "widget" | "span">[], widget?: string): Finding[] {
  const ids = widget ? [widget] : [...new Set(frames.map((f) => f.widget))];
  const found = noteFindings(Object.fromEntries(ids.flatMap((id) => (notes[id] ? [[id, notes[id]]] : []))), frames);
  if (widget) return found;
  const keys = new Set(frames.map((f) => f.key));
  return found.filter((f) => keys.has(f.frameKey) || f.frameKey === `${f.widget}@*`);
}

export { listStatus, type ListStatus };

/** What each checked widget's frames found (a widget checked clean: none): what the list's dots read. */
export function byWidget(checked: Iterable<{ frame: Pick<Frame, "widget">; findings: readonly Finding[] }>): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  for (const { frame, findings } of checked) out.set(frame.widget, [...(out.get(frame.widget) ?? []), ...findings]);
  return out;
}

/** What a widget's list row counts (the engine's `statusCounts`), for its dot, its note marker and its tooltip. */
export interface StatusCounts extends EngineCounts {
  /** The widget's frames have been checked: until then there is no clean to show. */
  checked: boolean;
}

/**
 * A row's counts from what its checked frames found and its notes (the engine's `statusCounts`: accepted findings and `skip`'s frames, the
 * ones not checked, count toward no dot). `undefined` for a widget not checked yet with no open note.
 */
export function countsOf(found: readonly Finding[] | undefined, notes: WidgetNotes | undefined, skip?: ReadonlySet<string>): StatusCounts | undefined {
  const counts = statusCounts(found, notes, skip);
  if (!found && !counts.notes) return undefined;
  return { checked: !!found, ...counts };
}

/** The dot: red for an unaccepted issue, amber for a flag or a looks finding, green when checked clean; a note is the marker beside it, not a dot. */
export const dotOf = (c: StatusCounts | undefined): ListStatus => (!c?.checked ? "unchecked" : c.issues ? "error" : c.flags || c.looks ? "warn" : "ok");

/** A row's mark: the counts' dot (a note is a marker, not a dot); a frame read before it settled stays its own ring. */
export const rowDot = (st: ListStatus, c: StatusCounts | undefined): ListStatus => (c && st !== "unsettled" ? dotOf(c) : st);

/** How many widgets wear each mark, how many hold an open note, and how many have been checked. */
export interface ListTally extends Record<ListStatus, number> {
  checked: number;
  total: number;
}

export function tallyOf(ids: readonly string[], status: (id: string) => ListStatus, counts?: (id: string) => StatusCounts | undefined): ListTally {
  const out: ListTally = { error: 0, warn: 0, note: 0, unsettled: 0, ok: 0, unchecked: 0, checked: 0, total: ids.length };
  for (const id of ids) {
    const c = counts?.(id);
    const dot = rowDot(status(id), c);
    out[dot]++;
    if (c && c.notes > 0) out.note++;
    if (dot !== "unchecked") out.checked++;
  }
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The tooltip and the accessible name of a row's dot: "2 issues · 1 flag · 2 open notes · 1 accepted". */
export function countsText(c: StatusCounts | undefined): string {
  if (!c) return "not checked yet";
  const parts = [c.issues && plural(c.issues, "issue"), c.flags && plural(c.flags, "flag"), c.looks && plural(c.looks, "looks finding"), c.notes && `${plural(c.notes, "open note")}`, c.accepted && `${c.accepted} accepted`].filter(Boolean);
  return parts.length ? parts.join(" · ") : c.checked ? "checked clean" : "not checked yet";
}

/** How the list is ordered: by category as the catalog has it, or the widgets with the most findings first (issues, then flags and looks, then notes). */
export type ListSort = "category" | "findings";

export const findingsWeight = (c: StatusCounts | undefined): number => (c ? c.issues * 10_000 + (c.flags + c.looks) * 100 + c.notes : -1);
/** Most findings first: issues, then flags, then notes, compared in that order (a weighted sum lets 100 flags outrank an issue). */
export const byFindings = (a: StatusCounts | undefined, b: StatusCounts | undefined): number =>
  !a || !b ? findingsWeight(b) - findingsWeight(a) : b.issues - a.issues || b.flags + b.looks - (a.flags + a.looks) || b.notes - a.notes;

/** The sections as `sort` orders them: as given, or one untitled section of every widget, most findings first (ties by title). */
export function sortSections<M extends { id: string; title: string }>(sections: readonly { id: string; category: string; mods: M[] }[], sort: ListSort, counts: (id: string) => StatusCounts | undefined): { id: string; category: string; mods: M[] }[] {
  if (sort === "category") return [...sections];
  return [{ id: "", category: "", mods: sections.flatMap((s) => s.mods).sort((a, b) => byFindings(counts(a.id), counts(b.id)) || a.title.localeCompare(b.title)) }];
}
