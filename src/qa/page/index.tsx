import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { INSERT_CATEGORIES } from "@/components/studio/insert-panel";
import { openQa } from "@/lib/desktop";
import { DEFAULT_DEPS } from "@/lib/preview-data";
import { isQaWindow, windowCapture } from "@/qa/capture/host";
import { modules } from "@/modules";
import { filterModules, groupByCategory, SURFACES_MODULE } from "@/qa/data/catalog";
import { captureFrame, type Capture } from "@/qa/capture";
import { exportImages, fitImage, importImages, putFitted } from "@/qa/capture/images";
import { applyOverlay } from "@/qa/capture/overlay";
import { installDemoStreams } from "@/qa/data/demo-streams";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import { editJson, loadNotes, notesStore, writeNote, type NotesWrite } from "@/qa/data/notes-store";
import { namedUserModules, USER_CATEGORIES, useUserWidgets } from "@/qa/data/packages";
import { sensorsOf } from "@/qa/data/sensors";
import { cellPx, DEFAULT_PANEL, formatPanel, freeNoteKey, importEdits, lookFindings, noteAt, noteStatus, noteText, parseQaUrl, plainFinding, planFree, readLooks, planScreen, planSizesBy, planSurfaces, SCREEN_LAYOUTS, SURFACES_ID, summarize, type Finding, type Frame, type Mounted, type NotesFile, type Plan, type QaUrl, withAccepted, writtenNote, acceptEdit, reopenEdit } from "@/qa/engine";
import { exportFile, noteExtras, noteImageNames, notesJson, notesProblems, splitExport } from "@/qa/engine/notes-file";
import { adoptionOptions } from "@/qa/look/adoption";
import { QaScreen, qaLookIds, registerQaPacks, useQaTheme, wornBackground } from "@/qa/look/theme";
import { patchOf } from "./api";
import { settleProposal, type Proposal } from "./channel";
import { claudeAllText, claudeText, contextText, copyText, frameList, reproCommand, type ClaudeContext, type ReproState } from "./claude";
import { LiveStrip, PictureHint, SendToClaude } from "./ClaudeChannel";
import { cardsOf } from "./cards";
import { ContextBar } from "./ContextBar";
import { SCENE, useDesign, type SceneStart } from "./design/host";
import type { FindingGroup } from "./design/fixtures";
import { loadFixtures } from "./design/loaded";
import { byWidget, countsOf, listStatus, scopeFindings, scopeNotes, sortSections, type ListSort } from "./filters";
import { Findings } from "./Findings";
import { defaultFree, FreeCanvas } from "./FreeCanvas";
import type { OnBox } from "./FrameBox";
import { Inspector } from "./Inspector";
import { anchorOf, partName } from "./pick";
import { PickLayer, type Picked } from "./PickLayer";
import { NoteDetail } from "./NoteImages";
import { draftOf, extrasOf, refsWithExtras, type Taking } from "./note-extras";
import type { MarkupDraft, MarkupTool } from "./MarkupOverlay";
import { TweakPanel } from "./TweakPanel";
import { takeTweakPictures, tweakDiff, tweakNote } from "./tweak-note";
import { useTweaks } from "./tweaks";
import { useWatch } from "./watch";
import { keyAction, ownsKeys, stepIn } from "./keys";
import { findingFrame, frameLabels } from "./labels";
import { useChromeScheme } from "./light";
import { MountHost, type MountAsk } from "./MountHost";
import { allNotes, anotherTarget, frameTarget, noteRowPatch, resolveSel, seenOn, widgetTarget, type NoteRow, type NoteTarget } from "./note-targets";
import { NoteBar, NoteComposer, NotesMenu, type Held, type ToolControl } from "./Notes";
import { checkScope, runInScope, type CaptureAsk, type CheckAllRunIn, type CheckAllState, type RelayPage } from "./relay";
import { ScreenCanvas } from "./ScreenCanvas";
import { SizesCanvas, type SizesHeaderState } from "./SizesCanvas";
import { Stage } from "./Stage";
import { SurfacesCanvas } from "./SurfacesCanvas";
import { createReadyGate, storeKey } from "./store";
import type { StageView } from "./tone";
import { subjectOf, framesFor, sizeRuleOf } from "./subject";
import { useListCounts } from "./list-order";
import { BUILD, usePageChecks } from "./use-checks";
import { adoptionOf, frameBox, framesOf, isDrawn, roundTripOf, viewsOf } from "./tools";
import { useClaudeChannel } from "./use-claude";
import { applyPatch, hrefOf, leverQuery, navigationOf, parseLevers } from "./url-state";
import { useUserScreens } from "./user-screens";
import { WidgetList } from "./WidgetList";

/**
 * Widget QA (`?qa`): one context bar (Panel, Look, data), the widget list, a stage with four canvases (Sizes, Screen, Free, Surfaces) and the
 * findings of what is shown, all on the QA engine (`src/qa/engine`). Its state is its URL; `window.__qa2` drives it from outside.
 */

const START = parseQaUrl(window.location.search);
const LEVERS = parseLevers(window.location.search);
// fixture data answers the streaming widgets' event streams itself, before anything mounts; changing the data loads the page again
if (START.data !== "live") installDemoStreams(START.data === "stress");
void registerQaPacks([START.look]);

