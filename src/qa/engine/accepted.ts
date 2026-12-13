import { FINDING_EDGES_MAX, FINDING_STR_MAX, type AcceptedNote, type NoteEdit, type WidgetNotes } from "./notes-file.ts";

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

/** The edit that accepts `f` ("known, fine here"): an `accept:<id>` entry in its widget's notes, with `reason` as its text and enough of the finding to tell later whether it has changed. */
export function acceptEdit(f: AcceptableFinding & { widget: string; frameKey: string; evidence?: string }, reason: string): NoteEdit {
  const cut = (text: string) => text.slice(0, FINDING_STR_MAX);
  const finding = {
    kind: f.kind,
    frameKey: cut(f.frameKey),
    ...(f.evidence ? { evidence: cut(f.evidence) } : {}),
    ...(f.edges?.length ? { edges: f.edges.slice(0, FINDING_EDGES_MAX).map(cut) } : {}),
    ...(f.amounts && Object.keys(f.amounts).length ? { amounts: Object.fromEntries(Object.entries(f.amounts).filter((e): e is [string, number] => typeof e[1] === "number")) } : {}),
    ...(f.dx !== undefined ? { dx: f.dx } : {}),
    ...(f.dy !== undefined ? { dy: f.dy } : {}),
  };
  return { module: f.widget, key: `accept:${f.id}`, note: { text: reason, status: "accepted", finding } };
}

/** The edit that takes `f`'s acceptance back. */
export const reopenEdit = (f: Pick<AcceptableFinding, "id"> & { widget: string }): NoteEdit => ({ module: f.widget, key: `accept:${f.id}`, note: null });
