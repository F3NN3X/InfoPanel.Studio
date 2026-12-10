import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Finding, FindingKind } from "@/qa/engine";
import { CHIPS, chipCounts, inChip, type Chip } from "./filters";
import { findingFrame } from "./labels";
import { SEVERITY_DOT } from "./tone";

const CHIP_NAME: Readonly<Record<Chip, string>> = { all: "All", issues: "Issues", flags: "Flags", notes: "Notes" };
const CHIP_TIP: Readonly<Record<Chip, string>> = { all: "Everything found here", issues: "Overflow, clipping, overlaps and bleeds", flags: "Theme flags and empty states", notes: "The owner's notes (notes.json)" };
const KIND_NAME: Readonly<Record<FindingKind, string>> = { overflow: "Issue", bleed: "Bleed", flag: "Theme flag", empty: "Empty state", note: "Note" };


interface FindingsProps {
  /** What the list is about: "this widget" or "this page". */
  scope: string;
  findings: readonly Finding[];
  /** Each drawn frame's label (`frameLabels`). */
  labels: ReadonlyMap<string, string>;
  selected: string;
  onSelect: (f: Finding) => void;
}

/**
 * The findings of the scope shown (Sizes and Free: the widget; Screen: the page), filtered by chip, each a card: what, where, the detail
 * and element, where it was seen. A click selects its frame.
 */
export function Findings({ scope, findings, labels, selected, onSelect }: FindingsProps) {
  const [chip, setChip] = useState<Chip>("all");
  const counts = chipCounts(findings);
  const shown = findings.filter((f) => inChip(f, chip));
  return (
    <section aria-label="Findings" className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <header className="flex items-baseline justify-between gap-2">
        <h2 className="text-caption font-semibold text-ui-1">
          Findings · <span data-qa2-count={findings.length}>{findings.length}</span>
        </h2>
        <span className="text-micro text-ui-3">{scope}</span>
      </header>
      <div role="radiogroup" aria-label="Show" className="flex flex-wrap gap-1">
        {CHIPS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={chip === c} title={CHIP_TIP[c]} data-qa2-chip={c} onClick={() => setChip(c)} className={cn("rounded-full border px-2 py-0.5 text-micro", chip === c ? "border-ui-strong bg-ui-active font-medium text-ui-1" : "border-ui-subtle text-ui-3 hover:text-ui-1")}>
            {CHIP_NAME[c]} {counts[c]}
          </button>
        ))}
      </div>
      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1">
        {shown.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              data-qa2-finding={f.id}
              aria-pressed={selected === f.id}
              onClick={() => onSelect(f)}
              className={cn("flex w-full flex-col gap-0.5 rounded-ui-md border bg-ui-panel p-2 text-left", selected === f.id ? "border-ui-accent" : "border-ui-subtle hover:border-ui-hover-edge", f.status === "fixed" && "opacity-60")}
            >
              <span className="flex items-center gap-1.5 text-caption font-medium text-ui-1">
                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", SEVERITY_DOT[f.severity])} />
                {KIND_NAME[f.kind]} · <span className="font-normal text-ui-2">{findingFrame(f.frameKey, labels)}</span>
                {f.status === "fixed" && <span className="ml-auto text-micro font-normal text-ui-3">fixed</span>}
              </span>
              <span className="text-caption text-ui-2">{f.title}</span>
              {f.detail && <span className="text-micro text-ui-3">{f.detail}</span>}
              {f.evidence && f.kind !== "note" && <span className="break-all font-ui-mono text-nano text-ui-3">{f.evidence}</span>}
              {f.at && <span className="font-ui-mono text-nano text-ui-3">seen at {f.at}</span>}
            </button>
          </li>
        ))}
        {!shown.length && <li className="px-1 text-caption text-ui-3">{findings.length ? "Nothing of this kind." : "Nothing found yet: checks run on the frames shown."}</li>}
      </ul>
    </section>
  );
}
