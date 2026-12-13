import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { PageZones, uniformRows } from "@/components/page-zones";
import { FrozenSensorsContext } from "@/hooks/use-preview-data";
import type { Placement } from "@/lib/layout";
import { DEFAULT_DEPS, PreviewSnapshot } from "@/lib/preview-data";
import { profileGap, profilePadding } from "@/lib/profile-grid";
import { appearanceOf } from "@/lib/style-resolve";
import { pageMode, resolveTheme, themeMode, themeVars } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { withDemo } from "@/qa/data/demo-settings";
import { sensorsOf } from "@/qa/data/sensors";
import { screenPage, type Frame, type Plan, type QaData } from "@/qa/engine";
import { EvidenceMark } from "./EvidenceMark";
import { StageZoom } from "./StageZoom";
import { rowsLayout } from "./zoom";
import type { OnBox } from "./FrameBox";
import { FrameToolbar } from "./FrameToolbar";
import { KIOSK_TYPE, SEVERITY_DOT, worst, type StageView } from "./tone";

/** A zoomed page on the canvas: its unscaled copy is the one checked. */
const UNCHECKED: OnBox = () => undefined;

let frozen: PreviewSnapshot | undefined;
/** The fixture (or stress) sensors as a frozen snapshot: the kiosk's zones read it in place of the live store. Taken once. */
function fixtures(data: QaData): PreviewSnapshot {
  frozen ??= new PreviewSnapshot({ ...DEFAULT_DEPS, current: () => sensorsOf(data), fetchAll: async () => null, fetchServer: undefined });
  if (frozen.getState().takenAt === null) void frozen.take();
  return frozen;
}

/** A zone's grid area, as the kiosk's `PlacementFrame` sets it. */
const areaOf = (p: Placement, cols: number): CSSProperties => ({ gridColumn: `${p.colStart} / span ${Math.max(1, Math.min(cols, p.colSpan))}`, gridRow: `${p.rowStart} / span ${Math.max(1, p.rowSpan)}` });

/**
 * One zone, drawn as the kiosk draws it (`PageZones`) with the demo settings on fixture data. Its figure is `display: contents`, so the
 * kiosk's zone stays a grid item, and carries the attributes the bleed check reads its neighbours by (`data-qa-zone`, `data-qa-widget`).
 */
