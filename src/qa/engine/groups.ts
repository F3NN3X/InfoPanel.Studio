/**
 * One finding per cause: the same widget, kind, element and edge at several sizes is one group ("9 px cut off at the bottom · 1x1, 2x1, 3x1"),
 * not one card per size. A note is its own cause, and so is anything that names no element.
 */
import type { Finding } from "./findings";
import { stablePath } from "./probe";

export interface FindingGroup {
  /** What the members share: kind, sub-kind, element and edge(s). */
  key: string;
  /** The member with the largest amount: what the group's title, part and amount say. */
  finding: Finding;
  /** Every member, in the order given; one per frame it was found in. */
  members: Finding[];
  /** The frames the members are in, in order, each once. */
  frameKeys: string[];
}

/** A finding's amount for choosing the worst of a group: its px, or an overlap's px². */
const amount = (f: Finding): number => (f.dx ?? 0) + (f.dy ?? 0);

/** The element a finding is about: its part where it is named, else its DOM path (without the `[part]` names, so naming an element does not split a cause). */
const elementOf = (f: Finding): string => (f.part && !f.unnamed ? `part:${f.part}` : `path:${stablePath(f.evidence ?? "")}`);

/** What makes two findings one cause: widget, kind, sub-kind, element (its part, else its path; a flag's element and what it sets) and edge(s). A note stands alone. */
const causeOf = (f: Finding): string =>
  f.kind === "note" || !f.evidence ? f.id : [f.widget, f.kind, f.issue ?? f.flag ?? "", elementOf(f), f.kind === "flag" ? (f.detail ?? "") : "", [...(f.edges ?? [])].sort().join(",")].join("|");

/** Findings grouped by cause, in the order each cause first appears. */
export function groupFindings(findings: readonly Finding[]): FindingGroup[] {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    const key = causeOf(f);
    const members = groups.get(key);
    if (members) members.push(f);
    else groups.set(key, [f]);
  }
  return [...groups].map(([key, members]) => ({
    key,
    finding: members.reduce((worst, f) => (amount(f) > amount(worst) ? f : worst)),
    members,
    frameKeys: [...new Set(members.map((f) => f.frameKey))],
  }));
}
