import { groupFindings, type Finding, type FindingKind } from "@/qa/engine";

/** What Free has checked at one size this session: its causes (the engine's grouping, which is the same cause at any size), by their key. */
export interface FreeSample {
  key: string;
  w: number;
  h: number;
  causes: ReadonlyMap<string, { title: string; kind: FindingKind }>;
}

/** The most sizes kept: the oldest go first. */
export const FREE_SAMPLES_MAX = 40;

/** The causes among findings (the owner's notes are none: they are not what a size breaks). */
export const causesOf = (findings: readonly Finding[]): FreeSample["causes"] => new Map(groupFindings(findings.filter((f) => f.kind !== "note")).map((g) => [g.key, { title: g.finding.title, kind: g.finding.kind }]));

/** A checked free frame as a sample. */
export const sampleOf = (frame: { key: string; px: { w: number; h: number } }, findings: readonly Finding[]): FreeSample => ({ key: frame.key, w: Math.round(frame.px.w), h: Math.round(frame.px.h), causes: causesOf(findings) });

/** The samples after `add` (each size once, a repeat dropped), at most `FREE_SAMPLES_MAX`. */
export const withSamples = (was: readonly FreeSample[], add: readonly FreeSample[]): readonly FreeSample[] => {
  const seen = new Set(was.map((s) => s.key));
  const fresh = add.filter((s) => !seen.has(s.key));
  return fresh.length ? [...was, ...fresh].slice(-FREE_SAMPLES_MAX) : was;
};

/** How the findings at the size drawn differ from the size checked before it. */
export interface FreeDiff {
  /** The size compared with, as "640×300"; unset: there is none yet. */
  from?: string;
  /** The causes here that were not there. */
  fresh: ReadonlySet<string>;
  /** The causes there that are gone here. */
  gone: readonly { key: string; title: string; kind: FindingKind }[];
}

/** The size checked just before `current` (the last sample that is not it) against the causes at `current`. */
export function freeDiff(samples: readonly FreeSample[], current: string, now: FreeSample["causes"]): FreeDiff {
  const before = [...samples].reverse().find((s) => s.key !== current);
  if (!before) return { fresh: new Set(), gone: [] };
  return { from: `${before.w}×${before.h}`, fresh: new Set([...now.keys()].filter((k) => !before.causes.has(k))), gone: [...before.causes].filter(([k]) => !now.has(k)).map(([key, c]) => ({ key, ...c })) };
}

/** One kind of finding and where it was seen: the widest and the tallest size it was seen at, among the sizes checked. */
export interface BreakLine {
  kind: FindingKind;
  widest: number;
  tallest: number;
  /** How many of the sizes checked had it. */
  at: number;
}

/** Where each kind of finding turns up, from the sizes checked only (no sweep): the widest and the tallest at which it was seen. */
export function breaksOf(samples: readonly FreeSample[]): BreakLine[] {
  const by = new Map<FindingKind, BreakLine>();
  for (const s of samples) {
    for (const kind of new Set([...s.causes.values()].map((c) => c.kind))) {
      const was = by.get(kind);
      by.set(kind, was ? { kind, widest: Math.max(was.widest, s.w), tallest: Math.max(was.tallest, s.h), at: was.at + 1 } : { kind, widest: s.w, tallest: s.h, at: 1 });
    }
  }
  return [...by.values()];
}
