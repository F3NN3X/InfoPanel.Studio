import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Finding, FindingKind } from "@/qa/engine";
import type { Proposal } from "./channel";
import { ProposalBar } from "./AgentChannel";
import { chipCounts, inChip, type Chip, type ListStatus } from "./filters";
import type { FindingGroup } from "./design/fixtures";
import { FindingGroupCard } from "./FindingGroupCard";
import { findingFrame } from "./labels";
import { AllNotes, NoteActions } from "./Notes";
import type { NoteRow } from "./note-targets";
import { StatusShape } from "./StatusShape";

/** The chips, Looks (the reads of how a frame looks: shown here, never in the list's dots) and Accepted: the findings marked "known, fine here", which the others leave out so they can be reviewed apart. */
type View = Chip | "looks" | "accepted";
const ORDER: readonly View[] = ["all", "issues", "flags", "looks", "notes", "accepted"];
const CHIP_NAME: Readonly<Record<View, string>> = { all: "All", issues: "Issues", flags: "Flags", looks: "Looks", notes: "Notes", accepted: "Accepted" };
const CHIP_TIP: Readonly<Record<View, string>> = { all: "Everything found here", issues: "Overflow, clipping, overlaps and bleeds", flags: "Theme flags and empty states", looks: "How it looks, not whether it breaks: cut text, tiny text, wasted space, stacked text", notes: "The owner's notes (notes.json)", accepted: "Findings marked known, fine here, with their reasons" };
const CHIP_SHAPE: Readonly<Partial<Record<View, ListStatus>>> = { issues: "error", flags: "warn", notes: "note" };
export const KIND_NAME: Readonly<Record<FindingKind, string>> = { overflow: "Issue", bleed: "Bleed", flag: "Theme flag", empty: "Empty state", note: "Note", unsettled: "Read unsettled", truncated: "Cut text", tiny: "Tiny text", wasted: "Wasted space", stacked: "Stacked text" };
/** A finding's severity as the shape it wears. */
const SHAPE: Readonly<Record<Finding["severity"], ListStatus>> = { error: "error", warn: "warn", info: "note" };

/** What the list does with notes: each card's actions, the one being edited in place, and the All widgets list. */
export interface NoteHandlers {
  readOnly: boolean;
  /** The store has not answered yet: the actions wait. */
  loading: boolean;
  /** The note being edited, and its composer, drawn in its card. */
  editing?: { id: string; composer: ReactNode };
  /** What a note holds besides its text (its anchor, markup and pictures), drawn under its card's button; unset or none: nothing. */
  detail?: (f: Finding) => ReactNode;
  onEdit: (f: Finding) => void;
  onToggle: (f: Finding) => void;
  onDelete: (f: Finding) => void;
  /** Every open note across widgets, and how many are fixed. */
  all: { open: readonly NoteRow[]; fixed: number };
  onPick: (row: NoteRow) => void;
  onClearFixed: () => void;
  /** The agent's proposal to mark a note fixed, shown on its card with Confirm and Reject, and whether its note changed since. */
  proposal: (f: Finding) => { proposal: Proposal; stale: boolean } | undefined;
  /** Confirm waits: the notes are not the ones the server keeps (read-only). */
  confirmOff: boolean;
  onProposal: (p: Proposal, action: "confirm" | "reject") => void;
}

/** One finding for one cause (the engine's grouping; the design states' fixture on its widget) and what the owner does with each. */
export interface GroupHandlers {
  items: readonly FindingGroup[];
  /** The cards are every finding but the notes (the engine's): the list leaves those out; unset: they are extra, over the list. */
  covers?: boolean;
  selectedFrame: string;
  onSelectFrame: (key: string) => void;
  onAccept: (g: FindingGroup, reason: string) => void;
  onReopen: (g: FindingGroup) => void;
}

/** What a cause's card does with the page: it is the selected finding (its element boxed on its frame), a note on its frame, Send to agent. */
export interface CauseHandlers {
  selected: string;
  onSelect: (g: FindingGroup) => void;
  onNote: (g: FindingGroup) => void;
  onSend: () => void;
}