// the built-ins' categories, then the widget packages' and the recipes' (`packages.ts`)
const CATEGORIES = ["App", ...INSERT_CATEGORIES.filter((c) => !["All", "Layouts", "My panels", ...USER_CATEGORIES].includes(c)), ...USER_CATEGORIES];
/** How long Check all waits for the Panel and the Look before it says the page is not ready. */
const READY_MS = 30_000;
/** A drawn frame's looks reads (`readLooks`); none for a frame not drawn (under its minimum, a placeholder). */
const readLooksOf = (f: Frame) => {
  const box = f.below || f.placeholder ? null : document.querySelector(`[data-qa2-box="${CSS.escape(f.key)}"]`);
  return box ? readLooks(box, f.widget) : [];
};
const pageNames = (plan: Plan | undefined) => plan?.screen?.profile.pages.map((p) => p.name) ?? [];
/**
 * How long a relayed command may take in all, strictly under the server's 20 s (ips-server qa_channel.rs `WAIT`), so the page answers
 * before the server gives up; of it, how long it waits for the Panel and the Look. A capture (`qa_shot`, a proof) has its own, longer
 * budget (`CAPTURE_WAIT`): the page keeps to its command's `expiresAt` (src/qa/capture/shots.ts `captureBudget`).
 */
const RELAY_MS = 15_000;
const RELAY_READY_MS = Math.min(READY_MS, 8_000);

/** Resolves once `ok()` holds, or after `ms` (on `performance.now()`: the tools fix `Date.now()`, which a deadline would never reach): whether it held. */
async function waitFor(ok: () => boolean, ms: number): Promise<boolean> {
  const until = performance.now() + ms;
  while (!ok() && performance.now() < until) await new Promise((r) => setTimeout(r, 100));
  return ok();
}

/** The page; a scene named by `design=` waits for its fixtures to load first (`design/loaded.ts`), none: the page at once. */
export default function QaPage() {
  const [loaded, setLoaded] = useState(!SCENE);
  useEffect(() => void (SCENE && loadFixtures().then(() => setLoaded(true))), []);
  return loaded ? <QaPageBody /> : null;
}

