/**
 * What a list says of a widget: the dot (3.4 of the Widget QA v3 brief) and the order. Red only for an issue (overflow or bleed) that is
 * not accepted, at a checked size; amber for a theme flag and for the looks kinds (truncated, tiny, wasted, stacked); the accent for an
 * open note. An accepted finding ("known, fine here") counts toward none of them.
 */
import { acceptedFor } from "./accepted";
import type { Finding, FindingKind } from "./findings";
import { isAcceptKey, noteStatus, type NotesFile, type WidgetNotes } from "./notes-file";

/** A widget's dot in the list: an error first, then a warning, an open note, a frame read before it settled (not clean: it is read again when drawn again), checked and clean, or not checked yet. */
export type ListStatus = "error" | "warn" | "note" | "unsettled" | "ok" | "unchecked";

/** The kinds that make a dot red, and the ones that make it amber. */
const RED: readonly FindingKind[] = ["overflow", "bleed"];
const AMBER: readonly FindingKind[] = ["flag", "truncated", "tiny", "wasted", "stacked"];

/** Each finding marked Accepted where its widget's notes hold an `accept:` entry for it as it is now (same kind, edge(s) and amount); one that has changed since is new again. */
export function withAccepted(findings: readonly Finding[], notes: Readonly<NotesFile>): Finding[] {
  return findings.map((f) => {
    const own = f.kind === "note" ? undefined : notes[f.widget];
    const entry = own && acceptedFor(own, f);
    return entry ? { ...f, accepted: true, ...(entry.text ? { reason: entry.text } : {}) } : f;
  });
}

/** What still counts: not fixed, not accepted (here or in the widget's notes), and in a frame that was checked (`skip`: the frames that were not). */
function counting(found: readonly Finding[] | undefined, notes: WidgetNotes | undefined, skip?: ReadonlySet<string>): Finding[] {
  return (found ?? []).filter((f) => f.status !== "fixed" && !f.accepted && !skip?.has(f.frameKey) && !(notes && f.kind !== "note" && acceptedFor(notes, f)));
}

const openNotes = (notes: WidgetNotes | undefined): number => Object.entries(notes ?? {}).filter(([key, n]) => !isAcceptKey(key) && noteStatus(n) === "open").length;

export function listStatus(found: readonly Finding[] | undefined, notes: WidgetNotes | undefined, skip?: ReadonlySet<string>): ListStatus {
  const live = counting(found, notes, skip);
  if (live.some((f) => RED.includes(f.kind))) return "error";
  if (live.some((f) => AMBER.includes(f.kind))) return "warn";
  if (openNotes(notes)) return "note";
  if (live.some((f) => f.kind === "unsettled")) return "unsettled";
  return found ? "ok" : "unchecked";
}

export interface StatusCounts {
  issues: number;
  flags: number;
  /** The looks kinds. */
  looks: number;
  notes: number;
  accepted: number;
}

/** The counts a dot's tooltip gives. */
export function statusCounts(found: readonly Finding[] | undefined, notes: WidgetNotes | undefined, skip?: ReadonlySet<string>): StatusCounts {
  const live = counting(found, notes, skip);
  const of = (kinds: readonly FindingKind[]) => live.filter((f) => kinds.includes(f.kind)).length;
  const accepted = (found ?? []).filter((f) => f.status !== "fixed" && !skip?.has(f.frameKey) && (f.accepted || (notes && f.kind !== "note" && acceptedFor(notes, f)))).length;
  return { issues: of(RED), flags: of(["flag"]), looks: of(["truncated", "tiny", "wasted", "stacked"]), notes: openNotes(notes), accepted };
}

/** Items with the most findings first (the list's "most findings first" sort); equal counts keep their order. */
export function mostFirst<T>(items: readonly T[], countOf: (item: T) => number): T[] {
  return items.map((item, i) => ({ item, i, n: countOf(item) })).sort((a, b) => b.n - a.n || a.i - b.i).map((e) => e.item);
}
