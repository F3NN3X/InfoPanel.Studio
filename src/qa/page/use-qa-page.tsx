import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { DEFAULT_DEPS } from "@/lib/preview-data";
import { isQaWindow } from "@/qa/capture/host";
import { modules } from "@/modules";
import { filterModules, groupByCategory, SURFACES_MODULE } from "@/qa/data/catalog";
import { captureFrame, capturePathHere, type Capture } from "@/qa/capture";
import { fitImage, putFitted } from "@/qa/capture/images";
import { applyOverlay } from "@/qa/capture/overlay";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import { notesStore } from "@/qa/data/notes-store";
import { namedUserModules, useUserWidgets } from "@/qa/data/packages";
import { sensorsOf } from "@/qa/data/sensors";
import { CHECK_ALL_AT_ONCE, cellPx, DEFAULT_PANEL, formatPanel, freeNoteKey, lookFindings, motionQuiet, noteAt, noteStatus, noteText, parseQaUrl, plainFinding, planFree, readLooks, planScreen, planSizesBy, planSurfaces, SCREEN_LAYOUTS, SURFACES_ID, summarize, type Finding, type Frame, type LookKind, type Mounted, type Plan, type QaUrl, withAccepted, writtenNote, acceptEdit, reopenEdit } from "@/qa/engine";
import { noteExtras } from "@/qa/engine/notes-file";
import { NOTES_SCREEN_CARD } from "./notes-view";
import { adoptionOptions } from "@/qa/look/adoption";
import { registerQaPacks, useQaTheme } from "@/qa/look/theme";
import { patchOf } from "./api";
import { settleProposal, type InboxItem, type NoteRef, type Proposal } from "./channel";
import { useSends } from "./AgentTab";
import { agentAllText, agentText, copyText, frameList, reproCommand, type AgentContext, type ReproState } from "./agent";
import { cardsOf, type Cards } from "./cards";
import { SCENE_TAB, useDesign, type SceneStart } from "./design/host";
import type { FindingGroup } from "./design/fixtures";
import { byWidget, countsOf, scopeFindings, scopeNotes, sortSections, type ListSort } from "./filters";
import { defaultFree } from "./FreeCanvas";
import { breaksOf, freeDiff, sampleOf, withSamples, type FreeSample } from "./free-log";
import type { OnBox } from "./FrameBox";
import { anchorOf, partName } from "./pick";
import type { Picked } from "./PickLayer";
import { draftOf, extrasOf, type Taking } from "./note-extras";
import type { MarkupDraft, MarkupTool } from "./MarkupOverlay";
import type { CanvasTool } from "./CanvasTools";
import type { RightTab } from "./RightCard";
import { takeTweakPictures, tweakDiff, tweakNote } from "./tweak-note";
import { useTweaks } from "./tweaks";
import { useWatch } from "./watch";
import { buildRun, runsStore } from "./runs-store";
import { settingsStore } from "./settings-store";
import { LOOKS_SETTLE_MS, runConfigOf, type RunSnapshot } from "./run-config";
import { keyAction, ownsKeys, stepIn, type KeyAction } from "./keys";
import { findingFrame, frameLabels } from "./labels";
import { useChromeScheme } from "./light";
import type { MountAsk } from "./MountHost";
import { allNotes, anotherTarget, frameTarget, resolveSel, seenOn, widgetTarget, type NoteTarget } from "./note-targets";
import { NoteComposer, type Held, type ToolControl } from "./Notes";
import { checkScope, runInScope, type CaptureAsk, type CheckAllRunIn, type CheckAllState, type RelayPage } from "./relay";
import type { SizesHeaderState } from "./SizesCanvas";
import { createReadyGate, storeKey } from "./store";
import type { FrameActions, StageView } from "./tone";
import { subjectOf, framesFor, sizeRuleOf } from "./subject";
import { useListCounts } from "./list-order";
import { BUILD, usePageChecks } from "./use-checks";
import { adoptionOf, frameBox, framesOf, isDrawn, roundTripOf, viewsOf } from "./tools";
import { useAgentChannel } from "./use-agent";
import { applyPatch, hrefOf, leverQuery, navigationOf, parseView, type QaView } from "./url-state";
import { useUserScreens } from "./user-screens";
import { useQaNotes, noteIn } from "./use-qa-notes";
import { CATEGORIES, EMBED, LEVERS, READY_MS, RELAY_MS, RELAY_READY_MS, START, pageNames, readLooksOf, waitFor } from "./qa-env";
import { parseCompare, type CompareState } from "./compare-model";

