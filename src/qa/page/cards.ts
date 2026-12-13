import { groupFindings, type Finding, type FindingGroup as Cause } from "@/qa/engine";
import type { FindingGroup } from "./design/fixtures";
import { findingFrame } from "./labels";

/** What each cause (the engine's `groupFindings`) draws as a card, with the engine's group behind it (its members are what Accept writes). */
export interface Cards {
  items: FindingGroup[];
  causes: ReadonlyMap<string, Cause>;
}

/**
 * The findings but the owner's notes, one card per cause: the worst member's title, the element by part name (a part-less finding: its widget)
 * with its DOM path, the sizes it is at (each says whether it is accepted there), and Accepted once every size is.
 */
export function cardsOf(findings: readonly Finding[], labels: ReadonlyMap<string, string>): Cards {
  const causes = new Map<string, Cause>();
  const items = groupFindings(findings.filter((f) => f.kind !== "note")).map((g): FindingGroup => {
    const f = g.finding;
    causes.set(f.id, g);
    const accepted = g.members.filter((m) => m.accepted);
    return {
      id: f.id,
      widget: f.widget,
      severity: f.severity,
      kind: f.kind,
      title: f.title,
      ...(f.detail ? { detail: f.detail } : {}),
      part: { name: f.part ? `${f.widget} › ${f.part}` : f.widget, domPath: f.evidence ?? "", named: !f.unnamed },
      frames: g.frameKeys.map((key) => ({ key, label: findingFrame(key, labels), accepted: g.members.filter((m) => m.frameKey === key).every((m) => m.accepted) })),
      ...(accepted.length === g.members.length ? { accepted: { reason: accepted.find((m) => m.reason)?.reason ?? "" } } : {}),
    };
  });
  return { items, causes };
}