/** One finding that is not a cause's card (a note, a looks read, an empty state): a card of its own that selects its frame. */
function FindingRow({ f, labels, selected, onSelect }: { f: Finding; labels: ReadonlyMap<string, string>; selected: boolean; onSelect: (f: Finding) => void }) {
  return (
    <button
      type="button"
      data-qa2-finding={f.id}
      aria-pressed={selected}
      onClick={() => onSelect(f)}
      className={cn("flex w-full flex-col gap-1 rounded-ui-lg border bg-ui-panel p-3 text-left", selected ? "border-ui-accent" : f.kind === "note" ? "border-transparent hover:border-ui-hover-edge" : "border-ui-subtle hover:border-ui-hover-edge", f.status === "fixed" && "opacity-60")}
    >
      <span className="flex items-center gap-1.5 text-micro text-ui-2">
        <StatusShape status={SHAPE[f.severity]} />
        <b className="font-medium text-ui-1">{KIND_NAME[f.kind]}</b>
        <span className="font-ui-mono text-ui-3">· {findingFrame(f.frameKey, labels).replace("x", "×")}</span>
        {f.status === "fixed" && <span className="ml-auto text-micro font-normal text-ui-3">fixed</span>}
      </span>
      <span className="text-body font-medium leading-snug text-ui-1">{f.title}</span>
      {f.detail && <span className="text-micro leading-snug text-ui-3">{f.detail}</span>}
      {f.evidence && f.kind !== "note" && <span className="break-all rounded-ui-md border border-ui-subtle bg-ui-app px-2 py-1.5 font-ui-mono text-nano text-ui-3">{f.evidence}</span>}
      {f.at && <span className="font-ui-mono text-nano text-ui-3">seen at {f.at}</span>}
    </button>
  );
}

/** A note's card or any other finding's: the owner's note with its actions, extras and the agent's proposal; being edited, its composer. */
export function FindingItem({ f, labels, selected, onSelect, notes }: { f: Finding; labels: ReadonlyMap<string, string>; selected: string; onSelect: (f: Finding) => void; notes: NoteHandlers }) {
  if (notes.editing?.id === f.id) return <div className="rounded-ui-lg border border-ui-subtle bg-ui-panel p-2">{notes.editing.composer}</div>;
  const proposal = f.kind === "note" && f.status !== "fixed" ? notes.proposal(f) : undefined;
  return (
    <div className={cn(f.kind === "note" && "rounded-ui-lg border border-ui-subtle bg-ui-panel")}>
      <FindingRow f={f} labels={labels} selected={selected === f.id} onSelect={onSelect} />
      {f.kind === "note" && notes.detail?.(f)}
      {f.kind === "note" && <NoteActions fixed={f.status === "fixed"} readOnly={notes.readOnly} disabled={notes.loading} onEdit={() => notes.onEdit(f)} onToggle={() => notes.onToggle(f)} onDelete={() => notes.onDelete(f)} />}
      {proposal && <ProposalBar proposal={proposal.proposal} readOnly={notes.confirmOff} stale={proposal.stale} onConfirm={() => notes.onProposal(proposal.proposal, "confirm")} onReject={() => notes.onProposal(proposal.proposal, "reject")} />}
    </div>
  );
}

interface FindingsProps {
  /** What the list is about: "this widget" or "this page". */
  scope: string;
  findings: readonly Finding[];
  /** The looks reads of the frames drawn (`lookFindings`): the Looks chip lists them; they are in no other count. */
  looks: readonly Finding[];
  /** Each drawn frame's label (`frameLabels`). */
  labels: ReadonlyMap<string, string>;
  selected: string;
  onSelect: (f: Finding) => void;
  notes: NoteHandlers;
  /** One card per cause, above the list; unset: none. */
  groups?: GroupHandlers;
  cause: CauseHandlers;
  /** The chip the list opens on. */
  startChip?: View;
}

