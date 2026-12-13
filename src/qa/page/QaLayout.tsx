import { useState } from "react";
import { isQaWindow, windowCapture } from "@/qa/capture/host";
import { CANVAS_NAME } from "./ContextBar";
import { ConfigureButton, ConfigurePopover } from "./Configure";
import { cellPx, DEFAULT_PANEL, formatPanel, planFree, SURFACES_ID } from "@/qa/engine";
import { AgentScreen } from "./AgentScreen";
import { CompareScreen } from "./CompareScreen";
import { NotesScreen } from "./NotesScreen";
import { RunsScreen } from "./RunsScreen";
import { SettingsScreen } from "./SettingsScreen";
import { QaScreen, qaLookIds, wornBackground } from "@/qa/look/theme";
import { contextText, copyText, reproCommand } from "./agent";
import { LiveStrip, PictureHint, SendToAgent } from "./AgentChannel";
import { ContextBar } from "./ContextBar";
import { countsText, listStatus, rowDot, tallyOf } from "./filters";
import { Footer } from "./Footer";
import { FrameList, frameStatus, surfaceGroups, zoneGroups } from "./FrameList";
import { LeaderLine } from "./LeaderLine";
import { Rail } from "./Rail";
import { FreeCanvas } from "./FreeCanvas";
import { RightCard } from "./RightCard";
import { PickLayer } from "./PickLayer";
import { refsWithExtras } from "./note-extras";
import { MountHost } from "./MountHost";
import { noteRowPatch } from "./note-targets";
import { NotesMenu } from "./Notes";
import { ScreenCanvas } from "./ScreenCanvas";
import { SizesCanvas, SizesHeader } from "./SizesCanvas";
import { Stage } from "./Stage";
import { SurfacesCanvas } from "./SurfacesCanvas";
import { hrefOf, type QaView } from "./url-state";
import { WidgetList } from "./WidgetList";
import { LEVERS, pageNames } from "./qa-env";
import type { QaPage } from "./use-qa-page";

/** What the top bar says on a rail screen, where the canvas steps are on Widgets. */
const VIEW_TITLE: Readonly<Record<QaView, { name: string; about: string } | undefined>> = {
  widgets: undefined,
  runs: { name: "Runs", about: "Check all results, kept per run" },
  compare: { name: "Compare", about: "One frame, side by side" },
  notes: { name: "Notes", about: "Every note on every widget" },
  agent: { name: "Agent", about: "Connection, sends and proposals" },
  settings: { name: "Settings", about: "Defaults and checks, for this browser" },
};

