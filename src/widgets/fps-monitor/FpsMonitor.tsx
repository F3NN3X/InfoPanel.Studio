import { useLayoutEffect, useRef, useState } from "react";
import { seriesColour, Widget, shell, fmt, has, clamp, Metric, Ring, Spark, Stat, Chip, Num, ToneCue, hue, useHistory, frameSample, frameBudgets, frameTimeTop, clampSpikes, Icon, TONES, EmptyBox, type ShellProps, type Tier, type Tone } from "../kit";
import { packMarks } from "../core/t3-tokens";
import { fpsSubLine } from "../shared/fps-line";
import { FPS_PICK_DETAIL, fpsIdleText, fpsReader, type FpsReader } from "../shared/fps-data";
import { useFrameRows } from "../shared/use-frame-rows";
import { invertFrameTimes } from "../core/frame-time";
import FramePacing, { type FramePacingProps } from "./FramePacing";
import { meta } from "./meta";

export { meta };

export interface FpsMonitorProps extends ShellProps {
  /** Fps target line; default = refresh rate. */
  target?: number;
  /** `gauge`: an FPS ring against the refresh rate; `trend`: the ring with a rolling FPS sparkline. Unset: the frame-time graph layout. */
  view?: "gauge" | "trend";
  /** The line graphs' samples: `smooth` = one reading a second (the default), `frames` = Rust Panel's raw frame table. */
  detail?: "smooth" | "frames";
  /** Extra metrics (API, display mode, benchmark, PresentMon figures) in the gauge view; default on. */
  showMetrics?: boolean;
  /** Rolling FPS sparkline in the gauge view. */
  sparkline?: boolean;
  /** Ring colour; empty = by how close the FPS is to the refresh rate. */
  ringColor?: string;
  /** Sparkline colour; empty = a hue of the accent. */
  sparkColor?: string;
}

/** The label / value pairs of the gauge view's metrics line: RTSS facts, then the PresentMon figures. */
function extraMetrics(r: FpsReader): [string, string][] {
  const out: [string, string][] = [];
  const api = r.text("api");
  if (has(api)) out.push(["API", api]);
  const display = r.text("displayMode");
  if (has(display)) out.push(["Display", display]);
  const bench = r.text("benchmark");
  if (has(bench) && !bench.startsWith("Failed")) out.push(["Benchmark", bench]);
  const gpuUtil = r.live("gpuUtil");
  if (Number.isFinite(gpuUtil)) out.push(["GPU util", `${Math.round(gpuUtil)}%`]);
  const gpuBusy = r.live("gpuBusy");
  if (Number.isFinite(gpuBusy)) out.push(["GPU busy", `${fmt(gpuBusy, 1)} ms`]);
  const cpuBusy = r.live("cpuBusy");
  if (Number.isFinite(cpuBusy)) out.push(["CPU busy", `${fmt(cpuBusy, 1)} ms`]);
  const latency = r.live("displayLatency");
  if (Number.isFinite(latency)) out.push(["Display lat", `${fmt(latency, 1)} ms`]);
  return out;
}

interface GaugeViewProps {
  idle: boolean;
  /** What the idle card says (`fpsIdleText`). */
  idleText: string;
  size: Tier;
  w: number;
  h: number;
  fps: number;
  low: number;
  low01: number;
  ft: number;
  hz: number;
  maxFps: number;
  /** maxFps is the FPS target, not the refresh rate. */
  targeted?: boolean;
  tone: Tone;
  ringColor?: string;
  sparkColor: string;
  hist?: number[];
  source: string;
  gpu: string;
  resolution: string;
  title: string;
  extras: [string, string][];
}

