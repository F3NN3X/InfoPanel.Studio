import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Box, Frame as FrameIcon, PanelsTopLeft, Bot, Trash2 } from "lucide-react";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { noteExtras } from "@/qa/engine/notes-file";
import { noteText, writtenNote } from "@/qa/engine";
import { NoteDetail } from "./NoteImages";
import { KEPT, NotesMenu, noteLabels } from "./Notes";
import { facetCounts, filterNotes, groupNotes, noteItems, NOTES_SCREEN_CARD, statusCounts, widgetPath, type NoteItem, type NoteScope, type StatusFilter } from "./notes-view";
import { noteRowPatch } from "./note-targets";
import type { QaPage } from "./use-qa-page";
import { useScreenKeys } from "./use-screen-keys";
import { stepIn } from "./keys";
import { Search } from "lucide-react";
import { widgetTarget } from "./note-targets";
import { notesParams, parseNotesQuery, writeScreenParams } from "./url-state";

/** The small mono label over a filter group or a list. */
const LABEL = "px-2.5 text-micro font-medium uppercase tracking-wider text-ui-3";
const ACT = "inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-ui-sm px-2 text-micro text-ui-2 hover:bg-ui-hover hover:text-ui-1 disabled:pointer-events-none disabled:opacity-40";

const STATUS_ROWS: readonly { id: StatusFilter; name: string; mark: ReactNode }[] = [
  { id: "open", name: "Open", mark: <i aria-hidden className="h-2 w-2 rounded-full bg-ui-accent" /> },
  { id: "fixed", name: "Fixed", mark: <i aria-hidden className="h-2 w-2 rounded-full bg-ui-ok" /> },
  { id: "accepted", name: "Accepted", mark: <i aria-hidden className="h-2 w-2 rounded-full border border-ui-3" /> },
  { id: "agent", name: "Agent says fixed", mark: <Bot aria-hidden className="h-3 w-3 text-ui-2" strokeWidth={1.5} /> },
];
const SCOPE_ROWS: readonly { id: NoteScope; name: string; icon: typeof Box }[] = [
  { id: "frame", name: "On a frame", icon: FrameIcon },
  { id: "widget", name: "On the widget", icon: Box },
  { id: "surface", name: "Surfaces", icon: PanelsTopLeft },
];
/** A size in bytes as the footer says it: "812 B", "18 KB". */
const sizeText = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`);

const HEAD: Readonly<Record<StatusFilter, string>> = { open: "Open notes", fixed: "Fixed notes", accepted: "Accepted findings", agent: "Agent says fixed" };

function FilterRow({ on, onClick, children, count, attr }: { on: boolean; onClick: () => void; children: ReactNode; count: number; attr: Record<string, string> }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} {...attr} className={cn("flex h-7 w-full items-center gap-2 rounded-ui-sm border px-2 text-left text-caption", FOCUS_RING, on ? "border-ui-edge bg-ui-raised font-medium text-ui-1" : "border-transparent text-ui-2 hover:bg-ui-hover hover:text-ui-1")}>
      {children}
      <span className="ml-auto font-ui-mono text-micro text-ui-hint">{count}</span>
    </button>
  );
}

/** The Notes screen (`view=notes`): a filter card, and every note grouped by widget in a card of its own, over the notes the page already holds. */
export function NotesScreen(q: QaPage) {
  const { notesFile, agent, catalog, readOnly, notesKind, loadingNotes, composing, setComposing, composer, commit, noteIn, settle, staleOf, sharesNotes, url, set, setPageView, fixedNotes, exportNotes, importNotes } = q;
  // the filters are in the address (`nf=`, `nq=`), read as the screen opens and written as they change
  const [start] = useState(() => parseNotesQuery(window.location.search));
  const [status, setStatus] = useState<StatusFilter>(start.status);
  const [scope, setScope] = useState<NoteScope | undefined>(start.scope);
  const [widget, setWidget] = useState<string | undefined>(start.widget);
  const [text, setText] = useState(start.text);
  useEffect(() => writeScreenParams(notesParams({ status, scope, widget, text })), [status, scope, widget, text]);
  const search = useRef<HTMLInputElement>(null);
  // J/K move through the notes shown, / goes to the search, n writes a new note on the widget (the one filtered to, else the page's)
  const [hot, setHot] = useState("");
  const items = useMemo(() => noteItems(notesFile, agent.proposals), [notesFile, agent.proposals]);
  const counts = statusCounts(items);
  const facets = facetCounts(items, status);
  const notesBytes = useMemo(() => new TextEncoder().encode(JSON.stringify(notesFile)).length, [notesFile]);
  const shown = filterNotes(items, { status, scope, widget, text });
  const titleOf = (id: string) => catalog.find((m) => m.id === id)?.title ?? id;
  const groups = groupNotes(shown, titleOf);
  const idOf = (i: NoteItem) => `${i.widget} ${i.key}`;
  const flat = groups.flatMap((g) => g.items.map(idOf));
  const hotId = flat.includes(hot) ? hot : "";
  const newNote = `${NOTES_SCREEN_CARD}new`;
  const target = widget ?? q.mod?.id;
  useScreenKeys(q.screenKeys, (a) => {
    if (a.type === "filter") search.current?.focus();
    else if (a.type === "row") {
      const next = stepIn(flat, hotId || undefined, a.by);
      if (!next) return false;
      setHot(next);
      requestAnimationFrame(() => document.querySelector(`[data-qa2-note-card="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }));
    } else if (a.type === "new-note") {
      if (!target || loadingNotes) return false;
      setComposing({ target: widgetTarget(target), card: newNote });
    } else return false;
    return true;
  });
  const widgets = [...new Set(items.map((i) => i.widget))].sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  const label = noteLabels(readOnly);
  // a note being edited here is closed when the screen is left
  const live = useRef(composing);
  live.current = composing;
  useEffect(() => () => void (live.current?.card?.startsWith(NOTES_SCREEN_CARD) && setComposing(undefined)), []);
  const openInQa = (i: Pick<NoteItem, "widget" | "place">) => {
    setPageView("widgets");
    set(noteRowPatch({ widget: i.widget, key: i.place }, url.canvas));
  };
  const toggle = (i: NoteItem) =>
    void commit((file) => {
      const was = noteIn(file, i.widget, i.key);
      return was ? { module: i.widget, key: i.key, note: writtenNote(noteText(was), i.state === "fixed" ? "open" : "fixed", was) } : undefined;
    }, i.state === "fixed" ? "Reopened." : "Marked fixed.");
  const remove = (i: NoteItem, done: string) => void commit({ module: i.widget, key: i.key, note: null }, done);
  const clearFixed = () => {
    if (readOnly || window.confirm(`Remove the ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}?`)) void commit({ clear: "fixed" }, `Cleared ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}.`);
  };
  const editing = (i: NoteItem) => composing?.card === `${NOTES_SCREEN_CARD}${i.widget} ${i.key}`;
  const edit = (i: NoteItem) => setComposing({ target: { widget: i.widget, key: i.key, label: i.key === "*" ? "the widget" : i.tag }, card: `${NOTES_SCREEN_CARD}${i.widget} ${i.key}` });

  const card = (i: NoteItem) => {
    const id = `${i.widget} ${i.key}`;
    const accepted = i.state === "accepted" && typeof i.note !== "string" && "finding" in i.note ? i.note.finding : undefined;
    const stale = i.proposal ? staleOf(i.proposal) : false;
    return (
      <article key={id} data-qa2-note-card={id} data-qa2-note-state={i.state} data-qa2-note-hot={id === hotId ? "" : undefined} className={cn("flex min-w-0 flex-col gap-2 rounded-ui-lg border bg-ui-app p-3", i.state === "accepted" ? "border-dashed border-ui-strong" : i.proposal ? "border-ui-strong" : "border-ui-subtle", id === hotId && "outline-2 outline-ui-accent")}>
        {accepted ? (
          <p data-qa2-accepted="" className="break-words text-caption leading-normal text-ui-2">
            <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full border border-ui-3" />
            <span className="font-medium text-ui-1">Accepted</span> · {accepted.kind[0].toUpperCase() + accepted.kind.slice(1)} at <span className="rounded-ui-sm border border-ui-subtle px-1.5 font-ui-mono text-micro text-ui-1">{i.tag}</span>
            {i.text && <> · <span className="text-ui-1">{i.text}</span></>}
          </p>
        ) : (
          <>
            <p className="flex items-center gap-2">
              <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", i.state === "fixed" ? "bg-ui-ok" : "bg-ui-accent")} />
              <span className="rounded-ui-sm border border-ui-subtle px-1.5 font-ui-mono text-micro text-ui-1">{i.tag}</span>
              {i.state === "fixed" && <span className="text-micro text-ui-3">Fixed</span>}
              {i.proposal && (
                <span className="ml-auto flex items-center gap-1 text-micro text-ui-2">
                  <Bot aria-hidden className="h-3 w-3" strokeWidth={1.5} />
                  Agent says fixed
                </span>
              )}
            </p>
            {editing(i) ? (
              composer(composing!)
            ) : (
              <>
                <p className="break-words text-caption leading-normal text-ui-1">{i.text}</p>
                {typeof i.note !== "string" && (
                  <div className="-mx-2">
                    <NoteDetail note={noteExtras(i.note)} />
                  </div>
                )}
                {i.at && <p className="font-ui-mono text-nano text-ui-3">seen at {i.at}</p>}
              </>
            )}
          </>
        )}
        {i.proposal && !editing(i) && (
          <div data-qa2-note-proposal={i.proposal.id} data-qa2-stale={stale ? "" : undefined} className="flex flex-col gap-1.5 rounded-ui-md border border-ui-subtle bg-ui-chrome p-2">
            <span className="text-micro text-ui-2">Agent says fixed: {i.proposal.message}</span>
            {stale && <span className="text-micro text-ui-warn-text">The note changed after the agent proposed this: reject it, and ask again if it still holds.</span>}
            {!sharesNotes && <span className="text-micro text-ui-3">Confirm in the app's Widget QA: these notes are not the app's.</span>}
            <span className="flex justify-end gap-1.5">
              <button type="button" data-qa2-proposal-action="reject" className={ACT} title="Keep the note open" onClick={() => void settle(i.proposal!, "reject")}>
                Reject
              </button>
              <button type="button" data-qa2-proposal-action="confirm" disabled={!sharesNotes || stale} className={cn(ACT, "border border-ui-strong bg-ui-raised text-ui-1")} title="Mark the note fixed" onClick={() => void settle(i.proposal!, "confirm")}>
                Confirm
              </button>
            </span>
          </div>
        )}
        {!editing(i) && (
          <span className="flex items-center gap-1 border-t border-ui-subtle pt-2">
            <span className="flex-1" />
            {accepted ? (
              <button type="button" data-qa2-note-action="reopen" disabled={loadingNotes} className={ACT} onClick={() => remove(i, "Reopened.")}>
                Reopen
              </button>
            ) : (
              <>
                <button type="button" data-qa2-note-action="edit" disabled={loadingNotes} className={ACT} onClick={() => edit(i)}>
                  Edit
                </button>
                <button type="button" data-qa2-note-action={i.state === "fixed" ? "reopen" : "fixed"} disabled={loadingNotes} className={ACT} onClick={() => toggle(i)}>
                  {i.state === "fixed" ? label.open : label.fixed}
                </button>
                <button type="button" data-qa2-note-action="delete" disabled={loadingNotes} className={cn(ACT, "hover:text-ui-danger")} onClick={() => remove(i, "Deleted.")}>
                  {label.remove}
                </button>
              </>
            )}
          </span>
        )}
      </article>
    );
  };

  return (
    <div data-qa2-view="notes" data-qa2-notes-kind={notesKind} className="flex min-h-0 min-w-0 flex-1 gap-2">
      <aside aria-label="Note filters" data-qa2-note-filters="" className="flex w-60 shrink-0 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-2">
          <label className="relative block">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2.25 h-3.5 w-3.5 text-ui-3" strokeWidth={1.5} />
            <input
              ref={search}
              type="search"
              spellCheck={false}
              data-qa2-notes-search=""
              aria-label="Search note text"
              placeholder="Search note text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Esc leaves the field and keeps the search
                if (e.key !== "Escape") return;
                e.preventDefault();
                e.currentTarget.blur();
              }}
              className={cn(FIELD_BOX, "h-8 w-full pl-8 pr-8 text-caption placeholder:text-ui-3")}
            />
            <Kbd className="pointer-events-none absolute right-2 top-1.75">/</Kbd>
          </label>
          <div className="flex flex-col gap-0.5">
            <p className={cn(LABEL, "flex h-7 items-center")}>Status</p>
            {STATUS_ROWS.map((r) => (
              <FilterRow key={r.id} on={status === r.id} count={counts[r.id]} attr={{ "data-qa2-filter-status": r.id }} onClick={() => setStatus(r.id)}>
                <span className="flex w-3 shrink-0 justify-center">{r.mark}</span>
                {r.name}
              </FilterRow>
            ))}
          </div>
          <div className="flex flex-col gap-0.5">
            <p className={cn(LABEL, "flex h-7 items-center")}>Scope</p>
            {SCOPE_ROWS.map((r) => (
              <FilterRow key={r.id} on={scope === r.id} count={facets.scope[r.id]} attr={{ "data-qa2-filter-scope": r.id }} onClick={() => setScope((s) => (s === r.id ? undefined : r.id))}>
                <r.icon aria-hidden className="h-3.5 w-3.5 shrink-0 text-ui-3" strokeWidth={1.5} />
                {r.name}
              </FilterRow>
            ))}
          </div>
          <div className="flex flex-col gap-0.5">
            <p className={cn(LABEL, "flex h-7 items-center")}>Widgets</p>
            {widgets.map((w) => (
              <FilterRow key={w} on={widget === w} count={facets.widget.get(w) ?? 0} attr={{ "data-qa2-filter-widget": w }} onClick={() => setWidget((c) => (c === w ? undefined : w))}>
                <span className="min-w-0 truncate">{titleOf(w)}</span>
              </FilterRow>
            ))}
            {!widgets.length && <p className="px-2.5 text-micro text-ui-3">No notes on any widget yet.</p>}
          </div>
        </div>
        <p className="shrink-0 border-t border-ui-subtle px-3.5 py-2.5 text-micro leading-normal text-ui-3">Scope and widget counts follow the Status.</p>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ui-subtle px-5">
          <h2 className="text-body font-medium text-ui-1">{HEAD[status]}</h2>
          <span data-qa2-notes-shown={shown.length} className="font-ui-mono text-micro text-ui-3">{`${shown.length} ${shown.length === 1 ? "note" : "notes"} · ${groups.length} ${groups.length === 1 ? "widget" : "widgets"}`}</span>
          <span className="flex-1" />
          {fixedNotes > 0 && (
            <Button variant="ghost" icon={<Trash2 strokeWidth={1.5} />} data-qa2-clear-fixed={fixedNotes} onClick={clearFixed}>
              {readOnly ? `Copy without the ${fixedNotes} fixed` : `Clear ${fixedNotes} fixed`}
            </Button>
          )}
          <NotesMenu kind={notesKind} onExport={exportNotes} onImport={notesKind === "app" ? (f) => void importNotes(f) : undefined} />
        </header>
        <div data-qa2-notes-list="" className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4">
          {composing?.card === newNote && (
            <section aria-label="New note" data-qa2-note-new="" className="flex flex-col gap-2 rounded-ui-lg border border-ui-strong bg-ui-app p-3">
              <p className="text-micro text-ui-3">New note on {titleOf(composing.target.widget)}</p>
              {composer(composing)}
            </section>
          )}
          {groups.map((g) => {
            const path = widgetPath(g.widget);
            const first = g.items[0];
            return (
              <section key={g.widget} aria-label={g.title} data-qa2-note-group={g.widget}>
                <header className="mb-2 flex items-center gap-2.5">
                  <h3 className="text-body font-medium text-ui-1">{g.title}</h3>
                  {path && <span className="min-w-0 truncate font-ui-mono text-micro text-ui-3">{path}</span>}
                  <button type="button" data-qa2-open-in-qa={g.widget} title={`Open ${g.title} in Widget QA at its first note's frame`} className={cn("ml-auto inline-flex shrink-0 items-center gap-1 rounded-ui-sm px-1.5 py-0.5 text-micro text-ui-2 hover:text-ui-1", FOCUS_RING)} onClick={() => openInQa(first)}>
                    Open in QA
                    <ArrowRight aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </header>
                <div className="grid grid-cols-1 items-start gap-2 xl:grid-cols-2">{g.items.map(card)}</div>
              </section>
            );
          })}
          {!groups.length && (
            <p data-qa2-notes-empty="" className="text-caption text-ui-3">
              {loadingNotes ? "Asking the app for its notes…" : text.trim() || scope || widget ? "No note matches." : status === "open" ? "No open notes. Press n here, or select a frame on Widgets and press n." : "Nothing here."}
            </p>
          )}
        </div>
        <footer className="flex min-h-11 shrink-0 items-center gap-3 border-t border-ui-subtle px-5 py-2 text-micro text-ui-3">
          <span data-qa2-notes-kept="">{KEPT[notesKind]}</span>
          <span data-qa2-notes-size={notesBytes} title="The notes file as it is kept: JSON, at most 1 MB" className="font-ui-mono">
            {`${sizeText(notesBytes)} of 1 MB`}
          </span>
          {counts.accepted > 0 && <span data-qa2-accepted-note="">Accepted findings are hidden from the findings and Runs counts, and stay here to reopen.</span>}
          {q.notice && (
            <span role="status" data-qa2-notes-notice="" className="ml-auto min-w-0 truncate">
              {q.notice}
            </span>
          )}
        </footer>
        {q.notesProblem && (
          <p role="alert" className="shrink-0 border-t border-ui-subtle px-5 py-1.5 text-micro text-ui-warn-text">
            {`The app's notes could not be read, so these are the built ones, read-only: ${q.notesProblem}`}
          </p>
        )}
      </main>
    </div>
  );
}