/** The page's regions, drawn from `useQaPage`'s state. */
export function QaLayout(q: QaPage) {
  const [configuring, setConfiguring] = useState(false);
  const { stepWidget, pageView, setPageView, catalog, agent, chrome, worn, panel, screens, set, url, checks, ready, query, setQuery, listed, toggleCheckAll, heldNow, copy, copyAll, design, setSending, notesKind, exportNotes, importNotes, watch, settle, mod, sending, agentContext, reproState, findings, notesFile, sections, search, perWidget, belowKeys, countsFor, sort, setSort, context, layout, layoutName, plan, view, asks, free, frames, sizesHeader, selected, labels, picking, setPicking, pickedLive, setPicked, capturing, revisionOf, setTab, tools } = q;
  const status = (id: string) => listStatus(perWidget.get(id), notesFile[id], belowKeys.get(id));
  const at = listed.findIndex((m) => m.id === mod?.id);
  const here = mod && { title: mod.title, status: rowDot(status(mod.id), countsFor(mod.id)), tip: countsText(countsFor(mod.id)), at: at + 1, of: listed.length };
  const switcher = here && at >= 0 ? here : undefined;
  // the breadcrumb chip over the canvas: the widget (a screen: its layout), the canvas and the selected frame
  const crumb = [url.canvas === "screen" ? layoutName : url.canvas === "surfaces" ? "App surfaces" : (mod?.id ?? ""), CANVAS_NAME[url.canvas], (labels.get(selected) ?? "").replace("x", "×")].filter(Boolean);
  return (
    <QaScreen theme={worn} fx="" script>
      <div data-qa2="" data-qa2-relay={agent.status === "on" ? (agent.live ? "open" : "closed") : agent.status} className="relative grid h-screen grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-ui-app font-ui text-ui-1" style={chrome}>
        <div>
          <ContextBar widget={switcher} onStep={stepWidget} canvas={url.canvas} onCanvas={(canvas) => set({ canvas })} panel={panel ?? DEFAULT_PANEL} screens={screens} onPanel={(p) => set({ panel: p })} look={url.look} variant={url.variant} looks={qaLookIds()} variants={worn.variants} noLook={url.canvas === "screen" ? "Own" : "None"} onLook={(look, variant) => set({ look, variant })} data={url.data} onData={(data) => set({ data })} lookMissing={worn.missing ? url.look : ""} job={checks.job} ready={ready} listed={query.trim() ? listed.length : undefined} onCheckAll={toggleCheckAll} total={heldNow.length} onCopy={copy} onCopyAll={copyAll} copyOpen={design.copyOpen} onSend={() => setSending(true)} menu={pageView === "notes" ? undefined : <NotesMenu kind={notesKind} onExport={exportNotes} onImport={notesKind === "app" ? (f) => void importNotes(f) : undefined} />} title={VIEW_TITLE[pageView]} />
          <LiveStrip showActivity={q.prefs.strip} reloaded={watch.reloaded} activity={agent.activity} lastCall={agent.lastCall} proposals={agent.proposals} onProposal={(p) => (setTab("agent"), setPageView("widgets"), set(noteRowPatch({ widget: p.noteKey.widget, key: p.noteKey.span }, url.canvas)))} onReject={(p) => void settle(p, "reject")} />
          <PictureHint activity={agent.activity} inWindow={isQaWindow()} windowTakes={windowCapture()} repro={reproCommand(reproState())} onCopy={(command) => void copyText(command)} />
        </div>
        {sending && <SendToAgent context={contextText(agentContext(), reproCommand(reproState())) + (pageView === "compare" && q.compareExtra.current ? `\n\n${q.compareExtra.current}` : "")} notes={refsWithExtras(findings, notesFile)} channel={agent.status} keep={q.keep || undefined} onSent={q.onSent} onClose={() => setSending(false)} />}
        <div className="relative flex min-h-0 gap-2 p-2">
          <Rail view={pageView} onView={setPageView} counts={{ notes: q.openNotes.length, agent: agent.proposals.length + (q.designed?.agentCount ?? 0) }} />
          {/* a rail screen leaves the canvases drawn but unseen (the checks and the agent's commands still measure them) */}
          <div data-qa2-widgets-view={pageView === "widgets" ? "shown" : "hidden"} aria-hidden={pageView !== "widgets" || undefined} inert={pageView !== "widgets"} className={pageView === "widgets" ? "contents" : "pointer-events-none invisible absolute inset-y-2 left-16 right-2 flex gap-2"}>
          {url.canvas === "surfaces" ? (
            <FrameList kind="surfaces" title="Surfaces" about="The app's own surfaces, drawn under the Look worn." groups={surfaceGroups(frames, (f) => frameStatus(f, findings, view.checked(f)))} selected={selected} onSelect={(key) => set({ sel: key })} back={{ label: "All widgets", onClick: () => set({ canvas: "sizes", ...(url.w === SURFACES_ID ? { w: "" } : {}) }) }} foot="Click a surface to select it; the right card has its findings." />
          ) : url.canvas === "screen" ? (
            <FrameList kind="zones" title="Zones on this page" about={`${layoutName} · page ${plan?.screen?.page ?? url.page}: each zone is a widget at its span.`} groups={zoneGroups(frames, (w) => catalog.find((m) => m.id === w)?.title ?? w, (f) => frameStatus(f, findings, view.checked(f)))} selected={selected} onSelect={(key) => set({ sel: key })} back={{ label: "All widgets", onClick: () => set({ canvas: "sizes" }) }} foot="Click a zone to select it; Sizes draws its widget at every size." />
          ) : (
          <WidgetList sections={sections} query={query} onQuery={setQuery} search={search} current={mod?.id ?? ""} status={status} counts={countsFor} sort={sort} onSort={setSort} onPick={(w) => set({ w })} />
          )}
          <Stage canvas={url.canvas} tally={tallyOf(catalog.map((m) => m.id), status, countsFor)} context={context} readout={panel ? `${panel.width}×${panel.height} · ${panel.cols}×${panel.rows} → ${Math.round(cellPx(panel).w)}×${Math.round(cellPx(panel).h)}` : undefined} variant={worn.variants.length ? (worn.variants.find((v) => v.id === url.variant)?.name ?? "The Look's own") : undefined} header={url.canvas === "sizes" ? <SizesHeader header={sizesHeader} /> : undefined} crumb={crumb} tools={tools} bare={wornBackground(worn)} configure={panel ? <ConfigureButton open={configuring} onToggle={() => setConfiguring((o) => !o)} /> : undefined} popover={panel && configuring ? <ConfigurePopover key={`${mod?.id}|${formatPanel(panel)}|${url.canvas}`} {...q} onClose={() => setConfiguring(false)} /> : undefined} screen={url.canvas === "screen" ? { layout, onLayout: (l) => set({ layout: l, page: 1 }), page: plan?.screen?.page ?? url.page, pages: pageNames(plan), onPage: (page) => set({ page }) } : undefined}>
            {!panel ? null : url.canvas === "screen" ? (
              <ScreenCanvas plan={plan} layoutName={layoutName} worn={!!url.look} view={view} />
            ) : url.canvas === "surfaces" ? (
              <SurfacesCanvas frames={frames} view={view} />
            ) : !mod ? null : url.canvas === "free" && free ? (
              <FreeCanvas widget={mod} panel={panel} free={free} onFree={(f) => set({ free: f, sel: planFree(mod, panel, f).key })} onAdd={q.addSpan} breaks={q.freeBreaks} checkedSizes={q.freeChecked} view={view} />
            ) : (
              <SizesCanvas frames={frames} min={`${mod.minCols ?? 1}x${mod.minRows ?? 1}`} plain={LEVERS.below} view={view} zoom={design.zoom} />
            )}
            <MountHost asks={asks} data={url.data} appearance={worn.appearance} settings={LEVERS.settings} revision={revisionOf} />
          </Stage>
          <RightCard {...q} />
          </div>
          {pageView === "runs" && <RunsScreen {...q} />}
          {pageView === "compare" && <CompareScreen {...q} />}
          {pageView === "notes" && <NotesScreen {...q} />}
          {pageView === "agent" && <AgentScreen {...q} />}
          {pageView === "settings" && <SettingsScreen {...q} />}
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
        <LeaderLine hidden={capturing || pageView !== "widgets"} />
        <Footer href={hrefOf(url, window.location, pageView).replace(window.location.pathname, "")} view={pageView} />
      </div>
    </QaScreen>
  );
}