/** The FPS ring against the refresh rate, with 1% low, frame time, metrics and the display facts around it. */
export function GaugeView({ idle, idleText, size, w, h, fps, low, low01, ft, hz, maxFps, targeted, tone, ringColor, sparkColor, hist, source, gpu, resolution, title, extras }: GaugeViewProps) {
  const color = ringColor || undefined;
  // the column beside the ring keeps what fits, measured: the facts go first, then the metrics (a monospace Look's wider text ran them
  // 4 to 8 px past the card); a new size asks again
  const column = useRef<HTMLDivElement>(null);
  const asked = `${w}x${h}|${extras.length}`;
  const [cut, setCut] = useState({ asked: "", n: 0 });
  const dropped = cut.asked === asked ? cut.n : 0;
  useLayoutEffect(() => {
    const el = column.current;
    if (el && dropped < 2 && el.scrollHeight > el.clientHeight + 1) setCut({ asked, n: dropped + 1 });
  });
  const tall = h >= w * 0.72;
  const ringSize = Math.max(40, tall ? Math.min(w * 0.7, h * 0.45, 150) : Math.min(h - (size === "xs" ? 4 : 24), w * 0.34, 140));
  const numColor = color ?? (tone !== "ok" ? TONES[tone] : undefined);
  const ring = (
    <div className="shrink-0" style={{ width: ringSize, height: ringSize }}>
      <Ring value={idle ? 0 : fps} max={maxFps} t={tone === "crit" ? "crit" : "ok"} color={color} className="h-full w-full">
        <Num className="leading-none" style={{ fontSize: Math.max(12, ringSize * 0.26), color: numColor }}>
          {!idle && <ToneCue t={tone} glyph={false} />}
          {idle ? "–" : fmt(fps)}
        </Num>
      </Ring>
    </div>
  );
  if (idle && size !== "xs")
    return (
      <EmptyBox className="flex h-full items-center justify-center gap-4">
        {ring}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm text-[color:var(--w-fg)]">{idleText}</span>
          {size !== "sm" && (gpu || resolution) && (
            <span className="truncate text-micro text-[color:var(--w-faint)]">
              {gpu} · {resolution} @ {fmt(hz)} Hz
            </span>
          )}
        </div>
      </EmptyBox>
    );
  if (size === "xs")
    return (
      <div className="flex h-full items-center justify-center gap-2">
        {ring}
        <span className="text-xs font-semibold text-[color:var(--w-muted)]">{source}</span>
      </div>
    );
  const stats = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
      {low > 0 && <Stat label="1% low" value={fmt(low)} unit="fps" />}
      {low01 > 0 && <Stat label="0.1% low" value={fmt(low01)} unit="fps" />}
      {ft > 0 && <Stat label="Frame time" value={fmt(ft, 1)} unit="ms" />}
    </div>
  );
  const shown = size === "sm" ? [] : extras.slice(0, 4);
  const metrics = shown.length > 0 && (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-micro text-[color:var(--w-faint)]">
      {shown.map(([l, v]) => (
        // a pair stays on one line, cut at the column's edge
        <span key={l} className="max-w-full truncate whitespace-nowrap">
          {l} <span className="font-semibold tabular-nums text-[color:var(--w-fg)]">{v}</span>
        </span>
      ))}
    </div>
  );
  const spark = hist && <Spark values={hist} min={0} color={sparkColor} className="h-6 w-full" />;
  const sourceLine = (
    <span className="text-micro font-medium text-[color:var(--w-muted)]">
      {source} · {fmt(maxFps)} {targeted ? "fps target" : "Hz"}
    </span>
  );
  const side = size !== "sm" && w > 440;
  // narrower than the side column's width: the GPU and display facts sit under the metrics, when there is room
  const facts = size !== "sm" && !side && (gpu || resolution) && (!metrics || h >= 190) && (
    <div className="min-w-0 text-micro text-[color:var(--w-faint)]">
      {gpu && <div className="truncate font-medium text-[color:var(--w-muted)]">{gpu}</div>}
      <div className="truncate">{[resolution, hz > 0 ? `${fmt(hz)} Hz` : ""].filter(Boolean).join(" · ")}</div>
    </div>
  );
  if (tall)
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3 overflow-hidden text-center">
        {ring}
        {sourceLine}
        {stats}
        {spark && <div className="w-[80%]">{spark}</div>}
        {metrics}
        {title && <span className="max-w-full truncate text-micro text-[color:var(--w-faint)]">{[title, resolution].filter(Boolean).join(" · ")}</span>}
      </div>
    );
  return (
    <div className="flex h-full min-h-0 items-center gap-5 overflow-hidden">
      <div className="flex shrink-0 flex-col items-center gap-1">
        {ring}
        {sourceLine}
      </div>
      <div ref={column} className="flex min-h-0 min-w-0 flex-1 flex-col justify-center gap-2 self-stretch overflow-hidden">
        {stats}
        {spark}
        {dropped < 2 && metrics}
        {dropped < 1 && facts}
      </div>
      {side && (
        <div className="w-[26%] max-w-55 shrink-0 text-right">
          <div className="truncate text-sm font-medium text-[color:var(--w-fg)]">{gpu || "–"}</div>
          <div className="truncate text-micro text-[color:var(--w-faint)]">{[resolution, hz > 0 ? `${fmt(hz)} Hz` : ""].filter(Boolean).join(" · ")}</div>
          {title && <div className="mt-1 truncate text-micro text-[color:var(--w-faint)]">{title}</div>}
        </div>
      )}
    </div>
  );
}