/** The page's state and logic: URL, plan, frames, checks, notes, the agent channel, tweaks, watch, pick and `window.__qa2`; `QaLayout` only draws it. */
export function useQaPage() {
  const [url, setUrl] = useState(START);
  const urlNow = useRef(url);
  urlNow.current = url;
  const set = useCallback((patch: Partial<QaUrl>) => {
    const prev = urlNow.current;
    const next = applyPatch(prev, patch);
    const nav = navigationOf(prev, next);
    // an embedded page (a Compare column) is set by its address alone: it writes none, and does not reload
    if (EMBED) {
      urlNow.current = next;
      return setUrl(next);
    }
    if (nav === "reload") return window.location.assign(hrefOf(next));
    window.history[nav === "push" ? "pushState" : "replaceState"](null, "", hrefOf(next));
    urlNow.current = next;
    setUrl(next);
  }, []);
  // the icon rail's view (`view=`), kept beside the state `__qa2` reads
  const [pageView, setPageViewState] = useState(() => parseView(window.location.search));
  // Compare's own state (`cmp=`, `cols=`), written to the address while its screen is open
  const [cmp, setCmpState] = useState(() => parseCompare(window.location.search));
  const cmpNow = useRef(cmp);
  cmpNow.current = cmp;
  const setPageView = useCallback((v: QaView, next?: CompareState) => {
    if (next) {
      cmpNow.current = next;
      setCmpState(next);
    }
    window.history.pushState(null, "", hrefOf(urlNow.current, window.location, v, cmpNow.current));
    setPageViewState(v);
  }, []);
  const setCmp = useCallback((next: CompareState) => {
    cmpNow.current = next;
    setCmpState(next);
    window.history.replaceState(null, "", hrefOf(urlNow.current, window.location, parseView(window.location.search), next));
  }, []);
  useEffect(() => {
    if (EMBED) return;
    const back = () => {
      setUrl(parseQaUrl(window.location.search));
      setPageViewState(parseView(window.location.search));
      setCmpState(parseCompare(window.location.search));
    };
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
  const { modules: users, revisions: served, read: usersRead } = useUserWidgets();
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
  // Check all and ready() wait for the saved screens too: they add the sizes each widget has on them (`ownerSizes`), also when the address
  // names the Panel and the frames are drawn without them. An embed draws the one frame its address names, so it needs none.
  const settled = ready && (EMBED || !!screens);
  useEffect(() => gate.set(settled), [settled]);
  // Check all takes every listed widget, so it waits for the server's own as well (`ready()` is about the frames drawn now)
  const [listGate] = useState(createReadyGate);
  useEffect(() => listGate.set(settled && usersRead), [settled, usersRead]);

  const { notesFile, notesKind, notesProblem, readOnly, loadingNotes, notice, setNotice, commit, exportNotes, importNotes } = useQaNotes();
  const [composing, setComposingState] = useState<{ target: NoteTarget; card?: string }>();
  // the right card's tab: a note being written opens Notes in the same render, so its field is there to take the focus; Pick opens Inspect
  const [tab, setTab] = useState<RightTab>(SCENE_TAB);
  const setComposing = useCallback((c: { target: NoteTarget; card?: string } | undefined) => {
    if (c && !c.card) setTab("notes");
    setComposingState(c);
  }, []);
  const composingNow = useRef(composing);
  composingNow.current = composing;
  // the list's order, the picker, the tweaks, a note's box; the design states (`design=`) are the host's (`design/host.tsx`)
  const [sort, setSort] = useState<ListSort>("category");
  const sceneStart = useRef<() => SceneStart>(undefined);
  const design = useDesign(() => sceneStart.current!());
  const [picking, setPicking] = useState(design.picking);
  const [picked, setPicked] = useState<Picked | null>(null);
  // the finding card the owner chose: its element is boxed on the selected frame
  const [focus, setFocus] = useState(() => design.startFocus ?? "");
  // what is drawn on the frame a note is written from (4.2), the tool a drag draws with, and the moment a capture is taken (the marks come off)
  const [draft, setDraft] = useState<MarkupDraft | undefined>(design.draft);
  const [tool, setTool] = useState<MarkupTool>();
  // the tool rail's Hand, Zoom and Measure act on the canvas, not on a note
  const [stageTool, setStageTool] = useState<"hand" | "zoom" | "measure">();
  const stageToolNow = useRef(stageTool);
  stageToolNow.current = stageTool;
  const toolNow = useRef<(t: CanvasTool) => void>(() => undefined);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const tweaks = useTweaks();
  const tweaksNow = useRef(tweaks);
  tweaksNow.current = tweaks;
  // picking opens Inspect, unless a note is being written: its tab stays, the picked part becomes the note's anchor
  useEffect(() => void ((picking || picked) && !composingNow.current && setTab("inspect")), [picking, picked]);

  const catalog = useMemo(() => {
    const all = [SURFACES_MODULE, ...modules, ...users, ...namedUserModules([...LEVERS.module, url.w], users)];
    return LEVERS.module.length ? all.filter((m) => LEVERS.module.includes(m.id)) : all;
  }, [users, url.w]);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  // the rail screen shown registers the handler of its own keys here (`useScreenKeys`); it answers whether it took the key
  const screenKeys = useRef<(a: KeyAction) => boolean>(undefined);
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
  const watch = useWatch({ frames, store: checks.store, off: EMBED, revisions: hot, revise: (widgets, rev) => setHot((h) => new Map([...h, ...widgets.map((w): [string, string] => [w, rev])])) });
  const watchNow = useRef(watch);
  watchNow.current = watch;

  const notes = useMemo(() => scopeNotes(notesFile, frames, url.canvas === "screen" ? undefined : mod?.id), [notesFile, frames, url.canvas, mod]);
  const findings = scopeFindings([...frames.flatMap((f) => checked.get(storeKey(f))?.findings ?? []), ...notes], frames, notesFile);
  const labels = useMemo(() => frameLabels(frames), [frames]);
  const asked = resolveSel(findings.find((f) => f.id === url.sel)?.frameKey ?? (url.sel.includes("@") ? url.sel : ""), frames);
  // Free draws one frame, and it is the subject: selected on open, on switching to Free and after a drag (its key follows its size)
  const selected = url.canvas === "free" && !frames.some((f) => f.key === asked) ? (frames[0]?.key ?? "") : asked;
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
  // waits for the Panel, the Look, the saved screens and the server's widgets (a page still loading would read clean); then the page as it is by then
  // Check all's run as the agent reads it: set before the wait for the Panel and the Look, so a run that has not started its job yet reads as
  // starting, never as a clean finish; done only once every frame has a result, cancelled when the job was (`c`, or the scope changed)
  // and the scope it checked: a later change of Panel, Look, data, spans or widget list reads it as idle (`runInScope`)
  const allRun = useRef<CheckAllRunIn>({ state: "idle", total: 0, scope: "" });
  const checkAll = async (onProgress?: (done: number, total: number) => void, only?: readonly string[]) => {
    // a Check all already running is joined, not recorded twice: its own caller records it
    const joined = !!now.current.checks.job;
    allRun.current = { state: "starting", total: 0, scope: "" };
    const looksRead = new Map<string, Finding[]>();
    let reached = { done: 0, total: 0 };
    let startedAt = Date.now();
    let snapshot: RunSnapshot | undefined;
    try {
      await listGate.wait(READY_MS);
      const n = now.current;
      // Check surfaces (the Surfaces canvas's button) is Check all over the app's surfaces alone: it is not the whole page's run the agent reads
      const pool = only ? n.listed.filter((m) => only.includes(m.id)) : n.listed;
      const frames = pool.flatMap((m) => framesFor(m, n.panel!, sizeRuleOf(n.url, n.screens, m.id)));
      allRun.current = { state: "running", total: frames.filter((f) => !f.below && !f.placeholder).length, scope: only ? checkScope(scopeKey, n.url.classic ? "classic" : n.url.spans, pool.map((m) => m.id)) : n.allScope };
      startedAt = Date.now();
      snapshot = { frames, listed: pool, config: runConfigOf(n.url, n.panel!) };
      const complete = await n.checks.checkAll(frames, readingLooks(mount, looksRead), (done, total) => ((reached = { done, total }), onProgress?.(done, total)));
      allRun.current = { ...allRun.current, state: complete ? "done" : "cancelled" };
      if (complete && !joined) await readCachedLooks(frames, looksRead);
      if (!joined) recordRun(snapshot, looksRead, startedAt, complete ? undefined : Math.round((reached.done / Math.max(1, reached.total)) * 100));
    } catch (e) {
      allRun.current = { ...allRun.current, state: "cancelled" };
      throw e;
    }
    return summarize(now.current.held());
  };
  // the looks reads of a frame, taken when its Check all check is done and its box is still drawn (`unmount` comes after the check)
  const readingLooks = (draw: (frame: Frame) => Promise<Mounted>, into: Map<string, Finding[]>) => async (frame: Frame): Promise<Mounted> => {
    const m = await draw(frame);
    return {
      ...m,
      unmount: () => {
        try {
          into.set(frame.key, lookFindings(frame, readLooks(m.box, frame.widget)));
        } catch {
          // a box already gone reads none
        }
        m.unmount?.();
      },
    };
  };
  // a frame the cache answered was not drawn by the run: drawn now, a settle later, for its looks reads
  const readCachedLooks = async (frames: readonly Frame[], into: Map<string, Finding[]>) => {
    const todo = frames.filter((f) => !f.below && !f.placeholder && !into.has(f.key));
    for (let i = 0; i < todo.length; i += CHECK_ALL_AT_ONCE) {
      await Promise.all(
        todo.slice(i, i + CHECK_ALL_AT_ONCE).map(async (frame) => {
          const m = await mount(frame);
          try {
            await new Promise((r) => setTimeout(r, LOOKS_SETTLE_MS));
            into.set(frame.key, lookFindings(frame, readLooks(m.box, frame.widget)));
          } finally {
            m.unmount?.();
          }
        })
      );
    }
  };
  // a finished (or cancelled) Check all kept in the browser's run history: the widgets it covered and what the page holds for them
  const recordRun = (snap: RunSnapshot, looksRead: ReadonlyMap<string, Finding[]>, startedAt: number, cancelled?: number) => {
    const store = checks.store.get();
    const done = snap.frames.filter((f) => !f.below && !f.placeholder && store.has(storeKey(f)));
    const keys = new Set(done.map((f) => f.key));
    const covered = snap.listed.filter((m) => done.some((f) => f.widget === m.id));
    const ids = new Set(covered.map((m) => m.id));
    const found = [...now.current.held().filter((f) => (f.kind === "note" ? ids.has(f.widget) : keys.has(f.frameKey))), ...[...looksRead].filter(([k]) => keys.has(k)).flatMap(([, l]) => l)];
    runsStore.add(buildRun({ at: Date.now(), startedAt, cancelled, config: snap.config, frames: done.length, widgets: covered.map((m) => ({ id: m.id, size: m.defaultSize ? `${m.defaultSize[0]}x${m.defaultSize[1]}` : "" })), findings: found }));
  };
  const toggleCheckAll = () => (checks.job ? checks.cancel() : void checkAll(undefined, url.canvas === "surfaces" ? [SURFACES_ID] : undefined).catch(() => undefined));
  const layoutName = SCREEN_LAYOUTS.find((l) => l.id === layout)?.name ?? layout;
  const agentContext = (): AgentContext => ({ scope: url.canvas === "screen" ? `${layoutName} page ${plan?.screen?.page ?? url.page}` : (mod?.id ?? ""), canvas: url.canvas, panel: panel ?? DEFAULT_PANEL, look: url.look, data: url.data, frames, findings, href: window.location.href, files: url.canvas === "screen" || !mod ? undefined : WIDGET_FILES[mod.id] });
  const reproState = (): ReproState => ({ canvas: url.canvas, widget: mod?.id ?? "", layout, page: plan?.screen?.page ?? url.page, panel: panel ?? DEFAULT_PANEL, look: url.look, variant: url.variant, data: url.data, spans: url.spans, classic: url.classic, free: url.canvas === "free" ? free : undefined });
  const copy = () => copyText(agentText(agentContext()));
  const heldNow = held();
  const copyAll = () =>
    copyText(
      agentAllText({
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
  // what the Compare screen adds to what Send to agent carries: its context and its differences table (set by the screen while it is open)
  const compareExtra = useRef("");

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
    if (ok) setTab("notes");
    else setNotice((n) => `${n} The tweak was put back.`);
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
  // a card id of the Notes screen is no finding: that screen closes its own
  const cardGone = !!composing?.card && !composing.card.startsWith(NOTES_SCREEN_CARD) && !findings.some((f) => f.id === composing.card);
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
  // Send to agent's "Keep it as a note": the message as a note of its own on the selected frame (else the widget), after any it holds,
  // so the send names a note the agent can propose fixed. Read-only notes, or nothing selected: none to keep.
  const keepTarget = readOnly || notesStore.kind() === "loading" ? undefined : (targets.frame ?? targets.widget);
  const keepAsNote = async (text: string): Promise<{ widget: string; key: string } | undefined> => {
    const target = keepTarget;
    if (!target) return undefined;
    const seen = target.frame && seenOn(target.frame, plan, layoutName);
    let key = target.key;
    const ok = await commit((file) => {
      key = freeNoteKey(Object.hasOwn(file, target.widget) ? file[target.widget] : undefined, target.key);
      return { module: target.widget, key, note: writtenNote(text, "open", undefined, seen) };
    }, "Saved as a note and sent.");
    return ok ? { widget: target.widget, key } : undefined;
  };
  // a frame that holds a note already: the send is about that note, and keeps no other
  const holdsNote = !!keepTarget && !!noteIn(notesFile, keepTarget.widget, keepTarget.key);
  const keep = keepTarget && { label: keepTarget.label, held: holdsNote, onKeep: holdsNote ? async () => ({ widget: keepTarget.widget, key: keepTarget.key }) : keepAsNote };

  // the keys and `__qa2` read the page as it is now, not as it was when they were installed
  const allScope = checkScope(scopeKey, url.classic ? "classic" : url.spans, listed.map((m) => m.id));
  const now = useRef({ url, panel, catalog, listed, mod, frames, plan, notes, selected, checks, adoption, set, held, checkAll, toggleCheckAll, noteKey, agentContext, reproState, allScope, screens, notesFile, pageView });
  now.current = { url, panel, catalog, listed, mod, frames, plan, notes, selected, checks, adoption, set, held, checkAll, toggleCheckAll, noteKey, agentContext, reproState, allScope, screens, notesFile, pageView };
  // j/k and the top bar's ‹ ›: the listed widget before or after this one
  const stepWidget = (by: 1 | -1) => {
    const n = now.current;
    const w = stepIn(n.listed.map((m) => m.id), n.mod?.id, by) ?? n.url.w;
    n.set({ w, ...(n.url.canvas === "screen" && w !== SURFACES_ID ? { canvas: "sizes" as const } : {}) });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const a = keyAction(e, ownsKeys(e.target), now.current.pageView);
      const n = now.current;
      if (!a) return;
      // a rail screen's own keys: the screen shown takes them (Enter on a button or a link is that control's own)
      if (a.type === "filter" || a.type === "row" || a.type === "column" || a.type === "differences" || a.type === "open" || a.type === "new-note") {
        if (a.type === "open" && e.target instanceof HTMLElement && e.target.closest("button, a, summary, select, [role='tab'], [role='radio'], [role='switch']")) return;
        if (!screenKeys.current?.(a)) return;
      } else if (a.type === "search") search.current?.focus();
      else if (a.type === "widget") stepWidget(a.by);
      else if (a.type === "frame") n.set({ sel: stepIn(n.frames.filter((f) => !f.below && !f.placeholder).map((f) => f.key), n.selected || undefined, a.by) ?? "" });
      else if (a.type === "check-all") n.toggleCheckAll();
      else if (a.type === "note") n.noteKey();
      else if (a.type === "send") setSending(true);
      else if (a.type === "pick") setPicking((on) => !on);
      else if (a.type === "tool") toolNow.current(a.tool);
      else if (a.type === "canvas") n.set({ canvas: a.canvas });
      else if (ownsKeys(e.target)) return;
      // Esc puts a canvas tool down before it clears anything
      else if (n.pageView === "widgets" && stageToolNow.current) setStageTool(undefined);
      // Esc leaves a rail screen for the widgets
      else if (n.pageView !== "widgets") setPageView("widgets");
      else n.set({ sel: "" });
      e.preventDefault();
    };
    // an embedded page has no keys: the page that holds it has them
    if (!EMBED) window.addEventListener("keydown", onKey);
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

  // The agent's commands run on the page as it is when each one comes (`now`), through its own state, store and engine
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
   * Waits for the Panel, the Look and the saved screens, then for every frame drawn to be checked and still, `ms` in all: whether they were. A change not drawn
   * yet (its URL set, the render that draws it to come) is not read as done on the frames before it. A frame drawn again over a check
   * already cached (a widget the stage showed before) is checked at once, while its arrival still runs: what reads it next waits for that.
   */
  const visibleChecked = async (ms: number): Promise<boolean> => {
    const until = performance.now() + ms;
    try {
      await gate.wait(ms);
    } catch {
      return false;
    }
    const checked = await waitFor(() => {
      const n = now.current;
      return n.url === urlNow.current && !!n.plan && n.frames.filter(isDrawn).every((f) => n.checks.store.get().has(storeKey(f)));
    }, Math.max(0, until - performance.now()));
    return checked && motionQuiet(() => document.querySelector<HTMLElement>("[data-qa2-canvas]"), { ms: Math.max(0, until - performance.now()) });
  };
  /** Check all as it is now: running or not, how far, and the counts of everything the page holds. */
  const checkAllNow = (): CheckAllState => {
    const { state, total } = runInScope(allRun.current, now.current.allScope);
    const job = now.current.checks.job;
    const done = state === "done" ? total : (job?.done ?? 0);
    return { state, running: state === "starting" || state === "running", done, total, summary: summarize(now.current.held()) };
  };
  // a picture this page takes itself (the native path: the QA window) is of its canvas: a rail screen (Agent, Notes…) keeps the frames
  // mounted but invisible, so a capture there would take that screen at the frame's place. The canvas is shown first, and stays. A tab
  // whose picture is taken elsewhere (the window, the dev server's copy) keeps its screen: that copy opens on the canvas (captureSearch).
  const showCanvas = async () => {
    if (now.current.pageView === "widgets" || capturePathHere() !== "native") return;
    flushSync(() => setPageView("widgets"));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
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
    findings: (opts) => ({ state: stateNow(), findings: [...shownNow(), ...(opts?.looks ? looksNow() : [])].map(plainFinding), text: agentText(now.current.agentContext()), all: checkAllNow() }),
    shot: () => ({ command: reproCommand(now.current.reproState()), frames: frameList(now.current.frames) }),
    frames: () => now.current.frames.filter(isDrawn),
    reloaded: () => watchNow.current.reloadedNow.current,
    capture: async (frameKey, timeoutMs) => {
      await showCanvas();
      return captureFrame(frameKey, timeoutMs === undefined ? {} : { timeoutMs });
    },
    ...(isQaWindow() ? { captureAs } : {}),
  });
  // the QA window takes a tab's picture (`qa_capture`): it moves to the tab's address (another data or other test levers load it again,
  // and the server asks once more when it is back), draws the frame's tweaks, takes the frame with the page's marks off it, and puts the
  // tweaks back. A capture over what the answer carries is scaled down here, as the image store would.
  const captureAs = async ({ frameKey, search, tweaks = [], timeoutMs }: CaptureAsk): Promise<Capture> => {
    await showCanvas();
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
  const agent = useAgentChannel(relayPage, !EMBED);
  // a proposal is on the note it names, as the note was then: a note rewritten since makes it stale (the server refuses its confirm too)
  // the notes the server proposes on and marks: the app's, or the dev page's repo file that `npm run dev:server` gives it
  const sharesNotes = notesKind === "app" || notesKind === "dev";
  const staleOf = (proposal: Proposal) => {
    const current = noteIn(notesFile, proposal.noteKey.widget, proposal.noteKey.span);
    // the server's test (qa_notes.rs `same_note`): text, status and where it was seen. Read-only notes are not the ones proposed on,
    // so nothing reads stale there (Confirm waits instead)
    const same = !!current && noteText(current) === noteText(proposal.note) && noteStatus(current) === noteStatus(proposal.note) && (noteAt(current) ?? "") === (noteAt(proposal.note) ?? "");
    return sharesNotes && !same;
  };
  const proposalOf = (f: Finding) => {
    const proposal = agent.proposals.find((p) => p.noteKey.widget === f.widget && p.noteKey.span === (f.evidence ?? "*"));
    return proposal && { proposal, stale: staleOf(proposal) };
  };
  // the server marks the note in its store: the app's, or under dev the repo's when it was started for the dev page (`npm run dev:server`;
  // a server that was not has no such note, so the agent's qa_resolve is refused there and no proposal comes)
  const settle = async (p: Proposal, action: "confirm" | "reject") => {
    const { widget, span } = p.noteKey;
    try {
      const settled = await settleProposal(p.id, action);
      if (settled.notes) notesStore.adopt(settled.notes);
      agent.setProposals(settled.proposals);
      setNotice(action === "confirm" ? `Marked ${widget} ${span} fixed, as the agent proposed.` : `Kept ${widget} ${span} open.`);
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

  // Mark fixed and the card's Fixed/Reopen: the note's text and `at` are the note's as it is when the write goes, never the card's copy
  const toggleNote = (f: Finding) => {
    const key = f.evidence ?? "*";
    const fixed = f.status === "fixed";
    void commit((file) => {
      const was = noteIn(file, f.widget, key);
      return was ? { module: f.widget, key, note: writtenNote(noteText(was), fixed ? "open" : "fixed", was) } : undefined;
    }, fixed ? "Reopened." : "Marked fixed.");
  };
  // the toolbar under the selected frame: the page's own actions at it
  const frameNote = selectedFrame && findings.find((f) => f.kind === "note" && f.frameKey === selectedFrame.key && f.status !== "fixed");
  const freeWidget = selectedFrame && url.canvas !== "free" && !selectedFrame.below && !selectedFrame.surface ? catalog.find((m) => m.id === selectedFrame.widget) : undefined;
  const toolbar: FrameActions | undefined =
    selectedFrame && !selectedFrame.placeholder
      ? {
          onNote: () => noteKey(),
          onAnother: another ? () => setComposing({ target: another }) : undefined,
          onPick: () => setPicking(true),
          onSend: () => setSending(true),
          onCompare:
            freeWidget && panel
              ? () => {
                  set({ w: freeWidget.id, sel: `${freeWidget.id}@${selectedFrame.span.cols}x${selectedFrame.span.rows}` });
                  setPageView("compare", { axis: "look", cols: [], key: "" });
                }
              : undefined,
          onFree:
            freeWidget && panel
              ? () => {
                  const size: [number, number] = [Math.round(selectedFrame.px.w), Math.round(selectedFrame.px.h)];
                  set({ canvas: "free", w: freeWidget.id, free: size, sel: planFree(freeWidget, panel, size).key });
                }
              : undefined,
          onFixed: frameNote ? () => toggleNote(frameNote) : undefined,
        }
      : undefined;
  // the notes this page sent to the agent (with a message), and whether the agent has read that message since: what a frame's note bubble says
  const [noteSent, setNoteSent] = useState<Readonly<Record<string, string>>>({});
  const [sendTick, setSendTick] = useState(0);
  const onSent = (item: InboxItem, refs: readonly NoteRef[]) => {
    setNoteSent((was) => ({ ...was, ...Object.fromEntries(refs.map((r) => [`${r.widget}|${r.key}`, item.id])) }));
    setSendTick((n) => n + 1);
  };
  const sends = useSends(agent, sendTick);
  const bubble = (f: Frame) => {
    const note = findings.find((n) => n.kind === "note" && n.frameKey === f.key && n.status !== "fixed");
    if (!note) return undefined;
    const sentId = noteSent[`${note.widget}|${note.evidence ?? "*"}`];
    const item = sentId ? sends.find((s) => s.id === sentId) : undefined;
    return { text: note.title, label: labels.get(f.key) ?? f.key, sent: item ? (item.read ? ("read" as const) : ("sent" as const)) : sentId ? ("sent" as const) : ("none" as const) };
  };
  const view: StageView = {
    bubble,
    data: url.data,
    appearance: worn.appearance,
    settings: LEVERS.settings,
    revision: revisionOf,
    onBox,
    found: (f) => [...(checked.get(storeKey(f))?.findings ?? []), ...notes.filter((n) => n.frameKey === f.key)],
    checked: (f) => checked.has(storeKey(f)),
    selected,
    onSelect: (key) => {
      setFocus("");
      set({ sel: key });
    },
    capturing,
    toolbar,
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
  // Free: the sizes checked this session (each once, in the order they were checked), what the size drawn gained and lost against the one before it,
  // and where each kind of finding turned up. Only sizes the checks read: nothing is swept.
  const [freeLog, setFreeLog] = useState<{ scope: string; samples: readonly FreeSample[] }>({ scope: "", samples: [] });
  const logScope = `${scopeKey}|${mod?.id ?? ""}`;
  useEffect(() => {
    if (url.canvas !== "free" || !mod) return;
    const read = [...checked.values()].filter((c) => c.frame.canvas === "free" && c.frame.widget === mod.id).map((c) => sampleOf(c.frame, c.findings));
    setFreeLog((was) => {
      const base = was.scope === logScope ? was.samples : [];
      const next = withSamples(base, read);
      return next === was.samples && was.scope === logScope ? was : { scope: logScope, samples: next };
    });
  }, [checked, logScope, url.canvas]);
  const freeSamples = freeLog.scope === logScope ? freeLog.samples : [];
  const freeNow = url.canvas === "free" && selectedFrame ? sampleOf(selectedFrame, findings.filter((f) => f.frameKey === selectedFrame.key)) : undefined;
  const diff = freeNow && checked.has(storeKey(selectedFrame!)) ? freeDiff(freeSamples, freeNow.key, freeNow.causes) : undefined;
  const freeDiffOf = diff && { from: diff.from, gone: diff.gone, fresh: new Set(real.items.filter((g) => diff.fresh.has(real.causes.get(g.id)?.key ?? "")).map((g) => g.id)) };
  const breaks = breaksOf(freeSamples);
  // Add to spans: the span of the free size joins the spans Sizes draws (spans=; with none asked, the ones Sizes draws now)
  const addSpan = (span: { cols: number; rows: number }) => {
    if (!mod || !panel) return;
    const base: [number, number][] = url.spans.length ? url.spans : planSizesBy(mod, panel, sizeRuleOf(url, screens, mod.id)).filter((f) => !f.placeholder).map((f): [number, number] => [f.span.cols, f.span.rows]);
    const next = [...base.filter(([c, r]) => c !== span.cols || r !== span.rows), [span.cols, span.rows] as [number, number]].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    set({ spans: next });
    setNotice(`Added ${span.cols}×${span.rows} to spans=; Sizes draws ${next.length} sizes.`);
  };
  const designed = design.findings({ widget: mod?.id, canvas: url.canvas, frames, view, draft, selected, onSelectFrame: (key) => set({ sel: key }) });
  // the selected finding on its frame: a finding the address names, or the card chosen, at the selected frame (the same cause there)
  const focused = (designed?.groups.items ?? real.items).find((g) => g.id === focus);
  const evidenceOf =
    findings.find((f) => f.id === url.sel && f.kind !== "note" && f.evidence) ??
    (focused && findings.find((f) => f.frameKey === selected && f.kind !== "note" && !!f.evidence && (f.part ? `${f.widget} › ${f.part}` : f.widget) === focused.part.name));
  // a design scene's fixture group has no element to measure: its own box, on the selected frame when the cause is there, else its first
  const fixtureAt = designed && focused?.evidence ? (focused.frames.find((f) => f.key === selected) ?? focused.frames[0]) : undefined;
  const stage: StageView = { ...view, evidence: evidenceOf ? { frameKey: evidenceOf.frameKey, id: evidenceOf.id, finding: evidenceOf } : fixtureAt && focused ? { frameKey: fixtureAt.key, id: focused.id, fixture: { ...focused.evidence!, severity: focused.severity } } : undefined };
  // Accept writes an `accept:` entry per member still open, Reopen takes them back: one batch, so the store takes all of it or none
  const acceptCause = (g: FindingGroup, reason: string, causes: Cards["causes"] = real.causes) => {
    const edits = (causes.get(g.id)?.members ?? []).filter((m) => !m.accepted).map((m) => acceptEdit(m, reason));
    if (edits.length) void commit({ edits }, `Accepted ${g.title}.`);
  };
  const reopenCause = (g: FindingGroup, causes: Cards["causes"] = real.causes) => {
    const edits = (causes.get(g.id)?.members ?? []).filter((m) => m.accepted).map(reopenEdit);
    if (edits.length) void commit({ edits }, "Reopened.");
  };
  // everything the page holds (the All scope of the findings), as Copy all reads it: its findings and frames' labels, one card per cause
  const everything = () => {
    const found = held();
    const shown = new Map([...checks.store.get().values()].map((c) => c.frame).concat(frames).map((f) => [f.key, f]));
    const names = frameLabels([...shown.values()]);
    const cards = cardsOf(found, names);
    return { findings: found, labels: names, cards };
  };
  const cell = panel ? cellPx(panel) : undefined;
  const context = !panel || !cell ? "" : url.canvas === "screen" ? `page ${plan?.screen?.page ?? url.page} of ${pageNames(plan).length || "…"} · cells ${Math.round(cell.w)}×${Math.round(cell.h)} · gap ${panel.gap}` : `${mod?.id ?? ""} · cells ${Math.round(cell.w)}×${Math.round(cell.h)}${url.canvas === "free" ? " · drag the corner" : ""}`;
  // Sizes' header: the rule that picked the sizes (the engine's frames say how many are the owner's screens), the Classic toggle (`sizes=classic`) and, in design, the zoom
  const fromScreens = design.screenSizes ?? frames.filter((f) => f.onScreen).length;
  const cells = cell ? `${Math.round(cell.w)}×${Math.round(cell.h)} cells` : "";
  const sizesRule = url.classic ? `Classic sizes · the fixed list at ${cells}` : url.spans.length ? `Sizes as asked (spans=) at ${cells}` : `Sizes for ${cells}${fromScreens ? ` · ${fromScreens} from your screens` : ""}`;
  const sizesHeader: SizesHeaderState = { rule: sizesRule, classic: url.classic, onClassic: (c) => set({ classic: c }) };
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
  // the looks reads of the frames drawn (the Looks chip, display only): read from the page once its checks have settled
  const [looks, setLooks] = useState<Finding[]>([]);
  const settledKey = `${frames.map((f) => f.key).join("|")}#${frames.filter((f) => checked.has(storeKey(f))).length}`;
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = looksNow();
      setLooks((was) => (was.length === next.length && was.every((f, i) => f.id === next[i].id) ? was : next));
    }, 400);
    return () => clearTimeout(timer);
  }, [settledKey]);
  // the tool rail: Select, Pick, the markup tools (they draw on a note's frame: with none being written, the selected frame's is started), Note
  const writing = !!composing && !composing.card;
  const canvasTool: CanvasTool = picking ? "pick" : stageTool ?? tool ?? (writing ? "note" : "select");
  const onTool = (t: CanvasTool) => {
    if (t === "hand" || t === "zoom" || t === "measure") {
      setPicking(false);
      setTool(undefined);
      return setStageTool((was) => (was === t ? undefined : t));
    }
    setStageTool(undefined);
    if (t === "select") {
      setPicking(false);
      setTool(undefined);
    } else if (t === "pick") {
      setTool(undefined);
      setPicking((on) => !on);
    } else if (t === "note") {
      setPicking(false);
      noteKey();
    } else {
      const here = composing && !composing.card && composing.target.frame;
      if (!here && (!targets.frame || notesStore.kind() === "loading")) return;
      if (!here) setComposing({ target: targets.frame! });
      setPicking(false);
      setTool((now) => (now === t ? undefined : t));
    }
  };
  toolNow.current = onTool;
  // a note being written or Pick takes the pointer back from Hand, Zoom and Measure
  useEffect(() => void ((composing || picking) && setStageTool(undefined)), [composing, picking]);
  const tools = { active: canvasTool, onTool, canDraw: !!targets.frame || !!(composing && !composing.card && composing.target.frame) };
  // Settings' display choices: which looks reads the Looks chip lists, and the live strip
  const prefs = useSyncExternalStore(settingsStore.subscribe, settingsStore.get);
  const shownLooks = useMemo(() => looks.filter((f) => prefs.reads[f.kind as LookKind] !== false), [looks, prefs.reads]);
  return { onSent, addSpan, freeBreaks: breaks, freeChecked: freeSamples.length, freeDiff: freeDiffOf, screenKeys, cmp, setCmp, compareExtra, prefs, tab, setTab, focus, setFocus, looks: shownLooks, toggleNote, staleOf, tools, stepWidget, pageView, setPageView, catalog, agent, chrome, worn, panel, screens, set, url, checks, ready, query, setQuery, listed, toggleCheckAll, heldNow, copy, copyAll, design, setSending, notesKind, exportNotes, importNotes, watch, settle, mod, sending, agentContext, reproState, findings, notesFile, sections, search, perWidget, belowKeys, countsFor, sort, setSort, context, layout, layoutName, plan, view: stage, asks, free, frames, sizesHeader, selected, labels, real, designed, acceptCause, reopenCause, everything, readOnly, loadingNotes, composing, setComposing, composer, noteIn, cardTarget, openNotes, fixedNotes, proposalOf, sharesNotes, targets, another, notesProblem, notice, selectedFrame, live, picking, setPicking, pickedLive, tweaks, saveTweak, recheck, capturing, setPicked, revisionOf, commit, keep };
}

/** What the page controller gives its layout. */
export type QaPage = ReturnType<typeof useQaPage>;
