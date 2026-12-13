import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import ActionLayer from "@/components/action-confirm";
import { AlertLayer } from "@/components/alerts/alert-layer";
import { DynamicIsland } from "@/components/island/dynamic-island";
import { pageSkinOf } from "@/components/island/island-look";
import { RailHostContext, RailItemContext, type RailHost } from "@/components/rail-host";
import { LivePlacement, placementContent } from "@/components/studio/placement-content";
import { DEFAULT_ALERT_DISPLAY, type ActiveAlert, type AlertDisplayFull, type Severity } from "@/lib/alerts";
import { createIslandBus, type IslandBus } from "@/lib/island/bus";
import { ISLAND_DEFAULTS, type IslandConfig } from "@/lib/island/config";
import type { Placement } from "@/lib/layout";
import type { RailSlot } from "@/lib/pinned";
import { usePack } from "@/looks/pack";
import { sensorsOf } from "@/qa/data/sensors";
import { SURFACES, type Frame } from "@/qa/engine";
import { QA_RAIL_PAGES, qaRailSlots, type QaRailWidget } from "@/qa/look/surfaces-plan";
import { loadRailWidgets } from "./rail-widgets";
import { FrameCell } from "./FrameCell";
import { StageZoom } from "./StageZoom";
import { FRAME_GAP, rowsLayout, type Layout } from "./zoom";
import type { OnBox } from "./FrameBox";
import { KIOSK_TYPE, type StageView } from "./tone";

/** What a surface is drawn under: the Panel's data and the worn Look's screen level. */
type Look = Pick<StageView, "data" | "appearance">;

/**
 * Surfaces: the app's own surfaces (`SURFACES`, which the engine plans as frames), drawn by the kiosk's components under the worn Look and
 * the Panel's data: the page rail (a slot of every kind and every widget with a rail preset, then the rail a kiosk draws by default),
 * the alerts in each tone and the banner, the action note toast, and the island in each state. Each is a frame like the other canvases'.
 */

/** A widget a rail slot draws, as the kiosk's rail host draws it (App.tsx `railHost.zone`): its zone content in the slot's box. */
function SlotZone({ p, style, view }: { p: Placement; style: CSSProperties; view: Look }) {
  if (view.data === "live") return <LivePlacement placement={p} appearance={view.appearance}>{({ content, scope }) => <div style={{ ...style, ...scope }}>{content}</div>}</LivePlacement>;
  const r = placementContent(p, sensorsOf(view.data), [], view.appearance);
  return <div style={{ ...style, ...r.scope }}>{r.content}</div>;
}

