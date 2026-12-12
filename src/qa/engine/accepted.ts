import type { AcceptedNote, WidgetNotes } from "./notes-file.ts";

/** A finding as `acceptedFor` reads it: its id and the parts that say whether it is the one that was accepted. */
export interface AcceptableFinding {
  id: string;
  kind: string;
  edges?: readonly string[];
  dx?: number;
  dy?: number;
}

const sameEdges = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && [...a].sort().every((e, i) => e === [...b].sort()[i]);

/**
 * The entry that accepts `f` in its widget's `notes`, only when its kind, edge(s) and amount equal the stored ones: a finding that
 * has changed since (another edge, another amount) is new again and comes back `undefined`.
 */
export function acceptedFor(notes: WidgetNotes, f: AcceptableFinding): AcceptedNote | undefined {
  const entry = Object.hasOwn(notes, `accept:${f.id}`) ? notes[`accept:${f.id}`] : undefined;
  if (!entry || typeof entry === "string" || entry.status !== "accepted") return undefined;
  const { finding } = entry;
  return finding.kind === f.kind && sameEdges(finding.edges, f.edges) && finding.dx === f.dx && finding.dy === f.dy ? entry : undefined;
}
