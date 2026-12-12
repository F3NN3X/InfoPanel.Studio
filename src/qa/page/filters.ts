import { noteFindings, SEVERITIES, withAccepted, type Finding, type FindingKind, type Frame, type NotesFile } from "@/qa/engine";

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

export { listStatus, type ListStatus } from "@/qa/engine";

/** What each checked widget's frames found (a widget checked clean: none): what the list's dots read. */
export function byWidget(checked: Iterable<{ frame: Pick<Frame, "widget">; findings: readonly Finding[] }>): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  for (const { frame, findings } of checked) out.set(frame.widget, [...(out.get(frame.widget) ?? []), ...findings]);
  return out;
}
