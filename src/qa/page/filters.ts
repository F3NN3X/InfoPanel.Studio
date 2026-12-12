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
