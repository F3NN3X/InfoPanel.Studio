import type { AcceptedNote, WidgetNotes } from "./notes-file.ts";

/** A finding as `acceptedFor` reads it: its id and the parts that say whether it is the one that was accepted. */
export interface AcceptableFinding {
  id: string;
  kind: string;
  edges?: readonly string[];
  amounts?: Readonly<Partial<Record<string, number>>>;
  dx?: number;
  dy?: number;
}

const sameEdges = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && [...a].sort().every((e, i) => e === [...b].sort()[i]);

/** Per-edge amounts equal: the same edges, each the same px. */
const sameAmounts = (a: Readonly<Partial<Record<string, number>>>, b: Readonly<Partial<Record<string, number>>>) => {
  const [ka, kb] = [Object.keys(a), Object.keys(b)];
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
};

/**
 * The entry that accepts `f` in its widget's `notes`, only when its kind, edge(s) and amount equal the stored ones: a finding that
 * has changed since (another edge, another amount) is new again and comes back `undefined`. An amount is per edge where both carry
 * them; an entry from before them (only `dx`, `dy`) is held to those.
 */
export function acceptedFor(notes: WidgetNotes, f: AcceptableFinding): AcceptedNote | undefined {
  const entry = Object.hasOwn(notes, `accept:${f.id}`) ? notes[`accept:${f.id}`] : undefined;
  if (!entry || typeof entry === "string" || entry.status !== "accepted") return undefined;
  const { finding } = entry;
  const sameAmount = finding.amounts && f.amounts ? sameAmounts(finding.amounts, f.amounts) : finding.dx === f.dx && finding.dy === f.dy;
  return finding.kind === f.kind && sameEdges(finding.edges, f.edges) && sameAmount ? entry : undefined;
}