function Zone({ frame, view: page, cols, live, stage, measured }: { frame: Frame; view: Parameters<typeof PageZones>[0]["profile"]; cols: number; live: boolean; stage: StageView & { zoneAppearance: Parameters<typeof PageZones>[0]["appearance"] }; /** The unscaled copy the checks read while the canvas is zoomed: the page's marks and frame key are the visible one's. */ measured?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const p = frame.placement!;
  const drawn = useMemo(() => (live ? p : { ...p, settings: withDemo(p.module, p.settings ?? {}, false) }), [p, live]);
  useEffect(() => stage.onBox(frame, () => (ref.current?.isConnected ? ref.current.querySelector<HTMLElement>(":scope > [data-zone-id]") : null)), [stage.onBox, frame.key, stage.zoneAppearance, stage.revision(frame.widget)]);
  const open = stage.found(frame).filter((f) => f.status !== "fixed");
  // a picture being taken draws no mark: the pin sits inside the zone's top right corner
  const marks = !stage.capturing && !measured;
  const tone = marks && worst(open);
  const selected = marks && stage.selected === frame.key;
  const evidence = marks && stage.evidence?.frameKey === frame.key ? stage.evidence : undefined;
  return (
    <figure ref={ref} {...{ [measured ? "data-qa-zone-copy" : "data-qa-zone"]: p.id }} data-qa-widget={p.module} data-qa2-frame={measured ? undefined : frame.key} data-qa2-checked={!measured && stage.checked(frame) ? "" : undefined} className="m-0" style={{ display: "contents" }}>
      <PageZones profile={page} placements={[drawn]} appearance={stage.zoneAppearance} zoneId />
      {!measured && <div aria-hidden data-qa2-mark="" className={cn("pointer-events-none relative z-20 rounded-ui-sm", selected && "outline-2 outline-offset-2 outline-ui-accent")} style={{ ...areaOf(p, cols), outlineStyle: selected ? "solid" : undefined }}>
        {evidence && <EvidenceMark boxOf={() => ref.current?.querySelector<HTMLElement>(":scope > [data-zone-id]")} finding={evidence.finding} fixture={evidence.fixture} id={evidence.id} />}
        {selected && stage.toolbar && <FrameToolbar actions={stage.toolbar} className="pointer-events-auto" />}
        {tone && <span className={cn("absolute right-1 top-1 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 font-ui-mono text-nano font-semibold text-white", SEVERITY_DOT[tone])}>{open.length}</span>}
      </div>}
    </figure>
  );
}

interface ScreenCanvasProps {
  plan: Plan | undefined;
  layoutName: string;
  /** A Look worn over the screen; unset: the screen wears its own theme. */
  worn: boolean;
  view: StageView;
}

/** Screen: a layout's page at the Panel's size and grid, drawn by the kiosk's own zones; or why it cannot be (a grid too small). */
export function ScreenCanvas({ plan, layoutName, worn, view }: ScreenCanvasProps) {
  const live = view.data === "live";
  const shown = plan?.screen;
  const page = useMemo(() => (shown ? screenPage(shown.profile, shown.page) : undefined), [shown]);
  const zoneAppearance = useMemo(() => (worn ? view.appearance : page ? appearanceOf({}, page.view) : {}), [worn, view.appearance, page]);
  if (!plan) return <p className="text-caption text-zinc-400">Building the screen…</p>;
  if (plan.refused || !shown || !page)
    return (
      <p data-qa2-refused="" className="text-caption text-ui-danger">
        {layoutName} cannot be drawn here: {plan.refused ?? "no page"}
      </p>
    );
  const { profile } = shown;
  const { view: pv } = page;
  const own = worn ? undefined : resolveTheme(profile, profile.pages[page.n - 1]);
  const theme = own ? ({ ...themeVars(own.tokens, own.radius), background: `hsl(${own.tokens.background})`, color: `hsl(${own.tokens.foreground})` } as CSSProperties) : undefined;
  const modes = own ? { "data-mode": themeMode(own.tokens), "data-page-mode": pageMode(own.tokens) } : undefined;
  // zoomed, the checks read an unscaled copy of the page (`measured`) and none of the one shown
  const grid = (copy: boolean, scaled: boolean) => {
    const stage = { ...view, zoneAppearance, onBox: scaled && !copy ? UNCHECKED : view.onBox };
    return (
      <div className="flex flex-col gap-2">
        {plan.note && !copy && <p className="text-micro text-zinc-400">{plan.note}</p>}
        <FrozenSensorsContext.Provider value={live ? null : fixtures(view.data)}>
          <div
            {...{ [copy ? "data-qa-screen-grid-copy" : "data-qa-screen-grid"]: "" }}
            data-qa2-screen={copy ? undefined : profile.pages[page.n - 1].id}
            onClick={(e) => {
              if (copy) return;
              const zone = (e.target as Element).closest("figure[data-qa2-frame]");
              if (zone) view.onSelect(zone.getAttribute("data-qa2-frame") ?? "");
            }}
            className={cn(!copy && "cursor-pointer", KIOSK_TYPE)}
            style={{ ...theme, position: "relative", display: "grid", boxSizing: "border-box", width: pv.width, height: pv.height, padding: profilePadding(pv, true), gap: profileGap(pv), gridTemplateColumns: `repeat(${pv.cols}, minmax(0, 1fr))`, gridTemplateRows: uniformRows(pv, true) }}
            {...modes}
          >
            {plan.frames.map((f) =>
              f.placeholder ? (
                <div key={f.key} {...{ [copy ? "data-qa-zone-copy" : "data-qa-zone"]: f.placement!.id }} data-qa-widget={f.widget} data-qa2-placeholder={copy ? undefined : ""} className="flex items-center justify-center rounded border border-dashed border-current/40 font-ui-mono text-nano opacity-60" style={areaOf(f.placement!, pv.cols)}>
                  {f.widget}
                </div>
              ) : (
                <Zone key={f.key} frame={f} view={pv} cols={pv.cols} live={live} stage={stage} measured={copy} />
              )
            )}
          </div>
        </FrozenSensorsContext.Provider>
      </div>
    );
  };
  return (
    <StageZoom
      canvas="screen"
      layout={rowsLayout([{ px: { w: pv.width, h: pv.height } }])}
      capturing={view.capturing}
      measured={
        <div aria-hidden data-qa2-measured="" className="pointer-events-none fixed top-0" style={{ left: -20000 }}>
          {grid(true, true)}
        </div>
      }
    >
      {({ scaled }) => grid(false, scaled)}
    </StageZoom>
  );
}