/** The rail widgets once loaded; undefined until then (a rail checked before them would be cached without its slots). */
function useRailWidgets(): readonly QaRailWidget[] | undefined {
  const [list, setList] = useState<readonly QaRailWidget[]>();
  useEffect(() => {
    let alive = true;
    void loadRailWidgets().then((l) => alive && setList(l));
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

const alert = (id: string, severity: Severity, title: string, text: string, display: Partial<AlertDisplayFull>, page?: string): ActiveAlert => ({
  id,
  ruleId: id,
  name: title,
  severity,
  title,
  text,
  startedAt: Date.now(),
  acknowledged: false,
  // no countdown: the cards stay while the page is read
  display: { ...DEFAULT_ALERT_DISPLAY, seconds: 0, ...display },
  ...(page ? { page: { page } } : {}),
});

/** The rail's sample alert: the Mixer page's badge. */
const RAIL_ALERTS = [alert("rail", "critical", "Mic clipping", "", { style: "toast" }, "mixer")];

/** A rail as a kiosk draws it: the PageRail zone in a pinned item's box, its host the screen's (pages, lock, alerts, slot widgets). */
function Rail({ slots, view }: { slots: readonly RailSlot[] | undefined; view: Look }) {
  const host: RailHost = useMemo(
    () => ({ pages: QA_RAIL_PAGES, current: "keys", profile: { id: "main", name: "Main", index: 0 }, lock: "auto", alerts: RAIL_ALERTS, run: () => {}, zone: (p, style) => <SlotZone p={p} style={style} view={view} /> }),
    [view.data, view.appearance]
  );
  const item = useMemo(() => ({ slots, edge: "left" as const }), [slots]);
  const rail: Placement = { id: "qa-rail", module: "PageRail", colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true };
  return (
    <RailHostContext.Provider value={host}>
      <RailItemContext.Provider value={item}>
        <SlotZone p={rail} style={{ position: "absolute", inset: 0 }} view={view} />
      </RailItemContext.Provider>
    </RailHostContext.Provider>
  );
}

const ALERTS: ActiveAlert[] = [
  alert("qa-info", "info", "Backup done", "Nightly backup finished in 4 min", { position: "bottom-left" }),
  alert("qa-warning", "warning", "GPU hot", "GPU at 84 °C for 2 min", { position: "bottom" }),
  alert("qa-critical", "critical", "Drive failing", "Disk 2 reports reallocated sectors", { position: "bottom-right" }),
  alert("qa-banner", "warning", "Data API", "The Data API is not answering", { style: "banner" }),
];

interface IslandState {
  config: Partial<IslandConfig>;
  play: (bus: IslandBus) => void;
}

const notice = (severity: Severity, title: string, body: string) => (bus: IslandBus) => bus.notify({ source: "qa", id: severity, severity, title, body, ttl: 0 });
/** The island's states by the surface id's end (`island-idle-date`: `idle-date`); `SURFACES` lists the same. */
const ISLAND_STATES: Readonly<Record<string, IslandState>> = {
  idle: { config: {}, play: () => {} },
  "idle-date": { config: { idle: "time-date" }, play: () => {} },
  line: { config: { idle: "line" }, play: () => {} },
  skin: { config: { placement: "skin" }, play: () => {} },
  "expanded-info": { config: {}, play: notice("info", "Build finished", "web · 42 s") },
  "expanded-warning": { config: {}, play: notice("warning", "GPU hot", "84 °C for 2 min") },
  "expanded-critical": { config: {}, play: notice("critical", "Drive failing", "Disk 2 reallocated sectors") },
  // the notice collapses after a second: the time with its badge
  compact: { config: { collapseAfter: 1 }, play: notice("warning", "GPU hot", "84 °C") },
  activity: { config: {}, play: (bus) => bus.setActivity({ source: "qa", id: "agent", title: "Claude Code", subtitle: "Thinking", progress: 0.4, pulse: true }) },
};

function Island({ state, view }: { state: IslandState; view: Look }) {
  const bus = useMemo(() => createIslandBus(), []);
  const config = useMemo(() => ({ ...ISLAND_DEFAULTS, ...state.config }), [state.config]);
  useEffect(() => state.play(bus), [bus, state]);
  const skin = useMemo(() => pageSkinOf(view.appearance), [view.appearance]);
  return <DynamicIsland config={config} alerts={[]} placement="absolute" page={{ width: 1280, height: 720 }} skin={skin} bus={bus} />;
}

/** The page rail's slots (every kind and every rail widget), or the rail a kiosk draws by default for a screen of these pages with the battery slot. */
function RailSurface({ kiosk, widgets, view }: { kiosk: boolean; widgets: readonly QaRailWidget[]; view: Look }) {
  const slots = useMemo(() => {
    const all = qaRailSlots(widgets);
    return kiosk ? [...qaRailSlots([]).filter((s) => s.group === "pages"), ...all.filter((s) => s.target.kind === "widget" && s.target.module === "DeviceBatteries").slice(0, 1)] : all;
  }, [widgets, kiosk]);
  return <Rail slots={slots} view={view} />;
}

/** A surface's own content, by its id. */
function Drawn({ id, widgets, view }: { id: string; widgets: readonly QaRailWidget[]; view: Look }) {
  const skin = pageSkinOf(view.appearance);
  const font = usePack(skin.lookId)?.chrome?.font;
  if (id === "rail" || id === "rail-kiosk") return <RailSurface kiosk={id === "rail-kiosk"} widgets={widgets} view={view} />;
  if (id === "alerts") return <AlertLayer alerts={ALERTS} onAck={() => {}} lookId={skin.lookId} screen={skin} />;
  if (id === "toast") return <ActionLayer confirm={null} note="Command started: backup.ps1" room={{ left: 0, right: 0, top: 0, bottom: 0 }} font={font} onCancel={() => {}} onNoteDone={() => {}} />;
  const state = ISLAND_STATES[id.replace(/^island-/, "")];
  return state ? <Island state={state} view={view} /> : null;
}

/**
 * A surface frame as a box: its exact px (`data-qa2-box`, its frame's key, for the tools; `data-qa-surface`; the rail is chrome), its
 * surface drawn in it by the kiosk's components. The kiosk's fixed layers (the alerts, the toast) are drawn in it: a transform makes it
 * their containing block. The stage and Check all's mount host draw it alike.
 */
export function SurfaceBox({ frame, data, appearance, onBox, measured }: Look & { frame: Frame; onBox: OnBox; /** The unscaled copy the checks read while the canvas is zoomed: not the surface the page shows, so it wears none of its markers. */ measured?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const widgets = useRailWidgets();
  // the rail is checked once its widgets are in it; a box no longer on the page is no box: its frame is not checked, nor cached, from a detached copy.
  // No `revision`: the rail's widgets are the build's (the cache key has it), unlike a widget package's frame
  const waiting = !!frame.chrome && !widgets;
  useEffect(() => (waiting ? undefined : onBox(frame, () => (ref.current?.isConnected ? ref.current : null))), [onBox, frame.key, frame.px.w, frame.px.h, appearance, waiting]);
  const style: CSSProperties = { width: frame.px.w, height: frame.px.h, ...(frame.chrome ? {} : { transform: "translateZ(0)", overflow: "hidden" }) };
  return (
    <div ref={ref} data-qa2-box={frame.key} data-qa-surface={measured ? undefined : frame.surface} data-qa-chrome={frame.chrome && !measured ? "" : undefined} className={`relative ${KIOSK_TYPE}`} style={style}>
      <Drawn id={frame.surface ?? ""} widgets={widgets ?? []} view={{ data, appearance }} />
    </div>
  );
}

/** The surfaces as the checks read them while the canvas is zoomed: each at its own px, off the canvas's edge (as Sizes' copies are). */
function MeasuredSurfaces({ frames, view }: { frames: readonly Frame[]; view: StageView }) {
  return (
    <div aria-hidden data-qa2-measured="" className="pointer-events-none fixed top-0 flex flex-col items-start gap-4" style={{ left: -20000 }}>
      {frames.map((f) => (
        <SurfaceBox key={f.key} frame={f} data={view.data} appearance={view.appearance} onBox={view.onBox} measured />
      ))}
    </div>
  );
}

/** A zoomed surface on the canvas: its unscaled copy is the one checked. */
const UNCHECKED: OnBox = () => undefined;

/**
 * The Surfaces' layout: the tall page rails side by side at the left, every other surface wrapped into rows beside them, so a Fit that makes
 * the 1500 px rail fit the stage leaves the rest large enough to read.
 */
function layoutOf(rails: readonly Frame[], others: readonly Frame[]): Layout {
  const railsW = rails.reduce((w, f) => w + f.px.w + FRAME_GAP, 0);
  const railsH = Math.max(0, ...rails.map((f) => f.px.h + 24));
  const beside = rowsLayout(others);
  return { minWidth: railsW + beside.minWidth, height: (width) => Math.max(railsH, beside.height(Math.max(1, width - railsW))) };
}

/** Surfaces: the app's own surfaces under the worn Look, each a frame at its px; zoomed to fit the stage (the page rail is 1500 px tall). */
export function SurfacesCanvas({ frames, view }: { frames: readonly Frame[]; view: StageView }) {
  const rails = frames.filter((f) => f.chrome);
  const others = frames.filter((f) => !f.chrome);
  return (
    <StageZoom canvas="surfaces" layout={layoutOf(rails, others)} capturing={view.capturing} measured={<MeasuredSurfaces frames={frames} view={view} />}>
      {({ scaled }) => {
        const cell = (f: Frame) => (
          <FrameCell key={f.key} frame={f} label={`${SURFACES.find((s) => s.id === f.surface)?.name ?? f.surface} · ${Math.round(f.px.w)}×${Math.round(f.px.h)}`} view={view}>
            <SurfaceBox frame={f} data={view.data} appearance={view.appearance} onBox={scaled ? UNCHECKED : view.onBox} />
          </FrameCell>
        );
        return (
          <div className="flex items-start gap-7">
            <div className="flex shrink-0 items-start gap-7">{rails.map(cell)}</div>
            <div className="flex min-w-0 flex-1 flex-wrap items-start gap-7">{others.map(cell)}</div>
          </div>
        );
      }}
    </StageZoom>
  );
}
