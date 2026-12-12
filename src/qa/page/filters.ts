import { isAcceptKey, noteFindings, noteStatus, SEVERITIES, type Finding, type FindingKind, type Frame, type NotesFile, type WidgetNotes } from "@/qa/engine";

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

/** A scope's findings, worst first (errors, warnings, then the rest), each family in the order its frames are drawn. */
export function scopeFindings(found: readonly Finding[], frames: readonly Pick<Frame, "key">[]): Finding[] {
  const order = new Map(frames.map((f, i) => [f.key, i]));
  const at = (f: Finding) => order.get(f.frameKey) ?? frames.length;
  return [...found].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || at(a) - at(b));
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

/**
 * A widget's dot in the list: an error first, then a warning, an open note, a frame read before it settled (not clean: it is read
 * again when drawn again), checked and clean, or not checked yet.
 */
export type ListStatus = "error" | "warn" | "note" | "unsettled" | "ok" | "unchecked";

export function listStatus(found: readonly Finding[] | undefined, notes: WidgetNotes | undefined): ListStatus {
  const open = (found ?? []).filter((f) => f.status !== "fixed");
  if (open.some((f) => f.severity === "error")) return "error";
  if (open.some((f) => f.severity === "warn")) return "warn";
  if (Object.entries(notes ?? {}).some(([key, n]) => !isAcceptKey(key) && noteStatus(n) === "open")) return "note";
  if (open.some((f) => f.kind === "unsettled")) return "unsettled";
  return found ? "ok" : "unchecked";
}

/** What each checked widget's frames found (a widget checked clean: none): what the list's dots read. */
export function byWidget(checked: Iterable<{ frame: Pick<Frame, "widget">; findings: readonly Finding[] }>): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  for (const { frame, findings } of checked) out.set(frame.widget, [...(out.get(frame.widget) ?? []), ...findings]);
  return out;
}

/** What a widget's list row counts, for its dot, its note marker and its tooltip. */
export interface StatusCounts {
  /** The widget's frames have been checked: until then there is no clean to show. */
  checked: boolean;
  /** Unaccepted issues at checked sizes: what makes the dot red. */
  issues: number;
  /** Theme flags and the looks kinds: amber. */
  flags: number;
  /** Open notes: the note marker. */
  notes: number;
  /** Accepted findings: in the tooltip, never in the dot. */
  accepted: number;
}

/**
 * A row's counts from what its checked frames found and its notes: issues are the errors still open, flags the warnings. `undefined` for
 * a widget not checked yet. Accepted is 0 until the engine's grouped findings carry it.
 */
export function countsOf(found: readonly Finding[] | undefined, notes: WidgetNotes | undefined): StatusCounts | undefined {
  const open = (found ?? []).filter((f) => f.status !== "fixed" && f.kind !== "note");
  const openNotes = Object.entries(notes ?? {}).filter(([key, n]) => !isAcceptKey(key) && noteStatus(n) === "open").length;
  if (!found && !openNotes) return undefined;
  return { checked: !!found, issues: open.filter((f) => f.severity === "error").length, flags: open.filter((f) => f.severity === "warn").length, notes: openNotes, accepted: 0 };
}

/** The dot: red for an unaccepted issue, amber for a flag, green when checked clean; a note is the marker beside it, not a dot. */
export const dotOf = (c: StatusCounts | undefined): ListStatus => (!c?.checked ? "unchecked" : c.issues ? "error" : c.flags ? "warn" : "ok");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The tooltip and the accessible name of a row's dot: "2 issues · 1 flag · 2 open notes · 1 accepted". */
export function countsText(c: StatusCounts | undefined): string {
  if (!c) return "not checked yet";
  const parts = [c.issues && plural(c.issues, "issue"), c.flags && plural(c.flags, "flag"), c.notes && `${plural(c.notes, "open note")}`, c.accepted && `${c.accepted} accepted`].filter(Boolean);
  return parts.length ? parts.join(" · ") : c.checked ? "checked clean" : "not checked yet";
}

/** How the list is ordered: by category as the catalog has it, or the widgets with the most findings first (issues, then flags, then notes). */
export type ListSort = "category" | "findings";

export const findingsWeight = (c: StatusCounts | undefined): number => (c ? c.issues * 10_000 + c.flags * 100 + c.notes : -1);
/** Most findings first: issues, then flags, then notes, compared in that order (a weighted sum lets 100 flags outrank an issue). */
export const byFindings = (a: StatusCounts | undefined, b: StatusCounts | undefined): number =>
  !a || !b ? findingsWeight(b) - findingsWeight(a) : b.issues - a.issues || b.flags - a.flags || b.notes - a.notes;

/** The sections as `sort` orders them: as given, or one untitled section of every widget, most findings first (ties by title). */
export function sortSections<M extends { id: string; title: string }>(sections: readonly { id: string; category: string; mods: M[] }[], sort: ListSort, counts: (id: string) => StatusCounts | undefined): { id: string; category: string; mods: M[] }[] {
  if (sort === "category") return [...sections];
  return [{ id: "", category: "", mods: sections.flatMap((s) => s.mods).sort((a, b) => byFindings(counts(a.id), counts(b.id)) || a.title.localeCompare(b.title)) }];
}
