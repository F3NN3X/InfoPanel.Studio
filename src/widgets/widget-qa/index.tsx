import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { modules } from "@/modules";
import { INSERT_CATEGORIES } from "@/components/studio/insert-panel";
import { THEME_PRESETS, pageMode, themeMode, themeVars } from "@/lib/theme";
import { CLASSIC_LOOK, DEFAULT_SKIN_LOOK } from "@/looks/ids";
import { TEMPLATE_MODULES } from "@/widgets/registry";
import { WIDGET_MERGES } from "@/lib/settings-migrate.v19";
import { Gallery, galleriesFor } from "./Gallery";
import { QaHelp } from "./Help";
import { TopBar, type BarPanel } from "./TopBar";
import { ChangesRow } from "./ChangesRow";
import { WidgetList } from "./WidgetList";
import { Inspector } from "./inspector";
import { useHiddenByIssues } from "./tally";
import { activeChanges } from "./changes";
import { copyText } from "./clipboard";
import { WidgetSection, type SectionChrome } from "./Section";
import { forceMountAll, mountAllSettled } from "./Frame";
import { prepareChecks } from "./checks";
import { zoneReport } from "./overlap";
import { overflowReport, type Issue } from "./probe";
import { allNotes } from "./notes";
import { cellSize, DEFAULT_STATE, focusScreen, frameRef, parseParams, parseSpans, placementSettings, serializeParams, widgetDataMap, widgetLinks, widgetSettingsMap, type QaState, type ScreenParams } from "./params";
import { ScreenView, useScreen } from "./ScreenView";
import { screenPage, screenZones } from "./screens";
import { namedUserModules, USER_CATEGORIES, useUserModules } from "./packages";
import { filterModules, framePlan, groupByCategory, layoutPlans, mergedModules, pickModules, viewPlans } from "./plan";
import { installDemoStreams } from "./demo-streams";
import { adoptionReport, adoptionText, lookColours, primePalettes, type CheckOptions, type FrameFlags } from "./adoption";
import { diffSnapshots, qaSnapshot, type QaSnapshot, type TripDiff } from "./round-trip";
import { Surfaces } from "./Surfaces";
import { claudeText, installConsole, type Now } from "./console";
import { QaScreen, qaLookIds, registerQaPacks, useQaTheme, wornBackground, type QaTheme } from "./theme";

/**
 * Dev-only oracle and reference page for the widget library (`?widget-qa`): every registered widget (or exactly the
 * `module=` ids) at a set of spans and in each of its views, rendered through the kiosk's own `placementContent` from
 * fixture sensors and demo streams, grouped by category. One top bar drives every placement and mirrors itself to the
 * URL (params in `./params.ts`); each widget links to itself alone and to its skin and surface galleries.
 * `window.__qaOverflow()` lists what pokes out of its zone or overlaps (see _docs/redesign/phase9/qa.md).
 */

// Fixture data (the default) also gives the streaming widgets their OBS, chat, mixer, Stream Deck and agents demo data;
// `data=live` reads the server's own streams.
const DATA_PARAM = new URLSearchParams(window.location.search).get("data");
if (DATA_PARAM !== "live") installDemoStreams(DATA_PARAM === "stress");
// The pack Looks: the user packs and theme packages the server holds (none ships with the app).
{
  const params = new URLSearchParams(window.location.search);
  let named: unknown;
  try {
    named = (JSON.parse(params.get("settings") ?? "{}") as { lookId?: unknown }).lookId;
  } catch {
    // settings that are not JSON name no pack
  }
  void registerQaPacks([params.get("look"), named]);
}

/** The merged-away widgets, drawn as their placements migrate (`mergedModules`). */
const MERGED = mergedModules(TEMPLATE_MODULES);
/** Each merged-away widget's id, to the title of the widget it merged into (the widget list marks them). */
const MERGED_INTO: ReadonlyMap<string, string> = new Map(WIDGET_MERGES.map((m) => [m.from, TEMPLATE_MODULES.find((t) => t.id === m.to)?.title ?? m.to]));

/** Drawn after the widget sections while staying before them in the DOM (an inline style: the page adds no class to the app's CSS). */
const AFTER_WIDGETS: CSSProperties = { order: 1 };

