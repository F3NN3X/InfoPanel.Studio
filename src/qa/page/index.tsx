import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { INSERT_CATEGORIES } from "@/components/studio/insert-panel";
import { DEFAULT_DEPS } from "@/lib/preview-data";
import { modules } from "@/modules";
import { filterModules, groupByCategory } from "@/qa/data/catalog";
import { installDemoStreams } from "@/qa/data/demo-streams";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import { editJson, loadNotes, notesStore, writeNote, type NotesWrite } from "@/qa/data/notes-store";
import { sensorsOf } from "@/qa/data/sensors";
import { cellPx, DEFAULT_PANEL, formatPanel, importEdits, noteStatus, noteText, parseQaUrl, planFree, planScreen, planSizes, SCREEN_LAYOUTS, summarize, type Finding, type Frame, type Mounted, type NotesFile, type Plan, type QaUrl, writtenNote } from "@/qa/engine";
import { notesJson, notesProblems } from "@/qa/engine/notes-file";
import { adoptionOptions } from "@/qa/look/adoption";
import { QaScreen, qaLookIds, registerQaPacks, useQaTheme, wornBackground } from "@/qa/look/theme";
import { patchOf } from "./api";
import { claudeText, copyText } from "./claude";
import { ContextBar } from "./ContextBar";
import { byWidget, listStatus, scopeFindings, scopeNotes } from "./filters";
import { Findings } from "./Findings";
import { defaultFree, FreeCanvas } from "./FreeCanvas";
import { Inspector } from "./Inspector";
import { keyAction, ownsKeys, stepIn } from "./keys";
import { findingFrame, frameLabels } from "./labels";
import { useChromeScheme } from "./light";
import { MountHost, type MountAsk } from "./MountHost";
import { allNotes, frameTarget, noteRowPatch, seenOn, widgetTarget, type NoteRow, type NoteTarget } from "./note-targets";
import { NoteBar, NoteComposer, NotesMenu } from "./Notes";
import { ScreenCanvas } from "./ScreenCanvas";
import { SizesCanvas } from "./SizesCanvas";
import { Stage } from "./Stage";
import { createReadyGate, storeKey } from "./store";
import type { StageView } from "./tone";
import { BUILD, usePageChecks } from "./use-checks";
import { applyPatch, hrefOf, navigationOf } from "./url-state";
import { useUserScreens } from "./user-screens";
import { WidgetList } from "./WidgetList";

/**
 * Widget QA (`?qa`): one context bar (Panel, Look, data), the widget list, a stage with three canvases (Sizes, Screen, Free) and the
 * findings of what is shown, all on the QA engine (`src/qa/engine`). Its state is its URL; `window.__qa2` drives it from outside.
 */

const START = parseQaUrl(window.location.search);
// fixture data answers the streaming widgets' event streams itself, before anything mounts; changing the data loads the page again
if (START.data !== "live") installDemoStreams(START.data === "stress");
void registerQaPacks([START.look]);

const CATEGORIES = INSERT_CATEGORIES.filter((c) => !["All", "Layouts", "My panels"].includes(c));
/** How long Check all waits for the Panel and the Look before it says the page is not ready. */
const READY_MS = 30_000;
const pageNames = (plan: Plan | undefined) => plan?.screen?.profile.pages.map((p) => p.name) ?? [];