function QaPageBody() {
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
  // the built-ins, and the widget packages, recipes and code widgets the server holds (one named by `w` or `module=` before it lists it);
  // `module=` lists only its own. One whose content changes on the server (a Developer folder reloaded) is checked again, alone: its revision
  // is in its cache keys and its frames draw again.
  const { modules: users, revisions: served } = useUserWidgets();
  // dev: the widgets Vite hot-updated draw under a new revision, so their frames are checked again (watch mode)
  const [hot, setHot] = useState<ReadonlyMap<string, string>>(new Map());
  const revisions = useMemo(() => new Map([...served, ...hot]), [served, hot]);
  const revisionsNow = useRef(revisions);
  revisionsNow.current = revisions;
  const [revisionOf] = useState(() => (widget: string) => revisionsNow.current.get(widget) ?? "");
  const scopeKey = [url.look, url.variant, url.data, panel ? formatPanel(panel) : "", ...adoption.colours, "|", ...adoption.fonts].join("/");
  const ready = !!panel && (!url.look || worn.name !== undefined || !!worn.missing);
  const checks = usePageChecks({ look: url.look, variant: url.variant, data: url.data, build: BUILD, adoption, revision: revisionOf }, scopeKey, ready, revisions);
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
  // the list's order, the picker, the tweaks, a note's box; the design states (`design=`) are the host's (`design/host.tsx`)
  const [sort, setSort] = useState<ListSort>("category");
  const sceneStart = useRef<() => SceneStart>(undefined);
  const design = useDesign(() => sceneStart.current!());
  const [picking, setPicking] = useState(design.picking);
  const [picked, setPicked] = useState<Picked | null>(null);
  // what is drawn on the frame a note is written from (4.2), the tool a drag draws with, and the moment a capture is taken (the marks come off)
  const [draft, setDraft] = useState<MarkupDraft | undefined>(design.draft);
  const [tool, setTool] = useState<MarkupTool>();
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const tweaks = useTweaks();
  const tweaksNow = useRef(tweaks);
  tweaksNow.current = tweaks;

  const catalog = useMemo(() => {
    const all = [SURFACES_MODULE, ...modules, ...users, ...namedUserModules([...LEVERS.module, url.w], users)];
    return LEVERS.module.length ? all.filter((m) => LEVERS.module.includes(m.id)) : all;
  }, [users, url.w]);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const grouped = useMemo(() => groupByCategory(filterModules(catalog, query), CATEGORIES), [catalog, query]);
  const perWidget = useMemo(() => byWidget(checked.values()), [checked]);
  // the frames under the minimum as the plan stands now: a result cached before the plan changed does not count in a widget's dot
  const belowKeys = useMemo(() => new Map(catalog.map((m) => [m.id, new Set(panel ? framesFor(m, panel, sizeRuleOf(url, screens, m.id)).filter((f) => f.below).map((f) => f.key) : [])])), [catalog, panel, url.spans, url.classic, screens]);
  // what a row counts: the page's checks and notes (design: the fixture's for the widgets it names)
  const countsFor = (id: string) => design.counts(id) || countsOf(perWidget.get(id), notesFile[id], belowKeys.get(id));
  // while Check all runs the list keeps its order, and with it the default subject; sorted again when the job ends
  const sortCounts = useListCounts(!!checks.job, catalog.map((m) => m.id), countsFor);
  const sections = useMemo(() => sortSections(grouped, sort, sortCounts), [grouped, sort, sortCounts === countsFor ? perWidget : sortCounts, notesFile]);
  const listed = sections.flatMap((s) => s.mods);
  const mod = subjectOf(url.canvas, url.w, catalog, listed);
  // the list's dots for what the cache already holds in this scope
  useEffect(() => void (ready && panel && checks.seed(catalog.flatMap((m) => framesFor(m, panel, sizeRuleOf(url, screens, m.id))))), [checks.store, ready, url.spans, url.classic, screens, catalog]);

  const layout = url.layout || SCREEN_LAYOUTS[0].id;
  const live = url.data === "live";
  const screenKey = url.canvas === "screen" && panel ? `${layout}|${formatPanel(panel)}|${url.page}` : "";
  const [built, setBuilt] = useState<{ key: string; plan: Plan }>();
  useEffect(() => {
    if (!screenKey || !panel) return;
    let on = true;
    void (async () => {
      const sensors = live ? ((await DEFAULT_DEPS.fetchAll()) ?? undefined) : sensorsOf(url.data);
      const plan = await planScreen({ panel, layout, page: url.page, catalog, sensors, live }).catch((e: Error): Plan => ({ frames: [], refused: e.message }));
      if (on) setBuilt({ key: screenKey, plan });
    })();
    return () => {
      on = false;
    };
  }, [screenKey]);
  const free = url.free ?? (mod && panel && url.canvas !== "surfaces" ? defaultFree(mod, panel) : undefined);
  // design: Sizes follow the panel's cell shape on the design widget's fixture list, with the real list one toggle away (Classic sizes)
  const designSpans = design.spans(url);
  const sizeRule = { ...sizeRuleOf(url, screens, mod?.id ?? ""), ...(designSpans ? { spans: designSpans } : {}) };
  const plan: Plan | undefined = !panel ? undefined : url.canvas === "screen" ? (built?.key === screenKey ? built.plan : undefined) : url.canvas === "free" ? { frames: mod && free ? [planFree(mod, panel, free)] : [] } : url.canvas === "surfaces" ? { frames: planSurfaces(panel) } : { frames: mod ? planSizesBy(mod, panel, sizeRule) : [] };
  const frames = plan?.frames ?? [];
  const watch = useWatch({ frames, store: checks.store, revisions: hot, revise: (widgets, rev) => setHot((h) => new Map([...h, ...widgets.map((w): [string, string] => [w, rev])])) });
  const watchNow = useRef(watch);
  watchNow.current = watch;

  const notes = useMemo(() => scopeNotes(notesFile, frames, url.canvas === "screen" ? undefined : mod?.id), [notesFile, frames, url.canvas, mod]);
  const findings = scopeFindings([...frames.flatMap((f) => checked.get(storeKey(f))?.findings ?? []), ...notes], frames, notesFile);
  const labels = useMemo(() => frameLabels(frames), [frames]);
  const selected = resolveSel(findings.find((f) => f.id === url.sel)?.frameKey ?? (url.sel.includes("@") ? url.sel : ""), frames);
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
    return withAccepted([...done.flatMap((c) => c.findings), ...new Map([...scopeNotes(notesFile, drawn), ...notes].map((n) => [n.id, n])).values()], notesFile);
  };
  // waits for the Panel and the Look (a page still loading would read clean); then the page as it is by then
  // Check all's run as Claude reads it: set before the wait for the Panel and the Look, so a run that has not started its job yet reads as
  // starting, never as a clean finish; done only once every frame has a result, cancelled when the job was (`c`, or the scope changed)
  // and the scope it checked: a later change of Panel, Look, data, spans or widget list reads it as idle (`runInScope`)
  const allRun = useRef<CheckAllRunIn>({ state: "idle", total: 0, scope: "" });
  const checkAll = async (onProgress?: (done: number, total: number) => void) => {
    allRun.current = { state: "starting", total: 0, scope: "" };
    try {
      await gate.wait(READY_MS);
      const n = now.current;
      const frames = n.listed.flatMap((m) => framesFor(m, n.panel!, sizeRuleOf(n.url, n.screens, m.id)));
      allRun.current = { state: "running", total: frames.filter((f) => !f.below && !f.placeholder).length, scope: n.allScope };
      const complete = await n.checks.checkAll(frames, mount, onProgress);
      allRun.current = { ...allRun.current, state: complete ? "done" : "cancelled" };
    } catch (e) {
      allRun.current = { ...allRun.current, state: "cancelled" };
      throw e;
    }
    return summarize(now.current.held());
  };
  const toggleCheckAll = () => (checks.job ? checks.cancel() : void checkAll().catch(() => undefined));
  const layoutName = SCREEN_LAYOUTS.find((l) => l.id === layout)?.name ?? layout;
  const claudeContext = (): ClaudeContext => ({ scope: url.canvas === "screen" ? `${layoutName} page ${plan?.screen?.page ?? url.page}` : (mod?.id ?? ""), canvas: url.canvas, panel: panel ?? DEFAULT_PANEL, look: url.look, data: url.data, frames, findings, href: window.location.href, files: url.canvas === "screen" || !mod ? undefined : WIDGET_FILES[mod.id] });
  const reproState = (): ReproState => ({ canvas: url.canvas, widget: mod?.id ?? "", layout, page: plan?.screen?.page ?? url.page, panel: panel ?? DEFAULT_PANEL, look: url.look, variant: url.variant, data: url.data, spans: url.spans, classic: url.classic, free: url.canvas === "free" ? free : undefined });
  const copy = () => copyText(claudeText(claudeContext()));
  const heldNow = held();
  const copyAll = () =>
    copyText(
      claudeAllText({
        panel: panel ?? DEFAULT_PANEL,
        look: url.look,
        data: url.data,
        // a frame both checked and shown is one frame (twice, its label would read "1x1 #2")
        frames: [...new Map([...checks.store.get().values()].map((c) => c.frame).concat(frames).map((f) => [f.key, f])).values()],
        findings: held(),
        href: (w) => `${window.location.origin}${hrefOf({ ...url, w, canvas: w === SURFACES_ID ? "surfaces" : "sizes", sel: "" })}`,
        files: (w) => WIDGET_FILES[w],
      }),
    );
  const [sending, setSending] = useState(false);

  // notes: a store writes the edit; read-only copies the JSON to paste into notes.json
  const commit = async (write: NotesWrite, done: string): Promise<boolean> => {
    if (notesStore.kind() === "read-only") {
      const edit = typeof write === "function" ? write(notesStore.get()) : write;
      if (!edit) return true;
      const ok = await copyText(editJson(notesStore.get(), edit));
      setNotice(!ok ? "Copy failed." : "edits" in edit ? "Copied notes.json with the change: paste it over src/qa/data/notes.json." : !("module" in edit) ? "Copied notes.json without the fixed notes: paste it over src/qa/data/notes.json." : `Copied ${edit.module}'s notes as JSON: paste them over its entry in src/qa/data/notes.json.`);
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
  // a note's anchor: the picked element when it is in the frame the note is written from, else the note's own (4.1)
  const pickedIn = (c: { target: NoteTarget }) => (c.target.frame && pickedLive?.box.getAttribute("data-qa2-box") === c.target.frame.key ? pickedLive : undefined);
  const anchorFor = (c: { target: NoteTarget }) => {
    const here = pickedIn(c);
    const was = noteIn(notesStore.get(), c.target.widget, c.target.key);
    return here ? anchorOf(here.el, here.box) : was ? noteExtras(was).anchor : undefined;
  };
  // a picture of a frame is taken with the page's own marks (the frames' pins, outlines and labels, the markup layer, the pick outline) off it, drawn first
  const whileCapturing = async <T,>(take: () => Promise<T>): Promise<T> => {
    flushSync(() => setCapturing(true));
    try {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return await take();
    } finally {
      setCapturing(false);
    }
  };
  // the markup's picture (4.2): the frame as drawn, with the marks off the page, then with the markup on it
  const taking = (frameKey: string): Taking => ({
    size: () => {
      const r = frameBox(frameKey)?.getBoundingClientRect();
      return r && { w: r.width, h: r.height };
    },
    capture: (markup) => whileCapturing(() => captureFrame(frameKey, { markup })),
    keep: async (png) => (await putFitted(png)).hash,
  });
  const saveNote = async (c: { target: NoteTarget; card?: string }, text: string, held: Held) => {
    const { widget, key, frame } = c.target;
    const seen = frame && seenOn(frame, plan, layoutName);
    setSaving(true);
    try {
      const { extras, notice: told } = await extrasOf({ anchor: held.anchored ? anchorFor(c) : undefined, frameKey: frame?.key, markup: draft?.frameKey === frame?.key ? draft : undefined, images: held.images }, noteIn(notesStore.get(), widget, key), taking(frame?.key ?? ""));
      const ok = await commit((file) => {
        const was = noteIn(file, widget, key);
        return { module: widget, key, note: writtenNote(text.trim(), was ? noteStatus(was) : "open", was, seen, extras) };
      }, told ? `Saved. ${told}` : "Saved.");
      if (ok && composingNow.current === c) setComposing(undefined);
    } finally {
      setSaving(false);
    }
  };
  // Tweak panel's Save: the frame's pictures (the after with the tweaks drawn; they are put back after it), then the note with the diff
  const saveTweak = async (frame: Frame, changes: typeof tweaks.changes) => {
    const target = frameTarget(frame, labels.get(frame.key) ?? frame.key);
    let boxes: HTMLElement[] = [];
    const pictures = await whileCapturing(() => takeTweakPictures(frame.key, () => void (boxes = tweaks.clear())));
    recheck(boxes);
    setPicked(null);
    const seen = seenOn(frame, plan, layoutName);
    const diff = tweakDiff(changes);
    // a note of its own: after the ones the frame holds, as the file is when the write goes
    const ok = await commit((file) => ({ module: target.widget, key: freeNoteKey(Object.hasOwn(file, target.widget) ? file[target.widget] : undefined, target.key), note: tweakNote(changes, pictures, pictures.said, seen) }), `Saved as a note, with the diff: ${diff}. ${pictures.said}`);
    if (!ok) setNotice((n) => `${n} The tweak was put back.`);
  };
  // the markup of the note being written starts from the note's own; none being written: nothing is drawn
  const wasComposing = useRef(false);
  useEffect(() => {
    if (!composing) {
      if (wasComposing.current) (setDraft(undefined), setTool(undefined));
      wasComposing.current = false;
      return;
    }
    wasComposing.current = true;
    const frame = composing.target.frame;
    const was = noteIn(notesStore.get(), composing.target.widget, composing.target.key);
    const own = frame && was && draftOf(noteExtras(was).markup, frame.key);
    if (own) setDraft(own);
  }, [composing]);
  // a card edits the note as it is: no frame, so its `at` stays where it was seen
  const cardTarget = (f: Finding): NoteTarget => ({ widget: f.widget, key: f.evidence ?? "*", label: findingFrame(f.frameKey, labels) });
  const cardGone = !!composing?.card && !findings.some((f) => f.id === composing.card);
  useEffect(() => void (cardGone && setComposing(undefined)), [cardGone]);
  const { open: openNotes, fixed: fixedNotes } = allNotes(notesFile);
  const targets = {
    frame: selectedFrame && !selectedFrame.placeholder ? frameTarget(selectedFrame, labels.get(selectedFrame.key) ?? selectedFrame.key) : undefined,
    widget: url.canvas === "screen" ? selectedFrame && widgetTarget(selectedFrame.widget, selectedFrame) : mod && widgetTarget(mod.id, selectedFrame),
  };
  // a frame that holds a note takes another beside it (`2x1~2`); `n` and "Note on …" write or edit its first
  const another = targets.frame && anotherTarget(targets.frame, notesFile[targets.frame.widget]);
  const noteKey = () => {
    const target = targets.frame ?? targets.widget;
    if (target && notesStore.kind() !== "loading") setComposing({ target });
  };
  const exportNotes = async () => {
    const file = notesStore.get();
    // the pictures the notes hold go with them (base64, under one key); one the store no longer has is left out
    const names = noteImageNames(file);
    const images = names.length ? await exportImages(names) : {};
    const missing = names.length - Object.keys(images).length;
    const href = URL.createObjectURL(new Blob([notesJson(exportFile(file, images) as NotesFile)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href, download: notesKind === "dev" ? "notes.json" : "qa-notes.json" }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    if (missing) setNotice(`Exported. ${missing} of the notes' ${names.length} images are no longer in the store and are left out.`);
  };
  const importNotes = async (file: File) => {
    let read: unknown;
    try {
      read = JSON.parse(await file.text());
    } catch {
      return setNotice(`Not imported: ${file.name} is not JSON.`);
    }
    const { notes: carried, images, problem } = splitExport(read);
    if (problem) return setNotice(`Not imported: ${problem}.`);
    const problems = notesProblems(carried);
    if (problems.length) return setNotice(`Not imported: ${problems[0]}.`);
    const merge = importEdits(notesStore.get(), carried as NotesFile);
    try {
      // the images first, so no note is written that holds one the store lacks; then one batch: the store takes all of it or none
      if (merge.edits.length) await importImages(images);
      if (merge.edits.length) await writeNote({ edits: merge.edits });
    } catch (e) {
      return setNotice(`Not imported: ${(e as Error).message}`);
    }
    setNotice(`Imported ${file.name}: ${merge.added} added, ${merge.replaced} replaced (the imported text wins), ${merge.same} the same.`);
  };

  // the keys and `__qa2` read the page as it is now, not as it was when they were installed
  const allScope = checkScope(scopeKey, url.classic ? "classic" : url.spans, listed.map((m) => m.id));
  const now = useRef({ url, panel, catalog, listed, mod, frames, plan, notes, selected, checks, adoption, set, held, checkAll, toggleCheckAll, noteKey, claudeContext, reproState, allScope, screens, notesFile });
  now.current = { url, panel, catalog, listed, mod, frames, plan, notes, selected, checks, adoption, set, held, checkAll, toggleCheckAll, noteKey, claudeContext, reproState, allScope, screens, notesFile };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = keyAction(e, ownsKeys(e.target));
      const n = now.current;
      if (!a) return;
      if (a.type === "search") search.current?.focus();
      else if (a.type === "widget") {
        const w = stepIn(n.listed.map((m) => m.id), n.mod?.id, a.by) ?? n.url.w;
        n.set({ w, ...(n.url.canvas === "screen" && w !== SURFACES_ID ? { canvas: "sizes" as const } : {}) });
      } else if (a.type === "frame") n.set({ sel: stepIn(n.frames.filter((f) => !f.below && !f.placeholder).map((f) => f.key), n.selected || undefined, a.by) ?? "" });
      else if (a.type === "check-all") n.toggleCheckAll();
      else if (a.type === "note") n.noteKey();
      else if (a.type === "send") setSending(true);
      else if (a.type === "pick") setPicking((on) => !on);
      else if (a.type === "canvas") n.set({ canvas: a.canvas });
      else if (ownsKeys(e.target)) return;
      else n.set({ sel: "" });
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.__qa2 = {
      watch: { before: (paths) => watchNow.current.before(paths), after: (paths) => watchNow.current.after(paths), reloaded: () => watchNow.current.reloadedNow.current },
      state: () => ({ ...now.current.url, w: now.current.mod?.id ?? now.current.url.w, panel: now.current.panel ?? DEFAULT_PANEL }),
      // drawn before it returns, so a `ready()` straight after waits on what the change draws
      set: (change) => flushSync(() => now.current.set(patchOf(change))),
      ready: (ms = READY_MS) => visibleChecked(ms),
      frames: () => framesOf(now.current.frames, (f) => now.current.checks.store.get().has(storeKey(f))),
      views: (widget) => viewsOf(now.current.catalog.find((m) => m.id === (widget ?? now.current.mod?.id))),
      findings: (opts) => {
        // the looks reads are of the frames as they are drawn now, so they are not cached with the checks'
        const looks = opts?.looks ? looksNow() : [];
        const all = [...now.current.held(), ...looks];
        return opts?.detail ? all : all.map(plainFinding);
      },
      checkAll: (onProgress) => now.current.checkAll(onProgress),
      progress: () => {
        const { summary: _, ...progress } = checkAllNow();
        return progress;
      },
      adoption: (only) => adoptionOf(now.current.frames, now.current.adoption, now.current.url.look, only),
      tweak: (frameKey, overlay) => {
        const box = frameBox(frameKey);
        const drawn = box ? applyOverlay(box, overlay) : { problem: `${frameKey} is not drawn on the page now` };
        return "problem" in drawn ? drawn.problem : undefined;
      },
      roundTrip: (look, variant = "") => roundTripOf({ look: now.current.url.look, variant: now.current.url.variant }, { look, variant }, (l, v) => flushSync(() => now.current.set({ look: l, variant: v }))),
    };
    return () => {
      window.removeEventListener("keydown", onKey);
      delete window.__qa2;
    };
  }, []);

  sceneStart.current = () => ({ selected: () => now.current.selected, notesLoading: () => notesStore.kind() === "loading", noteKey: () => now.current.noteKey(), setTool, setPicked, tweaks: tweaksNow.current });

  // Claude's commands run on the page as it is when each one comes (`now`), through its own state, store and engine
  const stateNow = () => {
    const n = now.current;
    return { ...n.url, w: n.mod?.id ?? n.url.w, panel: formatPanel(n.panel ?? DEFAULT_PANEL) };
  };
  /** The findings of what is shown, read from the store as it is now (the render's copy lags by a tell). */
  const shownNow = () => {
    const n = now.current;
    return scopeFindings([...n.frames.flatMap((f) => n.checks.store.get().get(storeKey(f))?.findings ?? []), ...n.notes], n.frames, n.notesFile);
  };
  /** The looks reads of the frames drawn now, for `__qa2.findings({ looks })` and `qa_findings` alike. */
  const looksNow = () => now.current.frames.flatMap((f) => lookFindings(f, readLooksOf(f)));
  /**
   * Waits for the Panel and the Look, then for every frame drawn to be checked, `ms` in all: whether they were. A change not drawn yet (its
   * URL set, the render that draws it to come) is not read as done on the frames before it.
   */
  const visibleChecked = async (ms: number): Promise<boolean> => {
    const until = performance.now() + ms;
    try {
      await gate.wait(ms);
    } catch {
      return false;
    }
    return waitFor(() => {
      const n = now.current;
      return n.url === urlNow.current && !!n.plan && n.frames.filter(isDrawn).every((f) => n.checks.store.get().has(storeKey(f)));
    }, Math.max(0, until - performance.now()));
  };
  /** Check all as it is now: running or not, how far, and the counts of everything the page holds. */
  const checkAllNow = (): CheckAllState => {
    const { state, total } = runInScope(allRun.current, now.current.allScope);
    const job = now.current.checks.job;
    const done = state === "done" ? total : (job?.done ?? 0);
    return { state, running: state === "starting" || state === "running", done, total, summary: summarize(now.current.held()) };
  };
  const relayPage = (): RelayPage => ({
    url: () => now.current.url,
    open: async (change) => {
      const n = now.current;
      if (change.w && change.w !== SURFACES_ID && !n.catalog.some((m) => m.id === change.w)) throw new Error(`no widget ${change.w}`);
      if (change.layout && !SCREEN_LAYOUTS.some((l) => l.id === change.layout)) throw new Error(`no layout ${change.layout}: ${SCREEN_LAYOUTS.map((l) => l.id).join(", ")}`);
      const patch = patchOf(change);
      const next = applyPatch(n.url, patch);
      // other data loads the page again: the answer goes first
      if (navigationOf(n.url, next) === "reload") return { state: { ...next, panel: formatPanel(next.panel ?? n.panel ?? DEFAULT_PANEL), reloading: true }, after: () => now.current.set(patch) };
      n.set(patch);
      const moved = urlNow.current;
      await waitFor(() => now.current.url === moved && !!now.current.plan, RELAY_MS);
      return { state: stateNow() };
    },
    checkVisible: async () => {
      const until = performance.now() + RELAY_MS;
      await gate.wait(RELAY_READY_MS);
      await visibleChecked(Math.max(0, until - performance.now()));
      return summarize(shownNow());
    },
    startCheckAll: () => {
      const running = !!now.current.checks.job || checkAllNow().running;
      // a Check all the owner or an earlier call started is joined, not started again; its end is read with qa_findings
      if (!running) void now.current.checkAll().catch(() => undefined);
      const { summary: _, ...progress } = checkAllNow();
      return { started: !running, ...progress };
    },
    findings: (opts) => ({ state: stateNow(), findings: [...shownNow(), ...(opts?.looks ? looksNow() : [])].map(plainFinding), text: claudeText(now.current.claudeContext()), all: checkAllNow() }),
    shot: () => ({ command: reproCommand(now.current.reproState()), frames: frameList(now.current.frames) }),
    frames: () => now.current.frames.filter(isDrawn),
    reloaded: () => watchNow.current.reloadedNow.current,
    capture: (frameKey, timeoutMs) => captureFrame(frameKey, timeoutMs === undefined ? {} : { timeoutMs }),
    ...(isQaWindow() ? { captureAs } : {}),
  });
  // the QA window takes a tab's picture (`qa_capture`): it moves to the tab's address (another data or other test levers load it again,
  // and the server asks once more when it is back), draws the frame's tweaks, takes the frame with the page's marks off it, and puts the
  // tweaks back. A capture over what the answer carries is scaled down here, as the image store would.
  const captureAs = async ({ frameKey, search, tweaks = [], timeoutMs }: CaptureAsk): Promise<Capture> => {
    const want = parseQaUrl(search);
    if (want.data !== now.current.url.data || leverQuery(search) !== leverQuery(window.location.search)) {
      window.location.assign(`${window.location.pathname}${search}`);
      return new Promise<Capture>(() => {});
    }
    flushSync(() => now.current.set({ ...want, panel: want.panel, free: want.free }));
    const moved = urlNow.current;
    await waitFor(() => now.current.url === moved && !!frameBox(frameKey), RELAY_MS);
    await visibleChecked(RELAY_MS);
    const box = frameBox(frameKey);
    if (!box) return { ok: false, why: `${frameKey} is not drawn in Widget QA's window` };
    const drawn = applyOverlay(box, tweaks);
    if ("problem" in drawn) return { ok: false, why: drawn.problem };
    try {
      const shot = await whileCapturing(() => captureFrame(frameKey, timeoutMs === undefined ? {} : { timeoutMs }));
      return shot.ok ? { ...shot, png: (await fitImage(shot.png)).png } : shot;
    } finally {
      drawn.undo();
    }
  };
  const claude = useClaudeChannel(relayPage);
  // a proposal is on the note it names, as the note was then: a note rewritten since makes it stale (the server refuses its confirm too)
  // the notes the server proposes on and marks: the app's, or the dev page's repo file that `npm run dev:server` gives it
  const sharesNotes = notesKind === "app" || notesKind === "dev";
  const proposalOf = (f: Finding) => {
    const proposal = claude.proposals.find((p) => p.noteKey.widget === f.widget && p.noteKey.span === (f.evidence ?? "*"));
    if (!proposal) return undefined;
    const current = noteIn(notesFile, f.widget, f.evidence ?? "*");
    // the server's test (qa_notes.rs `same_note`): text, status and where it was seen. Read-only notes are not the ones proposed on,
    // so nothing reads stale there (Confirm waits instead)
    const same = !!current && noteText(current) === noteText(proposal.note) && noteStatus(current) === noteStatus(proposal.note) && (noteAt(current) ?? "") === (noteAt(proposal.note) ?? "");
    return { proposal, stale: sharesNotes && !same };
  };
  // the server marks the note in its store: the app's, or under dev the repo's when it was started for the dev page (`npm run dev:server`;
  // a server that was not has no such note, so Claude's qa_resolve is refused there and no proposal comes)
  const settle = async (p: Proposal, action: "confirm" | "reject") => {
    const { widget, span } = p.noteKey;
    try {
      const settled = await settleProposal(p.id, action);
      if (settled.notes) notesStore.adopt(settled.notes);
      claude.setProposals(settled.proposals);
      setNotice(action === "confirm" ? `Marked ${widget} ${span} fixed, as Claude proposed.` : `Kept ${widget} ${span} open.`);
    } catch (e) {
      setNotice(`Not done: ${(e as Error).message}`);
    }
  };

  // a frame with a tweak on it is not checked: it would read the what-if, not the widget. `recheck` asks again once the tweaks are put back
  // a zoomed Sizes checks an unscaled copy of each frame (SizesCanvas `Measured`): the copy waits while its frame has a tweak, and is the
  // one checked again once the tweaks go
  const heldBox = (b: HTMLElement) => tweaksNow.current.holds(b) || (!!b.closest("[data-qa2-measured]") && tweaksNow.current.holdsFrame(b.getAttribute("data-qa2-box") ?? ""));
  const onBox = useCallback<OnBox>((frame, box) => checks.onBox(frame, () => ((b) => (b && !heldBox(b) ? b : null))(box())), [checks.onBox]);
  const recheck = (boxes: readonly HTMLElement[]) => {
    for (const shown of boxes) {
      const key = shown.getAttribute("data-qa2-box") ?? "";
      const box = document.querySelector<HTMLElement>(`[data-qa2-measured] [data-qa2-box="${CSS.escape(key)}"]`) ?? shown;
      const frame = box.isConnected ? frames.find((f) => f.key === key) : undefined;
      if (frame) checks.onBox(frame, () => (box.isConnected ? box : null));
    }
  };

  const view: StageView = {
    data: url.data,
    appearance: worn.appearance,
    settings: LEVERS.settings,
    revision: revisionOf,
    onBox,
    found: (f) => [...(checked.get(storeKey(f))?.findings ?? []), ...notes.filter((n) => n.frameKey === f.key)],
    checked: (f) => checked.has(storeKey(f)),
    selected,
    onSelect: (key) => set({ sel: key }),
    capturing,
    markup: {
      draft,
      tool,
      target: composing?.target.frame?.key,
      hidden: capturing,
      onBox: (frameKey, box) => setDraft((d) => ({ ...(d?.frameKey === frameKey ? d : {}), frameKey, box })),
      onArrow: (frameKey, arrow) => setDraft((d) => ({ ...(d?.frameKey === frameKey ? d : {}), frameKey, arrow })),
    },
  };
  const pickedLive = picked?.el.isConnected ? picked : null;
  // one card per cause: the engine's grouping of what is shown, except on the design widget in a design scene (its fixture groups)
  const real = cardsOf(findings, labels);
  const designed = design.findings({ widget: mod?.id, canvas: url.canvas, frames, view, draft, selected, onSelectFrame: (key) => set({ sel: key }) });
  // Accept writes an `accept:` entry per member still open, Reopen takes them back: one batch, so the store takes all of it or none
  const acceptCause = (g: FindingGroup, reason: string) => {
    const edits = (real.causes.get(g.id)?.members ?? []).filter((m) => !m.accepted).map((m) => acceptEdit(m, reason));
    if (edits.length) void commit({ edits }, `Accepted ${g.title}.`);
  };
  const reopenCause = (g: FindingGroup) => {
    const edits = (real.causes.get(g.id)?.members ?? []).filter((m) => m.accepted).map(reopenEdit);
    if (edits.length) void commit({ edits }, "Reopened.");
  };
  const cell = panel ? cellPx(panel) : undefined;
  const context = !panel || !cell ? "" : url.canvas === "screen" ? `page ${plan?.screen?.page ?? url.page} of ${pageNames(plan).length || "…"} · cells ${Math.round(cell.w)}×${Math.round(cell.h)} · gap ${panel.gap}` : `${mod?.id ?? ""} · cells ${Math.round(cell.w)}×${Math.round(cell.h)}${url.canvas === "free" ? " · drag the corner" : ""}`;
  // Sizes' header: the rule that picked the sizes (the engine's frames say how many are the owner's screens), the Classic toggle (`sizes=classic`) and, in design, the zoom
  const fromScreens = design.screenSizes ?? frames.filter((f) => f.onScreen).length;
  const cells = cell ? `${Math.round(cell.w)}×${Math.round(cell.h)} cells` : "";
  const sizesRule = url.classic ? `Classic sizes · the fixed list at ${cells}` : url.spans.length ? `Sizes as asked (spans=) at ${cells}` : `Sizes for ${cells}${fromScreens ? ` · ${fromScreens} from your screens` : ""}`;
  const sizesHeader: SizesHeaderState = { rule: sizesRule, classic: url.classic, onClassic: (c) => set({ classic: c }), ...design.zoom };
  const chrome = useChromeScheme();
  // the note composer, the same in a card being edited and under the list: its markup tools need a frame to draw on, its images the image store
  const composer = (c: { target: NoteTarget; card?: string }) => {
    const mine = c.target.frame && draft?.frameKey === c.target.frame.key ? draft : undefined;
    const control = (shape: "box" | "arrow"): ToolControl => ({ has: !!mine?.[shape], drawing: tool === shape, onToggle: () => setTool((t) => (t === shape ? undefined : shape)), onClear: () => (setDraft((d) => d && { ...d, [shape]: undefined }), setTool(undefined)) });
    const was = noteIn(notesFile, c.target.widget, c.target.key);
    return (
      <NoteComposer key={c.card ?? `${c.target.widget} ${c.target.key}`} target={c.target} initial={noteText(was ?? "")} readOnly={readOnly} onSave={(text, held) => void saveNote(c, text, held)} onCancel={() => setComposing(undefined)} box={c.target.frame ? control("box") : undefined} arrow={c.target.frame ? control("arrow") : undefined} anchor={pickedIn(c) ? partName(pickedIn(c)!.el, pickedIn(c)!.box).name : was ? noteExtras(was).anchor?.part : undefined} images={readOnly ? undefined : (was ? (noteExtras(was).images ?? []) : [])} busy={saving} />
    );
  };
  return (
    <QaScreen theme={worn} fx="" script>
      <div data-qa2="" data-qa2-relay={claude.status === "on" ? (claude.live ? "open" : "closed") : claude.status} className="relative grid h-screen grid-rows-[auto_minmax(0,1fr)_auto] bg-ui-app font-ui text-ui-1" style={chrome}>
        <div>
          <ContextBar panel={panel ?? DEFAULT_PANEL} screens={screens} onPanel={(p) => set({ panel: p })} look={url.look} variant={url.variant} looks={qaLookIds()} variants={worn.variants} noLook={url.canvas === "screen" ? "Own" : "None"} onLook={(look, variant) => set({ look, variant })} data={url.data} onData={(data) => set({ data })} lookMissing={worn.missing ? url.look : ""} job={checks.job} ready={ready} listed={query.trim() ? listed.length : undefined} onCheckAll={toggleCheckAll} total={heldNow.length} onCopy={copy} onCopyAll={copyAll} copyOpen={design.copyOpen} onSend={() => setSending(true)} menu={<NotesMenu kind={notesKind} onExport={exportNotes} onImport={notesKind === "app" ? (f) => void importNotes(f) : undefined} />} />
          <LiveStrip reloaded={watch.reloaded} activity={claude.activity} lastCall={claude.lastCall} proposals={claude.proposals} onProposal={(p) => set(noteRowPatch({ widget: p.noteKey.widget, key: p.noteKey.span }, url.canvas))} onReject={(p) => void settle(p, "reject")} />
          <PictureHint activity={claude.activity} inWindow={isQaWindow()} windowTakes={windowCapture()}onOpen={() => void openQa({ w: mod?.id, look: url.look })} />
        </div>
        {sending && <SendToClaude context={contextText(claudeContext(), reproCommand(reproState()))} notes={refsWithExtras(findings, notesFile)} channel={claude.status} onClose={() => setSending(false)} />}
        <div className="grid min-h-0 grid-cols-[13.5rem_minmax(0,1fr)_20rem]">
          <WidgetList sections={sections} query={query} onQuery={setQuery} search={search} current={url.canvas === "screen" ? "" : (mod?.id ?? "")} status={(id) => listStatus(perWidget.get(id), notesFile[id], belowKeys.get(id))} counts={countsFor} sort={sort} onSort={setSort} onPick={(w) => set({ w, ...(url.canvas === "screen" && w !== SURFACES_ID ? { canvas: "sizes" as const } : {}) })} />
          <Stage canvas={url.canvas} onCanvas={(canvas) => set({ canvas })} context={context} bare={wornBackground(worn)} screen={url.canvas === "screen" ? { layout, onLayout: (l) => set({ layout: l, page: 1 }), page: plan?.screen?.page ?? url.page, pages: pageNames(plan), onPage: (page) => set({ page }) } : undefined}>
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
          <aside className="flex min-h-0 flex-col border-l border-ui-subtle bg-ui-chrome">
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
        <footer className="flex items-center gap-4 border-t border-ui-subtle bg-ui-chrome px-4 py-1.5 text-micro text-ui-3">
          <span>/ search · j/k widget · ←/→ frame · n note · c check all · C send to Claude · p pick · 1/2/3/4 canvas · Esc clear</span>
          <span className="flex-1" />
          <span className="truncate font-ui-mono">{hrefOf(url).replace(window.location.pathname, "")}</span>
        </footer>
      </div>
    </QaScreen>
  );
}
