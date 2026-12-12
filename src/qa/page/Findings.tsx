import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Finding, FindingKind } from "@/qa/engine";
import type { Proposal } from "./channel";
import { ProposalBar } from "./ClaudeChannel";
import { CHIPS, chipCounts, inChip, type Chip } from "./filters";
import { findingFrame } from "./labels";
import { AllNotes, NoteActions } from "./Notes";
import type { NoteRow } from "./note-targets";
import { SEVERITY_DOT } from "./tone";

const CHIP_NAME: Readonly<Record<Chip, string>> = { all: "All", issues: "Issues", flags: "Flags", notes: "Notes" };
const CHIP_TIP: Readonly<Record<Chip, string>> = { all: "Everything found here", issues: "Overflow, clipping, overlaps and bleeds", flags: "Theme flags and empty states", notes: "The owner's notes (notes.json)" };
const KIND_NAME: Readonly<Record<FindingKind, string>> = { overflow: "Issue", bleed: "Bleed", flag: "Theme flag", empty: "Empty state", note: "Note", unsettled: "Read unsettled", truncated: "Cut text", tiny: "Tiny text", wasted: "Wasted space", stacked: "Stacked text" };

/** What the list does with notes: each card's actions, the one being edited in place, and the All widgets list. */
export interface NoteHandlers {
  readOnly: boolean;
  /** The store has not answered yet: the actions wait. */
  loading: boolean;
  /** The note being edited, and its composer, drawn in its card. */
  editing?: { id: string; composer: ReactNode };
  onEdit: (f: Finding) => void;
  onToggle: (f: Finding) => void;
  onDelete: (f: Finding) => void;
  /** Every open note across widgets, and how many are fixed. */
  all: { open: readonly NoteRow[]; fixed: number };
  onPick: (row: NoteRow) => void;
  onClearFixed: () => void;
  /** Claude's proposal to mark a note fixed, shown on its card with Confirm and Reject, and whether its note changed since. */
  proposal: (f: Finding) => { proposal: Proposal; stale: boolean } | undefined;
  /** Confirm waits: the notes are not the app's store. */
  confirmOff: boolean;
  onProposal: (p: Proposal, action: "confirm" | "reject") => void;
}

interface FindingsProps {
  /** What the list is about: "this widget" or "this page". */
  scope: string;
  findings: readonly Finding[];
  /** Each drawn frame's label (`frameLabels`). */
  labels: ReadonlyMap<string, string>;
  selected: string;
  onSelect: (f: Finding) => void;
  notes: NoteHandlers;
}

/**
 * The findings of the scope shown (Sizes and Free: the widget; Screen: the page), filtered by chip, each a card: what, where, the detail
 * and element, where it was seen. A click selects its frame; a note's card edits it in place. Notes' All widgets lists every open note.
 */
export function Findings({ scope, findings, labels, selected, onSelect, notes }: FindingsProps) {
  const [chip, setChip] = useState<Chip>("all");
  const [everywhere, setEverywhere] = useState(false);
  const counts = chipCounts(findings);
  const shown = findings.filter((f) => inChip(f, chip));
  const all = chip === "notes" && everywhere;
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
        {chip === "notes" && (
          <button type="button" aria-pressed={everywhere} data-qa2-all-notes={everywhere ? "on" : "off"} title="Every open note, on every widget" onClick={() => setEverywhere((on) => !on)} className={cn("ml-auto rounded-full border px-2 py-0.5 text-micro", everywhere ? "border-ui-strong bg-ui-active font-medium text-ui-1" : "border-ui-subtle text-ui-3 hover:text-ui-1")}>
            All widgets {notes.all.open.length}
          </button>
        )}
      </div>
      {all ? (
        <AllNotes rows={notes.all.open} fixed={notes.all.fixed} readOnly={notes.readOnly} onPick={notes.onPick} onClearFixed={notes.onClearFixed} />
      ) : (
      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1">
        {shown.map((f) => (
          <li key={f.id} className={cn(f.kind === "note" && "rounded-ui-md border border-ui-subtle bg-ui-panel")}>
            {notes.editing?.id === f.id ? (
              <div className="p-2">{notes.editing.composer}</div>
            ) : (
            <>
            <button
              type="button"
              data-qa2-finding={f.id}
              aria-pressed={selected === f.id}
              onClick={() => onSelect(f)}
              className={cn("flex w-full flex-col gap-0.5 rounded-ui-md border bg-ui-panel p-2 text-left", selected === f.id ? "border-ui-accent" : f.kind === "note" ? "border-transparent hover:border-ui-hover-edge" : "border-ui-subtle hover:border-ui-hover-edge", f.status === "fixed" && "opacity-60")}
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
            {f.kind === "note" && <NoteActions fixed={f.status === "fixed"} readOnly={notes.readOnly} disabled={notes.loading} onEdit={() => notes.onEdit(f)} onToggle={() => notes.onToggle(f)} onDelete={() => notes.onDelete(f)} />}
            {f.kind === "note" && f.status !== "fixed" && (() => {
              const on = notes.proposal(f);
              if (!on) return null;
              const p = on.proposal;
              return <ProposalBar proposal={p} readOnly={notes.confirmOff} stale={on.stale} onConfirm={() => notes.onProposal(p, "confirm")} onReject={() => notes.onProposal(p, "reject")} />;
            })()}
            </>
            )}
          </li>
        ))}
        {!shown.length && <li className="px-1 text-caption text-ui-3">{findings.length ? "Nothing of this kind." : "Nothing found yet: checks run on the frames shown."}</li>}
      </ul>
      )}
    </section>
  );
}