/** The views: the frame-time graph (the default), `gauge`, `trend` and `pacing` (the Frame Pacing widget until config v19). */
export type FpsMonitorView = "gauge" | "trend" | "pacing";

/** Each view's props: the pacing view reads the budget lines and the samples kept. */
export type FpsMonitorWidgetProps = Omit<FpsMonitorProps, "view"> & Pick<FramePacingProps, "budgets" | "window"> & { view?: FpsMonitorView };

export default function FpsMonitor(p: FpsMonitorWidgetProps) {
  return p.view === "pacing" ? <FramePacing {...p} /> : <Fps {...(p as FpsMonitorProps)} />;
}

function Fps(p: FpsMonitorProps) {
  const d = p.data;
  // One family for the whole card, chosen in the widget's Data source setting.
  const r = fpsReader(d);
  const fps = r.live("fps"),
    low = r.live("low1"),
    low01 = r.live("low01"),
    ft = r.live("frametime");
  const hz = r.live("refresh"),
    target = p.target ?? hz;
  const title = r.text("windowTitle") || r.text("game");
  const idle = !fps || /no games/i.test(title);
  const idleText = fpsIdleText(r);
  // The frame time checked against the frame rate (RTSS sometimes reports a fraction of a ms); a slow frame rises,
  // on a scale that steps instead of following every spike. The FPS history has its menu and loading spikes cut.
  const frame = frameSample(ft, fps);
  const sampled = useHistory(frame, 90);
  // Rust Panel's RTSS reports its last frames: Every frame draws those (a second or two of raw frames), else the one reading a
  // second the other plugins give the graph, which glides instead of showing every frame's jitter.
  const frames = useFrameRows(r.history(), idle, fps);
  const hist = (p.detail === "frames" && frames) || sampled;
  const ftTop = frameTimeTop(hist, frameBudgets([hz, 60]).map((b) => b.ms));
  // The frame-time graph is drawn as its FPS reading: a high line is a high
  // frame rate (a low frame time), so a slow left side sits low instead of
  // high. The Frame pacing view keeps the frame-time scale (slow at the top).
  const graph = invertFrameTimes(hist, ftTop);
  const fpsH = clampSpikes(useHistory(fps, 60));
  const pct = Number.isFinite(target) && target > 0 ? fps / target : 1;
  const t: Tone = pct >= 0.9 ? "ok" : pct >= 0.5 ? "warn" : "crit";
  // the 1% low gets its own chip when it falls below warn (against the same target as the hero), so a bad low is not hidden behind a good average
  const lowPct = Number.isFinite(target) && target > 0 ? low / target : 1;
  const lowT: Tone = low > 0 ? (lowPct >= 0.9 ? "ok" : lowPct >= 0.5 ? "warn" : "crit") : "ok";
  // the 1% low reads in its tone when under warn; a zero or missing one is a dash
  const lowValue = low >= 1 ? <span style={lowT !== "ok" ? { color: TONES[lowT] } : undefined}>{fmt(low)}</span> : "–";
  const gauge = p.view === "gauge" || p.view === "trend";
  // The trend view stores `sparkline: true` (v8 migration), so the toggle alone decides.
  const spark = p.sparkline === true;
  // the gauge's full scale and tone: the fps target when set, else the refresh rate
  const targeted = p.target !== undefined && p.target > 0;
  const maxFps = targeted ? p.target! : hz > 0 ? hz : 144;
  const ratio = fps / maxFps;
  const gt: Tone = ratio >= 0.9 ? "ok" : ratio >= 0.6 ? "warn" : "crit";
  // the plugin family this card reads (the widget's Data source, resolved on the active API)
  const source = r.source ? r.label : "FPS";
  const lowLine = fpsSubLine(low, frame);
  const gaugeCompact = {
    label: idle ? "FPS" : title || source,
    value: idle ? "–" : fps,
    unit: idle ? "" : "FPS",
    sub: idle ? idleText : lowLine,
    pct: clamp(ratio * 100),
    hist: spark && !idle ? fpsH : undefined,
    kind: idle ? ("value" as const) : spark ? ("spark" as const) : ("ring" as const),
    t: idle ? ("ok" as const) : gt,
    color: p.ringColor || undefined,
  };
  return (
    <Widget
      {...shell(p)}
      title={p.title ?? "FPS"}
      icon="speed"
      compact={gauge ? gaugeCompact : { label: idle ? "FPS" : title, value: idle ? "–" : fps, unit: idle ? "" : "FPS", sub: idle ? idleText : fpsSubLine(low, frame), idle: idle ? idleText : undefined, icon: "sports_esports", hist: idle ? undefined : fpsH, kind: idle ? "value" : "spark", t: idle ? "ok" : t }}
      right={
        (!idle && !!title) || has(r.text("api")) ? (
          <>
            {!idle && !!title && <Chip className="max-w-40 truncate">{title}</Chip>}
            {has(r.text("api")) && <Chip>{r.text("api")}</Chip>}
          </>
        ) : undefined
      }
    >
      {({ size, w, h }) =>
        gauge ? (
          <GaugeView idle={idle} idleText={idleText} size={size} w={w} h={h} fps={fps} low={low} low01={low01} ft={frame} hz={hz} maxFps={maxFps} targeted={targeted} tone={gt} ringColor={p.ringColor} sparkColor={p.sparkColor || seriesColour(packMarks(p), 2, hue(120))} hist={spark ? fpsH : undefined} source={source} gpu={r.text("gpuName")} resolution={r.text("resolution")} title={title} extras={p.showMetrics === false ? [] : extraMetrics(r)} />
        ) : idle && size !== "xs" ? (
          <EmptyBox className="flex h-full flex-col items-center justify-center gap-1 text-center">
            <Icon name="sports_esports" className="text-3xl text-[color:var(--w-faint)]" />
            <span className="text-sm text-[color:var(--w-fg)]">{idleText}</span>
            {size !== "sm" && (
              <span className="text-micro text-[color:var(--w-faint)]">
                {r.ambiguous ? FPS_PICK_DETAIL : `${r.text("gpuName")} · ${r.text("resolution")} @ ${fmt(hz)} Hz`}
              </span>
            )}
          </EmptyBox>
        ) : size === "xs" ? (
          <Metric value={idle ? "–" : fps} unit="FPS" scale="lg" sub={idle ? "Idle" : fpsSubLine(low, 0)} t={idle ? "ok" : t} cue={false} className="h-full justify-center" />
        ) : size === "sm" ? (
          <div className="flex h-full items-end justify-between gap-3">
            <Metric value={fps} unit="FPS" scale="xl" t={t} cue={false} />
            <div className="grid gap-1.5 text-right">
              <Stat label="1% low" value={lowValue} />
              <Stat label="Frame" value={fmt(frame, 1)} unit="ms" />
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col gap-3">
            <div className="flex items-end gap-5">
              <Metric value={fps} unit="FPS" scale={size === "lg" ? "2xl" : "xl"} t={t} cue={false} />
              <div className="grid flex-1 grid-cols-3 gap-3">
                <Stat label="1% low" value={lowValue} />
                <Stat label="Avg" value={fmt(r.value("avg"))} />
                <Stat label="Frame" value={fmt(frame, 1)} unit="ms" />
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="relative min-h-0 flex-1">
                <Spark values={graph} min={0} max={ftTop} curve={false} className="absolute inset-0 h-full" />
              </div>
            </div>
            {size === "lg" && (
              <div className="grid grid-cols-4 gap-3 border-t border-[color:var(--w-track)] pt-3">
                <Stat label="Min / Max" value={`${fmt(r.value("min"))} / ${fmt(r.value("max"))}`} />
                <Stat label="Display" value={r.text("resolution")} unit={`· ${fmt(hz)} Hz`} />
                <Stat label="Mode" value={has(r.text("displayMode")) ? r.text("displayMode") : "–"} />
                <Stat label="Benchmark" value={r.text("benchmark") || "–"} />
              </div>
            )}
          </div>
        )
      }
    </Widget>
  );
}
