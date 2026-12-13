import { openQa } from "@/lib/desktop";
import { isQaWindow, windowCapture } from "@/qa/capture/host";
import { DEFAULT_PANEL, noteText, planFree, SURFACES_ID, writtenNote } from "@/qa/engine";
import { noteExtras } from "@/qa/engine/notes-file";
import { QaScreen, qaLookIds, wornBackground } from "@/qa/look/theme";
import { contextText, reproCommand } from "./claude";
import { LiveStrip, PictureHint, SendToClaude } from "./ClaudeChannel";
import { ContextBar } from "./ContextBar";
import { countsText, listStatus, rowDot, tallyOf } from "./filters";
import { Footer } from "./Footer";
import { Rail } from "./Rail";
import { Findings } from "./Findings";
import { FreeCanvas } from "./FreeCanvas";
import { Inspector } from "./Inspector";
import { PickLayer } from "./PickLayer";
import { NoteDetail } from "./NoteImages";
import { refsWithExtras } from "./note-extras";
import { TweakPanel } from "./TweakPanel";
import { MountHost } from "./MountHost";
import { noteRowPatch, type NoteRow } from "./note-targets";
import { NoteBar, NotesMenu } from "./Notes";
import { ScreenCanvas } from "./ScreenCanvas";
import { SizesCanvas } from "./SizesCanvas";
import { Stage } from "./Stage";
import { SurfacesCanvas } from "./SurfacesCanvas";
import { hrefOf } from "./url-state";
import { WidgetList } from "./WidgetList";
import { LEVERS, pageNames } from "./qa-env";
import type { useQaPage } from "./use-qa-page";