/**
 * The Findings tab: the findings of the scope shown (Sizes and Free: the widget; Screen: the page), filtered by chip, each a card: its kind
 * and span, what is wrong, the element, where it was seen and what to do. A click on a card makes it the selected finding; Looks lists the
 * reads of how a frame looks (display only).
 */
export function Findings({ scope, findings, looks, labels, selected, onSelect, notes, groups, cause, startChip = "all" }: FindingsProps) {
  const [chip, setChip] = useState<View>(startChip);
  const [everywhere, setEverywhere] = useState(false);
  // the cards stand for the findings that are not notes: those are left out of the list, so a cause is one card and counts once
  const plain = groups?.covers ? findings.filter((f) => f.kind === "note") : findings;
  const base = chipCounts(plain);
  const open = (groups?.items ?? []).filter((g) => !g.accepted);
  // a card is under the chip its kind is (the fixtures name none: by severity)
  const under = (g: FindingGroup, c: Chip) => (g.kind ? inChip({ kind: g.kind }, c) : c === "all" || (c === "issues" && g.severity === "error") || (c === "flags" && g.severity === "warn"));
  const counts: Record<View, number> = { ...base, looks: looks.length, all: base.all + open.length, issues: base.issues + open.filter((g) => under(g, "issues")).length, flags: base.flags + open.filter((g) => under(g, "flags")).length, accepted: (groups?.items ?? []).length - open.length };
  const views = ORDER.filter((c) => c !== "accepted" || groups);
  const cards = (groups?.items ?? []).filter((g) => (chip === "accepted" || chip === "looks" ? chip === "accepted" && !!g.accepted : !g.accepted && under(g, chip as Chip)));
  const all = chip === "notes" && everywhere;
  const shown = chip === "accepted" ? [] : chip === "looks" ? looks : plain.filter((f) => inChip(f, chip));
  return (
    <section aria-label="Findings" className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
      <header className="flex items-baseline justify-between gap-2">
        <h2 className="text-caption text-ui-2">
          <span data-qa2-count={findings.length} className="font-ui-mono font-medium text-ui-1">{counts.all}</span> findings
        </h2>
        <span className="text-micro text-ui-3">{groups && !groups.covers ? `${scope} · grouped: fixture` : scope}</span>
      </header>
      <div role="radiogroup" aria-label="Show" className="flex flex-wrap gap-1">
        {views.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={chip === c} title={CHIP_TIP[c]} data-qa2-chip={c} onClick={() => setChip(c)} className={cn("flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-micro", chip === c ? "border-ui-strong bg-ui-active font-medium text-ui-1" : "border-ui-subtle text-ui-3 hover:text-ui-1")}>
            {CHIP_SHAPE[c] && <StatusShape status={CHIP_SHAPE[c]!} />}
            <span>{CHIP_NAME[c]}</span> <span className="font-ui-mono">{counts[c]}</span>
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
      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1">
        {groups &&
          cards.map((g) => (
            <li key={g.id}>
              <FindingGroupCard group={g} kind={g.kind ? KIND_NAME[g.kind] : g.severity === "error" ? "Issue" : "Theme flag"} selectedFrame={groups.selectedFrame} selected={cause.selected === g.id} onSelect={cause.onSelect} onSelectFrame={groups.onSelectFrame} onNote={cause.onNote} onSend={cause.onSend} onAccept={groups.onAccept} onReopen={groups.onReopen} />
            </li>
          ))}
        {shown.map((f) => (
          <li key={f.id}>
            <FindingItem f={f} labels={labels} selected={selected} onSelect={onSelect} notes={notes} />
          </li>
        ))}
        {!shown.length && !cards.length && <li className="px-1 text-caption text-ui-3">{chip === "accepted" ? "Nothing accepted here." : chip === "looks" ? "No looks reads here: cut, tiny, wasted or stacked text shows up when it is found." : findings.length ? "Nothing of this kind." : "Nothing found yet: checks run on the frames shown."}</li>}
      </ul>
      )}
    </section>
  );
}