// the built-ins' categories, then the widget packages' and the recipes' (`packages.ts`)
const CATEGORY_ORDER = [...INSERT_CATEGORIES.filter((c) => !["All", "Layouts", "My panels", ...USER_CATEGORIES].includes(c)), ...USER_CATEGORIES];

// The page the studio's render check frames (`pack-check.tsx`): no toolbar and no `__qa*` tools. A chunk of its own: it brings the
// pack loader, and in this chunk the loader would land before a widget's first measure and change the overflow runner's markup (the
// order of a style's properties).
const PACK_CHECK = new URLSearchParams(window.location.search).has("pack-check");
const PackCheck = lazy(() => import("./pack-check"));

/** The fonts the adoption check holds a worn pack's text to: its Look's faces, its pack faces and the family each of its CSS rules sets first; none for a Look that is not a pack. */
function packFonts(theme: QaTheme): string[] {
  const pack = theme.pack;
  if (!pack) return [];
  // the first family of each `font-family` its CSS sets is its own choice (Paper's labels: ui-monospace), as are its pack faces
  const named = [...(pack.css ?? "").matchAll(/font-family\s*:\s*([^;}]+)/g)].map((m) => m[1].split(",")[0].trim().replace(/^["']|["']$/g, ""));
  return [...new Set([...Object.values(pack.look.fonts ?? {}).filter((f): f is string => !!f), ...(pack.css?.match(/pack-[\w-]+/g) ?? []), ...named])];
}

/** Imports a pack folder or zip for this page only: checked as the studio's import checks it, worn as a candidate, never stored. */
async function importPack(files: FileList): Promise<{ id?: string; error?: string }> {
  const [{ checkImport, describeIssue, filesOfInput }, { wearCandidate }] = await Promise.all([import("@/looks/user-pack-import"), import("@/looks/user-packs")]);
  try {
    const report = checkImport(await filesOfInput(files));
    if (!report.ok) return { error: report.issues.filter((i) => i.severity === "error").map(describeIssue).join("; ") };
    const worn = wearCandidate(report.src);
    return worn ? { id: worn.id } : { error: "the pack could not be worn" };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * One widget's section under the Issues filter (`issues=1`): hidden once its checked frames all came back clean. It re-renders on
 * its own as the tally flips, and its child is the same element, so the widget's frames never re-render for it (a re-render re-arms
 * each frame's settle and probe).
 */
function IssuesGate({ id, on, children }: { id: string; on: boolean; children: ReactNode }) {
  return <div hidden={useHiddenByIssues(id, on)}>{children}</div>;
}

function WidgetQa() {
  const [state, setState] = useState(() => parseParams(window.location.search));
  const [imported, setImported] = useState("");
  const [panel, setPanel] = useState<BarPanel | "">("");
  // the Look picker lists the server's packs once they are registered
  const [, setPacksIn] = useState(0);
  useEffect(() => void registerQaPacks().then(() => setPacksIn((n) => n + 1)), []);
  const apply = (input: QaState) => {
    // focus clears a screen view and Esc brings it back: the screen's params wait in the history entry meanwhile
    const { state: next, kept } = focusScreen(state, input, (window.history.state as { qaScreen?: ScreenParams } | null)?.qaScreen);
    // The demo streams are installed before anything mounts, so a change of data source loads the page again.
    if (next.data !== state.data) return window.location.assign(serializeParams(next) + window.location.hash);
    setState(next);
    window.history.replaceState(kept ? { qaScreen: kept } : null, "", serializeParams(next) + window.location.hash);
  };
  // The sections render after the browser's own jump to the hash, so jump once they exist (a copied frame link, a # link).
  useEffect(() => document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView({ block: "center" }), []);
  const theme = THEME_PRESETS.find((p) => p.name === state.theme);
  const worn = useQaTheme(state.look, state.lookVariant);
  // the colour and font checks run under a worn Look only, never Classic's: its colours are what the others are held to; under Classic
  // (and the default skin) the check reads contrast alone, which every Look is held to (docs/theming.md)
  const adoption = useMemo((): CheckOptions => (state.look && state.look !== CLASSIC_LOOK && state.look !== DEFAULT_SKIN_LOOK ? { colours: lookColours(worn.pack?.look, worn.pack?.css, worn.variant), fonts: packFonts(worn) } : { colours: [], fonts: [], contrastOnly: true }), [state.look, worn]);
  // a worn Look's colour check reads each card's palette: read for every frame of a batch at once (`primePalettes`)
  useEffect(() => {
    prepareChecks(adoption.contrastOnly ? undefined : primePalettes);
    return () => prepareChecks(undefined);
  }, [adoption.contrastOnly]);
  const spans = useMemo(() => parseSpans(state.spans), [state.spans]);
  const settings = useMemo(() => placementSettings(state), [state]);
  // the widget packages, recipes and code widgets the server holds, beside the built-ins (none on a server without them)
  const users = useUserModules(PACK_CHECK);
  const picked = useMemo(() => pickModules([...modules, ...MERGED, ...users, ...namedUserModules(state.module, users)], [...TEMPLATE_MODULES, ...MERGED, ...users], state.module).filter((m) => !state.noted || allNotes()[m.id]), [state.module, state.noted, users]);
  // focus mode (`focus=<id>`) draws that widget alone, inside the `module=` set
  const sections = useMemo(() => groupByCategory(state.focus ? picked.filter((m) => m.id === state.focus) : filterModules(picked, state.q), CATEGORY_ORDER), [picked, state.q, state.focus]);
  const live = state.data === "live";
  // the screen view (`screen=`) draws in place of the sections; focus mode draws the sections
  const screen = useScreen(state, live);
  const screenShown = !!state.screen && !state.focus;
  // the screen's widget zones, which its summary counts in place of the frames
  const zones = useMemo(() => (screenShown && screen && !("refused" in screen) ? screenZones(screenPage(screen.profile, state.page).view, live).filter((z) => !z.placeholder) : []), [screenShown, screen, state.page, live]);
  const shown = screenShown ? new Set(zones.map((z) => z.placement.module)).size : sections.reduce((n, s) => n + s.mods.length, 0);
  // the widget frames drawn: each shown widget's sizes at or over its minimum, its views and its layouts
  const frames = useMemo(() => (screenShown ? zones.length : sections.reduce((n, s) => n + s.mods.reduce((k, m) => k + framePlan(m, spans).filter((f) => !f.below).length + viewPlans(m).length + layoutPlans(m).length, 0), 0)), [screenShown, zones, sections, spans]);
  const help = useRef<HTMLDialogElement>(null);
  const bar = useRef<HTMLElement>(null);
  // the page's tools read the state as it is now, not as it was when they were installed
  const now = useRef<Now>({ state, adoption, variants: worn.variants, apply, modules: picked });
  now.current = { state, adoption, variants: worn.variants, apply, modules: picked };
  // Copy for Claude from the page reads the frames mounted now: it never mounts the rest (`__qa.copyForClaude()` does)
  const claude = (id?: string) => claudeText(now, id, true);
  // the frames' chrome (section headers, selection, the sizes under the minimum, focus mode); entering or leaving focus lands on the widget
  const chrome: SectionChrome = {
    below: state.below,
    onBelow: () => apply({ ...state, below: true }),
    focus: state.focus,
    onFocus: (id) => {
      const at = id || state.focus;
      apply({ ...state, focus: id });
      requestAnimationFrame(() => document.getElementById(at)?.scrollIntoView({ block: "start" }));
    },
    free: state.free,
    onFree: (size) => apply({ ...now.current.state, free: size }),
  };
  // each widget's own settings and data (`ws=`, `wdata=`), parsed once per change
  const ownSettings = useMemo(() => widgetSettingsMap(state), [state.ws]);
  const ownData = useMemo(() => widgetDataMap(state), [state.wdata]);
  const own = useMemo(() => (id: string) => ({ settings: ownSettings[id] ?? {}, data: ownData[id] ?? ("" as const) }), [ownSettings, ownData]);
  const view = { spans, cell: cellSize(state), gap: state.gap, live, eager: state.eager || !!state.module, settings, grid: state.grid, links: (id: string) => widgetLinks(state, id), frameRef: (id: string, key: string) => frameRef(state, id, key, `${window.location.origin}${window.location.pathname}`), appearance: worn.appearance, adoption, flagged: state.flagged, layouts: true, claude, chrome, own };
  const surfaceView = useMemo(() => ({ appearance: worn.appearance, live, adoption }), [worn.appearance, live, adoption]);
  useEffect(() => installTools(now), []);
  const galleryMod = state.gallery ? modules.find((m) => m.id === state.gallery) : undefined;
  const galleries = useMemo(() => galleriesFor(galleryMod), [galleryMod]);
  const style = theme ? ({ ...themeVars(theme.tokens), background: `hsl(${theme.tokens.background})`, color: `hsl(${theme.tokens.foreground})` } as CSSProperties) : undefined;
  // the palette's mode as the app writes it with the palette (applyTheme): a theme card reads it to ink itself, so the Paper palette's
  // white cards were drawn as dark ones without it
  const modes = theme ? { "data-mode": themeMode(theme.tokens), "data-page-mode": pageMode(theme.tokens) } : undefined;
  // a pack that draws the page (its stage) shows through, as on a kiosk; a page background is the frames column's own
  const pageBg = wornBackground(worn) ? "text-zinc-100" : "bg-ui-app text-zinc-100";
  const surfacesShown = state.surfaces && !state.module && !state.q && !state.focus;
  return (
    <QaScreen theme={worn} fx={state.fx} script={state.script}>
    <main className={`min-h-screen px-6 pb-10 ${pageBg}`} style={style} {...modes}>
      {/* The page's own chrome (`data-qa-ui`): on the studio's tokens, solid, never under a `[data-look]` element, so no worn Look or
          page background restyles it, and never an ancestor of the frames, whose inherited colour the theme check reads. */}
      <header ref={bar} data-qa-ui="" className="sticky top-0 z-10 -mx-6 space-y-2 border-b border-ui-subtle bg-ui-chrome px-6 py-2.5 font-ui text-ui-2">
        <TopBar
          state={state}
          widgets={shown}
          frames={frames}
          looks={qaLookIds()}
          variants={worn.variants}
          lookName={worn.name}
          flagsChecked={!!adoption}
          imported={imported}
          onImport={(files) =>
            void importPack(files).then(({ id, error }) => {
              setImported(error ? `refused: ${error}` : `imported ${id}`);
              if (id) apply({ ...now.current.state, look: id, lookVariant: "" });
            })
          }
          onChange={(patch) => apply({ ...state, ...patch })}
          onReset={() => apply({ ...DEFAULT_STATE })}
          onHelp={() => help.current?.showModal()}
          onCopyLink={() => copyText(window.location.href)}
          onMountAll={mountAllSettled}
          claude={() => claude()}
          screen={screen}
          panel={panel}
          onPanel={setPanel}
        />
        <ChangesRow changes={activeChanges(state, { look: worn.name, variant: worn.variants.find((v) => v.id === state.lookVariant)?.name })} onClear={(patch) => apply({ ...state, ...patch })} onReset={() => apply({ ...DEFAULT_STATE })} />
        <QaHelp dialog={help} />
      </header>
      {/* Three columns: the widget list, the frames, the inspector (shown while something is selected). The list's 264 px and its
          gap stand where each widget's info column stood, so the frames keep the width they had. */}
      <div className="flex items-start gap-6">
        <WidgetList state={state} sections={sections} merged={MERGED_INTO} surfacesShown={surfacesShown} flagsChecked={!!adoption} bar={bar} onChange={(patch) => apply({ ...state, ...patch })} />
        {/* The frames column carries the page background, so the chrome beside it keeps its own colours. The surfaces and the
            galleries stay first in the DOM (the adoption reports list frames in document order) and are drawn after the widgets. */}
        <div className="flex min-w-0 flex-1 flex-col self-stretch" style={style} {...modes}>
          {surfacesShown && (
            <div id="surfaces" className="scroll-mt-32" style={AFTER_WIDGETS}>
              <h2 className="mt-6 text-xs font-semibold uppercase tracking-wider opacity-70">Surfaces</h2>
              <Surfaces view={surfaceView} />
            </div>
          )}
          {/* in focus mode the widget's galleries are inline, under its frames */}
          <div id="galleries" className="scroll-mt-32 pt-4" style={AFTER_WIDGETS}>
            {!state.focus && galleries.map((g) => (
              <Gallery key={`${g.title}-${g.module}`} def={g} base={settings} cell={cellSize(state)} gap={state.gap} live={live} opened={!!galleryMod} />
            ))}
          </div>
          {screenShown && <ScreenView state={state} built={screen} live={live} worn={worn.appearance} adoption={adoption} />}
          {!screenShown && sections.map((s) => (
            <div key={s.id}>
              <h2 id={s.id} className="mt-6 scroll-mt-32 text-xs font-semibold uppercase tracking-wider opacity-70">
                {s.category}
              </h2>
              {s.mods.map((m) => (
                <IssuesGate key={m.id} id={m.id} on={state.issues}>
                  <WidgetSection mod={m} view={view} />
                </IssuesGate>
              ))}
            </div>
          ))}
        </div>
        <Inspector now={now} />
      </div>
    </main>
    </QaScreen>
  );
}

/** Lets a wear land: the pack's chunk, its CSS and the frames' measures (`mountAllSettled`), then a second for the pack's motion. */
async function settleWear(): Promise<void> {
  await new Promise((r) => setTimeout(r, 1500));
  await mountAllSettled();
  await new Promise((r) => setTimeout(r, 1000));
}

/**
 * The page's theme tools, beside `__qaOverflow`: `__qaAdoption(only)` (each frame's flags under the worn Look, or only the frames whose
 * name starts with `only`, and the report as text),
 * `__qaSetLook(look, variant)` and `__qaRoundTrip(look, variant)`: from the Look worn now (load the page with it, so it is a fresh
 * load), wear the other and come back, then list what stayed (`round-trip.ts`).
 */
function installTools(now: { current: Now }) {
  if (PACK_CHECK) return;
  window.__qaAdoption = (only) => {
    const o = now.current.adoption;
    const report = o ? adoptionReport(o, only) : [];
    return { look: now.current.state.look, report, text: o ? adoptionText(report) : "no Look but Classic's worn: load the page with look=<id>" };
  };
  window.__qaSetLook = async (look, lookVariant = "") => {
    flushSync(() => now.current.apply({ ...now.current.state, look, lookVariant }));
    await settleWear();
  };
  window.__qaRoundTrip = async (look, lookVariant = "") => {
    const { look: from, lookVariant: fromVariant } = now.current.state;
    await settleWear();
    const fresh = qaSnapshot();
    await new Promise((r) => setTimeout(r, 1500));
    const still = qaSnapshot();
    await window.__qaSetLook?.(look, lookVariant);
    await window.__qaSetLook?.(from, fromVariant);
    return { from: `${from || "none"}${fromVariant ? `/${fromVariant}` : ""}`, via: `${look || "none"}${lookVariant ? `/${lookVariant}` : ""}`, diff: diffSnapshots(fresh, qaSnapshot(), still) };
  };
  installConsole(now);
}

declare global {
  interface Window {
    __qaOverflow?: () => { module: string; span: string; issues: Issue[] }[];
    __qaMountAll?: () => Promise<boolean>;
    __qaAdoption?: (only?: string) => { look: string; report: FrameFlags[]; text: string };
    __qaSetLook?: (look: string, variant?: string) => Promise<void>;
    __qaRoundTrip?: (look: string, variant?: string) => Promise<{ from: string; via: string; diff: TripDiff }>;
    __qaSnapshot?: () => QaSnapshot;
  }
}

// Frames mount lazily. `__qaOverflow` mounts the rest itself so it always covers every figure, but
// widgets measure after mounting: `await __qaMountAll()` first (or load with `module=` / `eager=1`) to let them settle.
if (!PACK_CHECK) {
  window.__qaMountAll = mountAllSettled;
  window.__qaSnapshot = qaSnapshot;
  window.__qaOverflow = () => {
    flushSync(forceMountAll);
    return [...overflowReport(), ...zoneReport()];
  };
}

function PackCheckPage() {
  return (
    <Suspense fallback={null}>
      <PackCheck />
    </Suspense>
  );
}

export default PACK_CHECK ? PackCheckPage : WidgetQa;
