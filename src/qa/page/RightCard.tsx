import { useState } from "react";
import { Crosshair, Eye, X } from "lucide-react";
import { Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { noteExtras } from "@/qa/engine/notes-file";
import { useConnected } from "./AgentChannel";
import { AgentTab } from "./AgentTab";
import { Findings, FindingItem, type Everything, type FindingsScope, type NoteHandlers } from "./Findings";
import { Inspector } from "./Inspector";
import { NoteDetail } from "./NoteImages";
import { AllNotes, NoteBar } from "./Notes";
import { frameTarget, noteRowPatch, type NoteRow } from "./note-targets";
import { TweakPanel } from "./TweakPanel";
import type { QaPage } from "./use-qa-page";
import { SURFACES_ID, type Finding, type QaUrl } from "@/qa/engine";

export type RightTab = "findings" | "inspect" | "notes" | "agent";

/** The frame the card is about, as its header says it: `Frame 2×4` and its px. */
function FrameHeader(q: QaPage) {
  const f = q.selectedFrame;
  return (
    <header data-qa2-frame-header="" className="flex h-11 shrink-0 items-center gap-2 border-b border-ui-subtle px-3">
      {f ? (
        <>
          <h2 className="flex min-w-0 items-baseline gap-2 text-body text-ui-2">
            {q.url.canvas === "screen" ? "Zone" : "Frame"}
            <b className="truncate font-semibold text-ui-1">{q.url.canvas === "screen" ? `${f.widget} ${f.span.cols}×${f.span.rows}` : `${f.span.cols}×${f.span.rows}`}</b>
            <span className="shrink-0 font-ui-mono text-micro text-ui-3">{`${Math.round(f.px.w)}×${Math.round(f.px.h)}`}</span>
          </h2>
          <span className="flex-1" />
          <button type="button" aria-label="Show the frame" title="Scroll the frame into view" onClick={() => document.querySelector(`[data-qa2-frame="${CSS.escape(f.key)}"]`)?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" })} className={ICON}>
            <Eye aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <button type="button" aria-label="Pick an element in this frame" title="Pick an element in a frame (p)" onClick={() => q.setPicking(true)} className={ICON}>
            <Crosshair aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <button type="button" aria-label="Clear the selection" title="Clear the selection (Esc)" onClick={() => q.set({ sel: "" })} className={ICON}>
            <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </>
      ) : (
        <h2 className="text-body text-ui-3">No frame selected</h2>
      )}
    </header>
  );
}
const ICON = "inline-flex h-7 w-7 items-center justify-center rounded-ui-md text-ui-3 hover:bg-ui-hover hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent";

/** The Notes tab: Note on the frame (Another note…, the widget), the composer with markup and images, the note cards and All widgets. Its shell stays drawn while another tab shows, so a note being written is kept. */
function NotesTab(q: QaPage & { notes: NoteHandlers }) {
  const [everywhere, setEverywhere] = useState(false);
  const active = q.tab === "notes";
  const list = q.findings.filter((f) => f.kind === "note");
  return (
    <section aria-label="Notes" data-qa2-notes={q.notesKind} className={cn("min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3", active ? "flex" : "hidden")}>
      <header className="flex items-baseline justify-between gap-2">
        <h2 className="text-body font-semibold text-ui-1">
          Notes · <span className="font-ui-mono font-normal text-ui-2">{list.length}</span>
        </h2>
        {active && (
          <button type="button" aria-pressed={everywhere} data-qa2-all-notes={everywhere ? "on" : "off"} title="Every open note, on every widget" onClick={() => setEverywhere((on) => !on)} className={cn("rounded-full border px-2 py-0.5 text-micro", everywhere ? "border-ui-strong bg-ui-active font-medium text-ui-1" : "border-ui-subtle text-ui-3 hover:text-ui-1")}>
            All widgets {q.openNotes.length}
          </button>
        )}
      </header>
      {q.composing && !q.composing.card ? q.composer(q.composing) : <NoteBar frame={q.targets.frame} another={q.another} widget={q.targets.widget} disabled={q.loadingNotes} onNote={(target) => q.setComposing({ target })} />}
      {active &&
        (everywhere ? (
          <AllNotes rows={q.notes.all.open} fixed={q.notes.all.fixed} readOnly={q.readOnly} onPick={q.notes.onPick} onClearFixed={q.notes.onClearFixed} />
        ) : (
          <ul className="-mx-1 flex flex-col gap-2 px-1">
            {q.designed?.notes}
            {list.map((f) => (
              <li key={f.id}>
                <FindingItem f={f} labels={q.labels} selected={q.url.sel} onSelect={(n: Finding) => q.set({ sel: n.id })} notes={q.notes} />
              </li>
            ))}
            {!list.length && !q.designed && <li className="text-caption text-ui-3">No notes here yet. Select a frame and press n, or use Note on the canvas.</li>}
          </ul>
        ))}
    </section>
  );
}

/** The slim the agent status at the card's foot: connected or idle, and the proposals waiting; it opens the agent tab. */
function AgentFoot({ q }: { q: QaPage }) {
  const connected = useConnected(q.agent.lastCall);
  const n = q.agent.proposals.length;
  return (
    <button type="button" data-qa2-agent-foot={connected ? "connected" : "idle"} onClick={() => q.setTab("agent")} className="flex h-9 shrink-0 items-center gap-2 border-t border-ui-subtle px-3 text-left text-micro text-ui-2 hover:bg-ui-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-accent">
      <span aria-hidden className={cn("h-2 w-2 rounded-full", connected ? "bg-ui-ok" : "bg-ui-active")} />
      <span className="text-ui-1">{connected ? "Agent connected" : "Agent idle"}</span>
      {n > 0 && <span className="ml-auto text-ui-warn-text">{n === 1 ? "1 proposal waits" : `${n} proposals wait`}</span>}
    </button>
  );
}

/**
 * The right card: the selected frame's header, the tabs Findings · Inspect · Notes · Agent (counts in mono), the open tab, the notices and
 * The agent's status at the foot. Actions open the tab they belong to (a note: Notes, Pick: Inspect, a proposal: Agent).
 */
export function RightCard(q: QaPage) {
  const [scope, setScope] = useState<FindingsScope>("widget");
  const { tab, setTab, findings, agent, real, designed, url, set, notesFile, readOnly, loadingNotes, composing, setComposing, composer, noteIn, cardTarget, openNotes, fixedNotes, proposalOf, sharesNotes, settle, commit, toggleNote } = q;
  const groupItems = designed?.groups.items ?? real.items;
  const issues = groupItems.filter((g) => !g.accepted).length + (designed ? findings.filter((f) => f.kind !== "note").length : 0);
  const noteCount = findings.filter((f) => f.kind === "note" && f.status !== "fixed").length;
  const notes: NoteHandlers = {
    readOnly,
    loading: loadingNotes,
    editing: composing?.card ? { id: composing.card, composer: composer(composing) } : undefined,
    detail: (f) => {
      const held = noteIn(notesFile, f.widget, f.evidence ?? "*");
      return held && <NoteDetail note={noteExtras(held)} />;
    },
    onEdit: (f) => setComposing({ target: cardTarget(f), card: f.id }),
    onToggle: toggleNote,
    onDelete: (f) => void commit({ module: f.widget, key: f.evidence ?? "*", note: null }, "Deleted."),
    all: { open: openNotes, fixed: fixedNotes },
    onPick: (row: NoteRow) => set(noteRowPatch(row, url.canvas)),
    proposal: proposalOf,
    confirmOff: !sharesNotes,
    onProposal: (p, action) => void settle(p, action),
    onClearFixed: () => {
      if (readOnly || window.confirm(`Remove the ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}?`)) void commit({ clear: "fixed" }, `Cleared ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}.`);
    },
  };
  const real_ = designed?.groups ?? { items: real.items, covers: true, selectedFrame: q.selected, onSelectFrame: (key: string) => set({ sel: key }), onAccept: q.acceptCause, onReopen: q.reopenCause };
  // a card chosen: its element is boxed on its frame (the one selected if the cause is there, else its first)
  const frameOf = (g: { frames: readonly { key: string }[] }) => (g.frames.some((f) => f.key === q.selected) ? q.selected : (g.frames[0]?.key ?? q.selected));
  const writeOn = (g: { frames: readonly { key: string }[] }) => {
    const frame = q.frames.find((f) => f.key === frameOf(g));
    if (!frame || q.loadingNotes) return;
    q.set({ sel: frame.key });
    q.setComposing({ target: frameTarget(frame, q.labels.get(frame.key) ?? frame.key) });
  };
  // All: every widget the page holds; a card there goes to its own widget (Accept and Reopen write that widget's notes as well)
  const everything = (): Everything => {
    const all = q.everything();
    return {
      findings: all.findings,
      labels: all.labels,
      groups: {
        items: all.cards.items,
        covers: true,
        selectedFrame: q.selected,
        onSelectFrame: (key: string) => set(frameNav(key)),
        onAccept: (g, reason) => q.acceptCause(g, reason, all.cards.causes),
        onReopen: (g) => q.reopenCause(g, all.cards.causes),
      },
    };
  };
  const frameNav = (key: string): Partial<QaUrl> => {
    const widget = key.slice(0, key.indexOf("@"));
    return { w: widget, ...(widget === SURFACES_ID ? { canvas: "surfaces" as const } : url.canvas === "screen" || url.canvas === "surfaces" ? { canvas: "sizes" as const } : {}), sel: key };
  };
  const tabs = [
    { value: "findings" as const, label: <>Findings <span className="font-ui-mono text-micro text-ui-2">{issues}</span></> },
    { value: "inspect" as const, label: "Inspect" },
    { value: "notes" as const, label: <>Notes <span className="font-ui-mono text-micro text-ui-2">{noteCount}</span></> },
    { value: "agent" as const, label: <>Agent <span className="font-ui-mono text-micro text-ui-2">{agent.proposals.length + (designed?.agentCount ?? 0)}</span></> },
  ];
  return (
    <aside data-qa2-card="" className="flex min-h-0 w-85 shrink-0 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
      <FrameHeader {...q} />
      {url.canvas === "surfaces" && (
        <p data-qa2-surfaces-note="" className="shrink-0 border-b border-ui-subtle px-3 py-1.5 text-micro text-ui-3">
          Checked once for the app, not per widget.
        </p>
      )}
      {/* a mouse click on a tab leaves the focus out of the tab list, so the page's keys (n, p, c) work at once; the arrow keys keep it */}
      <div onClick={(e) => e.detail > 0 && (e.target as HTMLElement).closest('[role="tab"]') && (document.activeElement as HTMLElement | null)?.blur()}>
        <Tabs label="Details" tabs={tabs} value={tab} onChange={setTab} className="shrink-0 gap-4 px-3" />
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col", tab !== "notes" && tab !== "agent" && "overflow-y-auto")}>
        {tab === "findings" && (
          <Findings
            screen={url.canvas === "screen"}
            scope={scope}
            onScope={setScope}
            selectedFrame={q.selected}
            zoneName={(w) => q.catalog.find((m) => m.id === w)?.title ?? w}
            everything={everything}
            findings={findings}
            looks={q.looks}
            labels={q.labels}
            selected={url.sel}
            onSelect={(f) => set({ sel: f.id })}
            groups={real_}
            cause={{ selected: q.focus || (real.items.find((g) => real.causes.get(g.id)?.members.some((m) => m.id === url.sel))?.id ?? ""), onSelect: (g) => (q.setFocus(g.id), set(scope === "all" && g.widget !== url.w && g.widget !== q.mod?.id ? frameNav(frameOf(g)) : { sel: frameOf(g) })), onNote: writeOn, onSend: () => q.setSending(true) }}
            startChip={q.design.startChip}
            free={url.canvas === "free" ? q.freeDiff : undefined}
            notes={notes}
          />
        )}
        {tab === "inspect" &&
          (q.selectedFrame ? (
            <Inspector
              frame={q.selectedFrame}
              live={q.live}
              pick={{
                active: q.picking,
                onToggle: () => q.setPicking((on) => !on),
                picked: q.pickedLive,
                tweak: q.pickedLive && (
                  <TweakPanel
                    picked={q.pickedLive}
                    tweaks={q.tweaks}
                    onSave={() => {
                      const box = q.pickedLive?.box.getAttribute("data-qa2-box");
                      const frame = q.frames.find((f) => f.key === box);
                      if (frame) void q.saveTweak(frame, q.tweaks.changes);
                    }}
                    onDiscard={() => q.recheck(q.tweaks.clear())}
                  />
                ),
              }}
            />
          ) : (
            <p className="p-3 text-caption text-ui-3">Select a frame to see its size, its settings and its files, and to pick an element in it.</p>
          ))}
        <NotesTab {...q} notes={notes} />
        {tab === "agent" && <AgentTab {...q} />}
      </div>
      {q.notesProblem && (
        <p role="alert" data-qa2-notes-problem="" className="shrink-0 border-t border-ui-subtle px-3 py-1.5 text-micro text-ui-warn-text">
          {`The app's notes could not be read, so these are the built ones, read-only: ${q.notesProblem}`}
        </p>
      )}
      {q.notice && (
        <p role="status" data-qa2-notice="" className="shrink-0 border-t border-ui-subtle px-3 py-1.5 text-micro text-ui-3">
          {q.notice}
        </p>
      )}
      <AgentFoot q={q} />
    </aside>
  );
}