export default function QaPage() {
  const [url, setUrl] = useState(START);
  const urlNow = useRef(url);
  urlNow.current = url;
  const set = useCallback((patch: Partial<QaUrl>) => {
    const prev = urlNow.current;
    const next = applyPatch(prev, patch);
    const nav = navigationOf(prev, next);
    if (nav === "reload") return window.location.assign(hrefOf(next));
    window.history[nav === "push" ? "pushState" : "replaceState"](null, "", hrefOf(next));
    urlNow.current = next;
    setUrl(next);
  }, []);
  useEffect(() => {
    const back = () => setUrl(parseQaUrl(window.location.search));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  // the Look picker lists the server's packs once they are registered
  const [, setPacksIn] = useState(0);
  useEffect(() => void registerQaPacks().then(() => setPacksIn((n) => n + 1)), []);

  const screens = useUserScreens();
  const panel = url.panel ?? (screens ? (screens.active?.panel ?? DEFAULT_PANEL) : undefined);
  const worn = useQaTheme(url.look, url.variant);
  // a Look that is not there draws Classic, and is checked as Classic is
  const adoption = useMemo(() => adoptionOptions(worn.missing ? "" : url.look, worn), [url.look, worn]);
  const scopeKey = [url.look, url.variant, url.data, panel ? formatPanel(panel) : "", ...adoption.colours, "|", ...adoption.fonts].join("/");
  const ready = !!panel && (!url.look || worn.name !== undefined || !!worn.missing);
  const checks = usePageChecks({ look: url.look, variant: url.variant, data: url.data, build: BUILD, adoption }, scopeKey, ready);
  const checked = useSyncExternalStore(checks.store.subscribe, checks.store.get);
  const [gate] = useState(createReadyGate);
  useEffect(() => gate.set(ready), [ready]);

  // the notes: the store's (dev: the repo's file; app: the data folder's; read-only: the built file), live. A load that did not reach
  // the app's store is tried again when the page is focused.
  const notesFile = useSyncExternalStore(notesStore.subscribe, notesStore.get);
  const notesKind = useSyncExternalStore(notesStore.subscribe, notesStore.kind);
  const notesProblem = useSyncExternalStore(notesStore.subscribe, notesStore.problem);
  const readOnly = notesKind === "read-only";
  const loadingNotes = notesKind === "loading";
  useEffect(() => {
    void loadNotes();
    const again = () => void loadNotes();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  const [composing, setComposing] = useState<{ target: NoteTarget; card?: string }>();
  const composingNow = useRef(composing);
  composingNow.current = composing;
  const [notice, setNotice] = useState("");

  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const sections = useMemo(() => groupByCategory(filterModules(modules, query), CATEGORIES), [query]);
  const listed = sections.flatMap((s) => s.mods);
  const mod = modules.find((m) => m.id === url.w) ?? listed[0];
  const perWidget = useMemo(() => byWidget(checked.values()), [checked]);
  // the list's dots for what the cache already holds in this scope
  useEffect(() => void (ready && panel && checks.seed(modules.flatMap((m) => planSizes(m, panel, url.spans)))), [checks.store, ready, url.spans]);

  const layout = url.layout || SCREEN_LAYOUTS[0].id;
  const live = url.data === "live";
  const screenKey = url.canvas === "screen" && panel ? `${layout}|${formatPanel(panel)}|${url.page}` : "";
  const [built, setBuilt] = useState<{ key: string; plan: Plan }>();
  useEffect(() => {
    if (!screenKey || !panel) return;
    let on = true;
    void (async () => {
      const sensors = live ? ((await DEFAULT_DEPS.fetchAll()) ?? undefined) : sensorsOf(url.data);
      const plan = await planScreen({ panel, layout, page: url.page, catalog: modules, sensors, live }).catch((e: Error): Plan => ({ frames: [], refused: e.message }));
      if (on) setBuilt({ key: screenKey, plan });
    })();
    return () => {
      on = false;
    };
  }, [screenKey]);
  const free = url.free ?? (mod && panel ? defaultFree(mod, panel) : undefined);
  const plan: Plan | undefined = !panel ? undefined : url.canvas === "screen" ? (built?.key === screenKey ? built.plan : undefined) : url.canvas === "free" ? { frames: mod && free ? [planFree(mod, panel, free)] : [] } : { frames: mod ? planSizes(mod, panel, url.spans) : [] };
  const frames = plan?.frames ?? [];

  const notes = useMemo(() => scopeNotes(notesFile, frames, url.canvas === "screen" ? undefined : mod?.id), [notesFile, frames, url.canvas, mod]);
  const findings = scopeFindings([...frames.flatMap((f) => checked.get(storeKey(f))?.findings ?? []), ...notes], frames);
  const labels = useMemo(() => frameLabels(frames), [frames]);
  const selected = findings.find((f) => f.id === url.sel)?.frameKey ?? (url.sel.includes("@") ? url.sel : "");
  const selectedFrame = frames.find((f) => f.key === selected);
  useEffect(() => void (selected && document.querySelector(`[data-qa2-frame="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" })), [selected]);

  // Check all: every listed widget at its sizes, each drawn for the check by the mount host (a frame on the stage can go mid-check)
  const [asks, setAsks] = useState<MountAsk[]>([]);
  const mount = (frame: Frame): Promise<Mounted> =>
    new Promise((resolve) => {
      const ask: MountAsk = { frame, onBox: (_f, get) => void resolve({ box: get()!, unmount: () => setAsks((a) => a.filter((x) => x !== ask)) }) };
      setAsks((a) => [...a, ask]);
    });
  // everything the page holds: each checked frame's findings and the notes on them and on what is shown
  const held = () => {
    const done = [...checks.store.get().values()];
    const drawn = [...done.map((c) => c.frame), ...frames.filter((f) => !checks.store.get().has(storeKey(f)))];
    return [...done.flatMap((c) => c.findings), ...new Map([...scopeNotes(notesFile, drawn), ...notes].map((n) => [n.id, n])).values()];
  };
  // waits for the Panel and the Look (a page still loading would read clean); then the page as it is by then
  const checkAll = async () => {
    await gate.wait(READY_MS);
    const n = now.current;
    await n.checks.checkAll(n.listed.flatMap((m) => planSizes(m, n.panel!, n.url.spans)), mount);
    return summarize(now.current.held());
  };
  const toggleCheckAll = () => (checks.job ? checks.cancel() : void checkAll().catch(() => undefined));
  const layoutName = SCREEN_LAYOUTS.find((l) => l.id === layout)?.name ?? layout;
  const copy = () =>
    copyText(claudeText({ scope: url.canvas === "screen" ? `${layoutName} page ${plan?.screen?.page ?? url.page}` : (mod?.id ?? ""), canvas: url.canvas, panel: panel ?? DEFAULT_PANEL, look: url.look, data: url.data, frames, findings, href: window.location.href, files: url.canvas === "screen" || !mod ? undefined : WIDGET_FILES[mod.id] }));

  // notes: a store writes the edit; read-only copies the JSON to paste into notes.json
  const commit = async (write: NotesWrite, done: string): Promise<boolean> => {
    if (notesStore.kind() === "read-only") {
      const edit = typeof write === "function" ? write(notesStore.get()) : write;
      if (!edit) return true;
      const ok = await copyText(editJson(notesStore.get(), edit));
      setNotice(!ok ? "Copy failed." : !("module" in edit) ? "Copied notes.json without the fixed notes: paste it over src/qa/data/notes.json." : `Copied ${edit.module}'s notes as JSON: paste them over its entry in src/qa/data/notes.json.`);
      return ok;
    }
    try {
      await writeNote(write);
      setNotice(done);
      return true;
    } catch (e) {
      setNotice(`Not saved: ${(e as Error).message}`);
      return false;
    }
  };
  // a note's status and `at` are read when its write's turn comes, so a write queued behind another never undoes it
  const noteIn = (file: Readonly<NotesFile>, widget: string, key: string) => (Object.hasOwn(file, widget) && Object.hasOwn(file[widget], key) ? file[widget][key] : undefined);
  const saveNote = (c: { target: NoteTarget; card?: string }, text: string) => {
    const { widget, key, frame } = c.target;
    const seen = frame && seenOn(frame, plan, layoutName);
    void commit((file) => {
      const was = noteIn(file, widget, key);
      return { module: widget, key, note: writtenNote(text.trim(), was ? noteStatus(was) : "open", was, seen) };
    }, "Saved.").then((ok) => ok && composingNow.current === c && setComposing(undefined));
  };
  // a card edits the note as it is: no frame, so its `at` stays where it was seen
  const cardTarget = (f: Finding): NoteTarget => ({ widget: f.widget, key: f.evidence ?? "*", label: findingFrame(f.frameKey, labels) });
  const cardGone = !!composing?.card && !findings.some((f) => f.id === composing.card);
  useEffect(() => void (cardGone && setComposing(undefined)), [cardGone]);
  const { open: openNotes, fixed: fixedNotes } = allNotes(notesFile);
  const targets = {
    frame: selectedFrame && !selectedFrame.placeholder ? frameTarget(selectedFrame, labels.get(selectedFrame.key) ?? selectedFrame.key) : undefined,
    widget: url.canvas === "screen" ? selectedFrame && widgetTarget(selectedFrame.widget, selectedFrame) : mod && widgetTarget(mod.id, selectedFrame),
  };
  const noteKey = () => {
    const target = targets.frame ?? targets.widget;
    if (target && notesStore.kind() !== "loading") setComposing({ target });
  };
  const exportNotes = () => {
    const href = URL.createObjectURL(new Blob([notesJson(notesStore.get())], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href, download: notesKind === "dev" ? "notes.json" : "qa-notes.json" }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  const importNotes = async (file: File) => {
    let read: unknown;
    try {
      read = JSON.parse(await file.text());
    } catch {
      return setNotice(`Not imported: ${file.name} is not JSON.`);
    }
    const problems = notesProblems(read);
    if (problems.length) return setNotice(`Not imported: ${problems[0]}.`);
    const merge = importEdits(notesStore.get(), read as NotesFile);
    try {
      // one batch: the store takes all of it or none
      if (merge.edits.length) await writeNote({ edits: merge.edits });
    } catch (e) {
      return setNotice(`Not imported: ${(e as Error).message}`);
    }
    setNotice(`Imported ${file.name}: ${merge.added} added, ${merge.replaced} replaced (the imported text wins), ${merge.same} the same.`);
  };

  // the keys and `__qa2` read the page as it is now, not as it was when they were installed
  const now = useRef({ url, panel, listed, mod, frames, selected, checks, set, held, checkAll, toggleCheckAll, noteKey });
  now.current = { url, panel, listed, mod, frames, selected, checks, set, held, checkAll, toggleCheckAll, noteKey };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = keyAction(e, ownsKeys(e.target));
      const n = now.current;
      if (!a) return;
      if (a.type === "search") search.current?.focus();
      else if (a.type === "widget") n.set({ w: stepIn(n.listed.map((m) => m.id), n.mod?.id, a.by) ?? n.url.w, ...(n.url.canvas === "screen" ? { canvas: "sizes" as const } : {}) });
      else if (a.type === "frame") n.set({ sel: stepIn(n.frames.filter((f) => !f.below && !f.placeholder).map((f) => f.key), n.selected || undefined, a.by) ?? "" });
      else if (a.type === "check-all") n.toggleCheckAll();
      else if (a.type === "note") n.noteKey();
      else if (a.type === "canvas") n.set({ canvas: a.canvas });
      else if (ownsKeys(e.target)) return;
      else n.set({ sel: "" });
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.__qa2 = {
      state: () => ({ ...now.current.url, w: now.current.mod?.id ?? now.current.url.w, panel: now.current.panel ?? DEFAULT_PANEL }),
      set: (change) => now.current.set(patchOf(change)),
      findings: () => now.current.held(),
      checkAll: () => now.current.checkAll(),
    };
    return () => {
      window.removeEventListener("keydown", onKey);
      delete window.__qa2;
    };
  }, []);

  const view: StageView = {
    data: url.data,
    appearance: worn.appearance,
    onBox: checks.onBox,
    found: (f) => [...(checked.get(storeKey(f))?.findings ?? []), ...notes.filter((n) => n.frameKey === f.key)],
    checked: (f) => checked.has(storeKey(f)),
    selected,
    onSelect: (key) => set({ sel: key }),
  };
  const cell = panel ? cellPx(panel) : undefined;
  const context = !panel || !cell ? "" : url.canvas === "screen" ? `page ${plan?.screen?.page ?? url.page} of ${pageNames(plan).length || "…"} · cells ${Math.round(cell.w)}×${Math.round(cell.h)} · gap ${panel.gap}` : `${mod?.id ?? ""} · cells ${Math.round(cell.w)}×${Math.round(cell.h)}${url.canvas === "free" ? " · drag the corner" : ""}`;
  const chrome = useChromeScheme();
  return (
    <QaScreen theme={worn} fx="" script>
      <div data-qa2="" className="grid h-screen grid-rows-[auto_minmax(0,1fr)_auto] bg-ui-app font-ui text-ui-1" style={chrome}>
        <ContextBar panel={panel ?? DEFAULT_PANEL} screens={screens} onPanel={(p) => set({ panel: p })} look={url.look} variant={url.variant} looks={qaLookIds()} variants={worn.variants} noLook={url.canvas === "screen" ? "Own" : "None"} onLook={(look, variant) => set({ look, variant })} data={url.data} onData={(data) => set({ data })} lookMissing={worn.missing ? url.look : ""} job={checks.job} ready={ready} listed={query.trim() ? listed.length : undefined} onCheckAll={toggleCheckAll} total={held().length} onCopy={copy} menu={<NotesMenu kind={notesKind} onExport={exportNotes} onImport={notesKind === "app" ? (f) => void importNotes(f) : undefined} />} />
        <div className="grid min-h-0 grid-cols-[13.5rem_minmax(0,1fr)_20rem]">
          <WidgetList sections={sections} query={query} onQuery={setQuery} search={search} current={url.canvas === "screen" ? "" : (mod?.id ?? "")} status={(id) => listStatus(perWidget.get(id), notesFile[id])} onPick={(w) => set({ w, ...(url.canvas === "screen" ? { canvas: "sizes" as const } : {}) })} />
          <Stage canvas={url.canvas} onCanvas={(canvas) => set({ canvas })} context={context} bare={wornBackground(worn)} screen={url.canvas === "screen" ? { layout, onLayout: (l) => set({ layout: l, page: 1 }), page: plan?.screen?.page ?? url.page, pages: pageNames(plan), onPage: (page) => set({ page }) } : undefined}>
            {!panel ? null : url.canvas === "screen" ? (
              <ScreenCanvas plan={plan} layoutName={layoutName} worn={!!url.look} view={view} />
            ) : !mod ? null : url.canvas === "free" && free ? (
              <FreeCanvas widget={mod} panel={panel} free={free} onFree={(f) => set({ free: f, ...(selected === frames[0]?.key ? { sel: planFree(mod, panel, f).key } : {}) })} view={view} />
            ) : (
              <SizesCanvas frames={frames} min={`${mod.minCols ?? 1}x${mod.minRows ?? 1}`} view={view} />
            )}
            <MountHost asks={asks} data={url.data} appearance={worn.appearance} />
          </Stage>
          <aside className="flex min-h-0 flex-col border-l border-ui-subtle bg-ui-chrome">
            <Findings
              scope={url.canvas === "screen" ? "this page" : "this widget"}
              findings={findings}
              labels={labels}
              selected={url.sel}
              onSelect={(f) => set({ sel: f.id })}
              notes={{
                readOnly,
                loading: loadingNotes,
                editing: composing?.card ? { id: composing.card, composer: <NoteComposer key={composing.card} target={composing.target} initial={noteText(noteIn(notesFile, composing.target.widget, composing.target.key) ?? "")} readOnly={readOnly} onSave={(text) => saveNote(composing, text)} onCancel={() => setComposing(undefined)} /> } : undefined,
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
                onClearFixed: () => {
                  if (readOnly || window.confirm(`Remove the ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}?`)) void commit({ clear: "fixed" }, `Cleared ${fixedNotes} fixed ${fixedNotes === 1 ? "note" : "notes"}.`);
                },
              }}
            />
            <section aria-label="Notes" data-qa2-notes={notesKind} className="flex shrink-0 flex-col gap-2 border-t border-ui-subtle p-3">
              {composing && !composing.card ? (
                <NoteComposer key={`${composing.target.widget} ${composing.target.key}`} target={composing.target} initial={noteText(noteIn(notesFile, composing.target.widget, composing.target.key) ?? "")} readOnly={readOnly} onSave={(text) => saveNote(composing, text)} onCancel={() => setComposing(undefined)} />
              ) : (
                <NoteBar frame={targets.frame} widget={targets.widget} disabled={loadingNotes} onNote={(target) => setComposing({ target })} />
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
            {selectedFrame && <Inspector frame={selectedFrame} live={live} />}
          </aside>
        </div>
        <footer className="flex items-center gap-4 border-t border-ui-subtle bg-ui-chrome px-4 py-1.5 text-micro text-ui-3">
          <span>/ search · j/k widget · ←/→ frame · n note · c check all · 1/2/3 canvas · Esc clear</span>
          <span className="flex-1" />
          <span className="truncate font-ui-mono">{hrefOf(url).replace(window.location.pathname, "")}</span>
        </footer>
      </div>
    </QaScreen>
  );
}
