// FPS Monitor's pacing view: the frame-time graph with budget lines, drawn as the Frame Pacing widget drew it before it
// merged into FPS Monitor (config v19). RTSS only, as it was: Rust Panel's plugin or InfoPanel's, whichever runs.
import { PriorityRow } from "../core/PriorityRow";
import { Widget, shell, fmt, useHistory, frameSample, frameBudgets, frameTimeTop, sparkY, Spark, ThresholdLine, ChartAxis, ChartYAxis, Num, EmptyBox, type ShellProps } from "../kit";
import { FPS_PICK_DETAIL, fpsIdleText, fpsReader } from "../shared/fps-data";
import { useFrameRows } from "../shared/use-frame-rows";
import { invertFrameTimes } from "../core/frame-time";

export interface FramePacingProps extends ShellProps {
  /** Budget lines in Hz; default = [refresh rate, 60]. */
  budgets?: number[];
  /** Samples kept; default 120. */
  window?: number;
  /** `smooth` = one reading a second (the default), `frames` = Rust Panel's raw frame table. */
  detail?: "smooth" | "frames";
}

export default function FramePacing(p: FramePacingProps) {
  const d = p.data;
  const r = fpsReader(d);
  const fps = r.value("fps"),
    ft = r.value("frametime"),
    hz = r.value("refresh");
  const idle = !(fps > 0);
  const idleText = fpsIdleText(r);
  // One reading a second, checked against the frame rate (`frameSample`); raw, so a stutter isn't eased away.
  const frame = frameSample(ft, fps);
  const samples = p.window ?? 120;
  const sampled = useHistory(idle ? NaN : frame, samples, 1);
  // Rust Panel's RTSS reports its last frames: Every frame draws those (a second or two of raw frames), else the once-a-second
  // readings the other plugins give the graph, which glides instead of showing every frame's jitter.
  const frames = useFrameRows(r.history(), idle, fps);
  const useFrames = p.detail === "frames" && !!frames;
  const hist = useFrames ? frames! : sampled;
  const budgets = frameBudgets(p.budgets ?? [hz, 60]);
  // A high frame rate sits high and a slow frame sits low: the line is the
  // inverted frame time, and the budget lines move to their FPS height.
  const top = frameTimeTop(hist, budgets.map((b) => b.ms));
  const graph = invertFrameTimes(hist, top);
  const at = (ms: number) => sparkY(top - ms, 0, top);
  const stats = [
    ["Average", fmt(r.value("avg")), "fps"],
    ["1% low", fmt(r.value("low1")), "fps"],
    ["Min / max", `${fmt(r.value("min"))} / ${fmt(r.value("max"))}`, ""],
    ["Frame time", fmt(frame, 1), "ms"],
  ];
  const cell = ([l, v, u]: string[]) => (
    <div key={l} className="flex min-w-0 flex-col gap-1">
      <span className="truncate text-micro font-medium uppercase tracking-[0.06em] text-[color:var(--w-muted)]">{l}</span>
      <span className="whitespace-nowrap text-stat">
        <Num>{v}</Num>
        {u && <span className="ml-1 text-xs text-[color:var(--w-muted)]">{u}</span>}
      </span>
    </div>
  );
  // The dashed budget lines on the graph's own scale (`sparkY`): a frame
  // above one missed that rate. The inverted axis puts a high FPS near the top.
  const lines = () =>
    budgets.map((b) => <ThresholdLine key={b.hz} at={at(b.ms)} />);
  // Their labels on the y axis beside the graph, level with each line, so the line never runs through them.
  const yTicks = budgets.map((b) => ({
    at: at(b.ms),
    label: (
      <>
        {fmt(b.hz)} fps
        <br />
        {fmt(b.ms, 1)} ms
      </>
    ),
  }));
  const span = useFrames ? `−${frames!.length} frames` : samples >= 60 ? `−${Math.round(samples / 60)} min` : `−${samples}s`;
  return (
    <Widget
      {...shell(p)}
      title={p.title ?? "Frame pacing"}
      icon="timeline"
      compact={(box) =>
        box.shape === "tile" || box.shape === "column"
          ? { label: "Frame time", value: idle ? "—" : frame, d: 1, unit: idle ? "" : "ms", sub: idle ? idleText : `${fmt(fps)} fps`, idle: idle ? idleText : undefined, hist: idle ? undefined : graph, min: 0, max: top, kind: idle ? "value" : "spark" }
          : undefined
      }
      studio={{ label: "Frame pacing", live: !idle, value: idle ? "—" : frame, d: 1, unit: idle ? "" : "ms", sub: idle ? idleText : `${fmt(fps)} fps · 1% ${fmt(r.value("low1"))}`, hist: idle ? undefined : graph, min: 0, max: top }}
    >
      {({ w, h }) =>
        idle ? (
          <EmptyBox className="grid h-full place-content-center justify-items-center gap-1.5 text-center">
            {h >= 100 && (
              <svg viewBox="0 0 120 44" className="h-11 w-30">
                <path d="M2 30 H118" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="3 4" />
              </svg>
            )}
            <b className="text-sm font-semibold">{idleText}</b>
            {h > 140 && <p className="m-0 max-w-[34ch] text-body text-[color:var(--w-muted)]">{r.ambiguous ? FPS_PICK_DETAIL : "RivaTuner has nothing to capture. FPS and frame time show here when a game starts."}</p>}
            {h > 180 && !r.ambiguous && (
              <span className="text-micro text-[color:var(--w-faint)]">
                {r.text("gpuName")} · {r.text("resolution")} · {fmt(hz)} Hz
              </span>
            )}
          </EmptyBox>
        ) : h < 106 ? (
          // a single-row zone: the figures beside the graph, no room to stack them
          <div className="flex h-full min-w-0 items-center gap-4">
            <PriorityRow className="min-w-0 basis-1/2" gap={16} items={stats.slice(0, 2).map((st, i) => ({ key: st[0], label: `${st[0]} ${st[1]} ${st[2]}`.trim(), priority: 2 - i, node: cell(st) }))} />
            <div className="relative h-full max-h-14 min-w-0 flex-1">
              {lines()}
              <Spark values={graph} min={0} max={top} graph="line" fill={false} curve={false} className="absolute inset-0 h-full" />
            </div>
          </div>
        ) : (
          <div className="flex h-full min-w-0 flex-col gap-3">
            <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${w > 420 ? 4 : 2}, minmax(0,1fr))` }}>
              {stats.slice(0, w > 420 ? 4 : 2).map(cell)}
            </div>
            <div className="flex min-h-10 flex-1 gap-2">
              <div className="relative min-w-0 flex-1">
                {lines()}
                <Spark values={graph} min={0} max={top} graph="line" fill={false} curve={false} className="absolute inset-0 h-full" />
              </div>
              {w > 260 && <ChartYAxis ticks={yTicks} className="w-12" />}
            </div>
            {h > 200 && (
              <ChartAxis ticks={[{ at: 0, label: span }, { at: 100, label: "now" }]} className={w > 260 ? "mr-14" : ""} />
            )}
          </div>
        )
      }
    </Widget>
  );
}