/** The page's regions, drawn from `useQaPage`'s state. */
export function QaLayout(q: ReturnType<typeof useQaPage>) {
  const { stepWidget, pageView, setPageView, catalog, claude, chrome, worn, panel, screens, set, url, checks, ready, query, setQuery, listed, toggleCheckAll, heldNow, copy, copyAll, design, setSending, notesKind, exportNotes, importNotes, watch, settle, mod, sending, claudeContext, reproState, findings, notesFile, sections, search, perWidget, belowKeys, countsFor, sort, setSort, context, layout, layoutName, plan, view, asks, free, frames, sizesHeader, selected, labels, real, designed, acceptCause, reopenCause, readOnly, loadingNotes, composing, setComposing, composer, noteIn, cardTarget, openNotes, fixedNotes, proposalOf, sharesNotes, targets, another, notesProblem, notice, selectedFrame, live, picking, setPicking, pickedLive, tweaks, saveTweak, recheck, capturing, setPicked, revisionOf, commit } = q;
  const status = (id: string) => listStatus(perWidget.get(id), notesFile[id], belowKeys.get(id));
  const at = listed.findIndex((m) => m.id === mod?.id);
  const here = mod && { title: mod.title, status: rowDot(status(mod.id), countsFor(mod.id)), tip: countsText(countsFor(mod.id)), at: at + 1, of: listed.length };
  const switcher = here && at >= 0 ? here : undefined;
  return (
    <QaScreen theme={worn} fx="" script>
      <div data-qa2="" data-qa2-relay={claude.status === "on" ? (claude.live ? "open" : "closed") : claude.status} className="relative grid h-screen grid-rows-[auto_minmax(0,1fr)_auto] bg-ui-app font-ui text-ui-1" style={chrome}>
        <div>
          <ContextBar widget={switcher} onStep={stepWidget} canvas={url.canvas} onCanvas={(canvas) => set({ canvas })} panel={panel ?? DEFAULT_PANEL} screens={screens} onPanel={(p) => set({ panel: p })} look={url.look} variant={url.variant} looks={qaLookIds()} variants={worn.variants} noLook={url.canvas === "screen" ? "Own" : "None"} onLook={(look, variant) => set({ look, variant })} data={url.data} onData={(data) => set({ data })} lookMissing={worn.missing ? url.look : ""} job={checks.job} ready={ready} listed={query.trim() ? listed.length : undefined} onCheckAll={toggleCheckAll} total={heldNow.length} onCopy={copy} onCopyAll={copyAll} copyOpen={design.copyOpen} onSend={() => setSending(true)} menu={<NotesMenu kind={notesKind} onExport={exportNotes} onImport={notesKind === "app" ? (f) => void importNotes(f) : undefined} />} />
          <LiveStrip reloaded={watch.reloaded} activity={claude.activity} lastCall={claude.lastCall} proposals={claude.proposals} onProposal={(p) => set(noteRowPatch({ widget: p.noteKey.widget, key: p.noteKey.span }, url.canvas))} onReject={(p) => void settle(p, "reject")} />
          <PictureHint activity={claude.activity} inWindow={isQaWindow()} windowTakes={windowCapture()}onOpen={() => void openQa({ w: mod?.id, look: url.look })} />
        </div>
        {sending && <SendToClaude context={contextText(claudeContext(), reproCommand(reproState()))} notes={refsWithExtras(findings, notesFile)} channel={claude.status} onClose={() => setSending(false)} />}
        <div className="flex min-h-0 gap-2 p-2">
          <Rail view={pageView} onView={setPageView} />
          <WidgetList sections={sections} query={query} onQuery={setQuery} search={search} current={url.canvas === "screen" ? "" : (mod?.id ?? "")} status={status} counts={countsFor} sort={sort} onSort={setSort} onPick={(w) => set({ w, ...(url.canvas === "screen" && w !== SURFACES_ID ? { canvas: "sizes" as const } : {}) })} />
          <Stage canvas={url.canvas} tally={tallyOf(catalog.map((m) => m.id), status, countsFor)} context={context} bare={wornBackground(worn)} screen={url.canvas === "screen" ? { layout, onLayout: (l) => set({ layout: l, page: 1 }), page: plan?.screen?.page ?? url.page, pages: pageNames(plan), onPage: (page) => set({ page }) } : undefined}>
            {!panel ? null : url.canvas === "screen" ? (
              <ScreenCanvas plan={plan} layoutName={layoutName} worn={!!url.look} view={view} />
            ) : url.canvas === "surfaces" ? (
              <SurfacesCanvas frames={frames} view={view} />
            ) : !mod ? null : url.canvas === "free" && free ? (
              <FreeCanvas widget={mod} panel={panel} free={free} onFree={(f) => set({ free: f, ...(selected === frames[0]?.key ? { sel: planFree(mod, panel, f).key } : {}) })} view={view} />
            ) : (
              <SizesCanvas frames={frames} min={`${mod.minCols ?? 1}x${mod.minRows ?? 1}`} plain={LEVERS.below} view={view} header={sizesHeader} />
            )}
            <MountHost asks={asks} data={url.data} appearance={worn.appearance} settings={LEVERS.settings} revision={revisionOf} />
          </Stage>
          <aside className="flex min-h-0 w-85 shrink-0 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
            <Findings
              scope={url.canvas === "screen" ? "this page" : "this widget"}
              findings={findings}
              labels={labels}
              selected={url.sel}
              onSelect={(f) => set({ sel: f.id })}
              groups={designed?.groups ?? { items: real.items, covers: true, selectedFrame: selected, onSelectFrame: (key) => set({ sel: key }), onAccept: acceptCause, onReopen: reopenCause }}
              extra={designed?.extra}
              startChip={design.startChip}
              notes={{
                readOnly,
                loading: loadingNotes,
                editing: composing?.card ? { id: composing.card, composer: composer(composing) } : undefined,
                detail: (f) => {
                  const held = noteIn(notesFile, f.widget, f.evidence ?? "*");
                  return held && <NoteDetail note={noteExtras(held)} />;
                },
                onEdit: (f) => setComposing({ target: cardTarget(f), card: f.id }),
                onToggle: (f) => {
                  const key = f.evidence ?? "*";
                  const fixed = f.status === "fixed";
                  // the text and `at` are the note's as it is when the write goes, never this card's copy
                  void commit((file) => {
                    const was = noteIn(file, f.widget, key);
                    return was ? { module: f.widget, key, note: writtenNote(noteText(was), fixed ? "open" : "fixed", was) } : undefined;
                  }, fixed ? "Reopened." : "Marked fixed.");
                },
                onDelete: (f) => void commit({ module: f.widget, key: f.evidence ?? "*", note: null }, "Deleted."),
                all: { open: openNotes, fixed: fixedNotes },
                onPick: (row: NoteRow) => set(noteRowPatch(row, url.canvas)),
                proposal: proposalOf,
                confirmOff: !sharesNotes,
                onProposal: (p, action) => void settle(p, action),
                onClearFixed: () => {
                  if (readOnly || window.confirm(`Remove the ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}?`)) void commit({ clear: "fixed" }, `Cleared ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}.`);
                },
              }}
            />
            <section aria-label="Notes" data-qa2-notes={notesKind} className="flex shrink-0 flex-col gap-2 border-t border-ui-subtle p-3">
              {composing && !composing.card ? (
                composer(composing)
              ) : (
                <NoteBar frame={targets.frame} another={another} widget={targets.widget} disabled={loadingNotes} onNote={(target) => setComposing({ target })} />
              )}
              {notesProblem && (
                <p role="alert" data-qa2-notes-problem="" className="text-micro text-ui-warn-text">
                  {`The app's notes could not be read, so these are the built ones, read-only: ${notesProblem}`}
                </p>
              )}
              {notice && (
                <p role="status" data-qa2-notice="" className="text-micro text-ui-3">
                  {notice}
                </p>
              )}
            </section>
            {selectedFrame && (
              <Inspector
                frame={selectedFrame}
                live={live}
                pick={
                  {
                        active: picking,
                        onToggle: () => setPicking((on) => !on),
                        picked: pickedLive,
                        tweak: pickedLive && (
                          <TweakPanel
                            picked={pickedLive}
                            tweaks={tweaks}
                            onSave={() => {
                              const box = pickedLive?.box.getAttribute("data-qa2-box");
                              const frame = frames.find((f) => f.key === box);
                              if (frame) void saveTweak(frame, tweaks.changes);
                            }}
                            onDiscard={() => recheck(tweaks.clear())}
                          />
                        ),
                      }
                }
              />
            )}
          </aside>
        </div>
        {
          <PickLayer
            hidden={capturing}
            active={picking}
            picked={pickedLive}
            startBox={() => document.querySelector<HTMLElement>(`[data-qa2-box="${CSS.escape(selected)}"]`) ?? document.querySelector<HTMLElement>("[data-qa2-frame] [data-qa2-box]")}
            onPick={(p) => {
              setPicked(p);
              setPicking(false);
              const key = p.box.getAttribute("data-qa2-box");
              if (key) set({ sel: key });
            }}
            onExit={() => setPicking(false)}
          />
        }
        <Footer href={hrefOf(url).replace(window.location.pathname, "")} />
      </div>
    </QaScreen>
  );
}
