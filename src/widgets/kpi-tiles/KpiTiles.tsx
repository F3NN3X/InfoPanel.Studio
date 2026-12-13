import { readSystemFlat } from "@/lib/system-metrics";
import type { ModuleSettings } from "@/modules/types";
import { Unit, lowStrip, roomy, useFitRows, Widget, shell, get, num, fmt, rateParts, toMBps, pretty, Spark, useHistory, useSkin, numFont, hw, adapterOf, STATE, type ShellProps } from "../kit";
import { PriorityRow } from "../core/PriorityRow";
import { meta } from "./meta";
import Vitals, { type VitalsProps } from "./Vitals";

/** The value's px in the one-row layout (the row is under 56 px tall). */
const LOW_NUM_PX = 20;

export { meta };

type Metric = "cpu" | "gpu" | "ram" | "net" | "vram" | "power";
interface Kpi {
  l: string;
  v: number;
  u: string;
  /** The number as shown, where the unit scales with the value (a throughput). */
  text?: string;
  sub: string;
  d?: number;
  max?: number;
}

export interface KpiTilesProps extends ShellProps {
  look?: ModuleSettings;
  metrics?: Metric[];
  /** Readings back for the change figure. */
  lookback?: number;
}

/** The view: `tiles` the KPI tiles (the default), `cards` the Vitals widget until config v19. */
export type KpiTilesView = "tiles" | "cards";

/** Each view's props: the metrics are the view's own (`metrics` or `cardMetrics`, widget.ts). */
export type KpiTilesWidgetProps = Omit<KpiTilesProps, "metrics"> & { metrics?: (NonNullable<KpiTilesProps["metrics"]>[number] | NonNullable<VitalsProps["metrics"]>[number])[]; view?: KpiTilesView };

export default function KpiTiles(p: KpiTilesWidgetProps) {
  return p.view === "cards" ? <Vitals {...(p as VitalsProps)} /> : <Tiles {...(p as KpiTilesProps)} />;
}

function Tiles(p: KpiTilesProps) {
  const d = p.data;
  const sk = useSkin();
  const cpu = hw(d).cpu,
    gpu = hw(d).gpu;
  const sys = readSystemFlat(d ?? {}, p.names);
  const libreOf = (k: string) => num(get(d, `libre.${k}`));
  // the busiest adapter, as Network Traffic picks it
  const net = adapterOf(d);
  const down = net ? libreOf(`${net}_download_speed`) : NaN;
  const rate = rateParts(down);
  const ALL: Record<Metric, Kpi> = {
    cpu: { l: "CPU", v: libreOf(`${cpu}_cpu_total`), u: "%", sub: (sys.cpu.name ?? pretty(cpu ?? "")).replace(/^AMD Ryzen/, "Ryzen"), max: 100 },
    gpu: { l: "GPU", v: libreOf(`${gpu}_gpu_core_load`), u: "%", sub: (sys.gpu.name ?? pretty(gpu ?? "")).replace(/^NVIDIA /, ""), max: 100 },
    ram: { l: "Memory", v: libreOf("total_memory_memory_used"), u: "GB", d: 1, sub: `of ${fmt(libreOf("total_memory_memory_used") + libreOf("total_memory_memory_available"), 0)} GB` },
    net: { l: "Download", v: toMBps(down), text: rate.text, u: rate.unit, sub: net ? pretty(net) : "Network" },
    vram: { l: "VRAM", v: libreOf(`${gpu}_gpu_memory_used`) / 1024, u: "GB", d: 1, sub: `of ${fmt(libreOf(`${gpu}_gpu_memory_total`) / 1024, 0)} GB` },
    power: { l: "Power", v: (sys.cpu.power ?? NaN) + libreOf(`${gpu}_gpu_package`), u: "W", sub: "CPU + GPU" },
  };
  const keys = p.metrics ?? (["cpu", "gpu", "ram", "net"] as Metric[]);
  const H: Record<Metric, number[]> = {
    cpu: useHistory(ALL.cpu.v, 48, 0.55),
    gpu: useHistory(ALL.gpu.v, 48, 0.55),
    ram: useHistory(ALL.ram.v, 48, 0.55),
    net: useHistory(ALL.net.v, 48, 0.55),
    vram: useHistory(ALL.vram.v, 48, 0.55),
    power: useHistory(ALL.power.v, 48, 0.55),
  };
  const back = p.lookback ?? 10;
  const first = ALL[keys[0] ?? "cpu"];
  const firstHist = H[keys[0] ?? "cpu"];
  return (
    <Widget
      {...shell(p)}
      showHeader={false}
      namesItself
      studio={{ label: first.l, value: first.v, unit: first.u, hist: firstHist, min: 0, rows: keys.map((key) => ({ n: ALL[key].l, v: `${ALL[key].text ?? fmt(ALL[key].v, ALL[key].d ?? 0)} ${ALL[key].u}`, pct: ALL[key].max ? ALL[key].v : undefined })) }}
      compact={(box) => (box.shape === "tile" ? { label: first.l, value: first.v, unit: first.u, hist: firstHist, min: 0 } : undefined)}
    >
      {({ w, h, outerW, outerH }) => {
        const bigBox = roomy(outerW, outerH);
        const cols = Math.max(1, Math.min(keys.length, Math.floor((w + 12) / 160)));
        const shown = keys.slice(0, cols * useFitRows(h, 88, 12));
        const tileH = (h - (Math.ceil(shown.length / cols) - 1) * 12) / Math.ceil(shown.length / cols);
        const tileW = (w - (cols - 1) * 20) / cols - 8;
        // one short grid row: each tile's label beside its value on one line, as many as fit, in the order given
        if (lowStrip(outerH)) {
          return (
            <PriorityRow
              className="h-full"
              gap={20}
              items={keys.map((key, i) => {
                const m = ALL[key];
                const text = m.text ?? fmt(m.v, m.d ?? 0);
                return {
                  key,
                  label: `${m.l} ${text} ${m.u}`.trim(),
                  priority: keys.length - i,
                  // the first tile truncates rather than leave the row empty
                  alert: i === 0,
                  node: (
                    <span className="flex items-center gap-2.5">
                      <span className="text-micro font-medium uppercase tracking-[0.06em] text-[color:var(--w-muted)]">{m.l}</span>
                      <span className="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap font-bold leading-none tracking-[-0.01em] tabular-nums" style={{ fontSize: LOW_NUM_PX, ...numFont(sk) }}>
                        {text}
                        <Unit>{m.u}</Unit>
                      </span>
                    </span>
                  ),
                };
              })}
            />
          );
        }
        return (
          <div data-part="body" className="grid h-full gap-x-5 gap-y-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridAutoRows: "minmax(0,1fr)" }}>
            {shown.map((key) => {
              const m = ALL[key],
                hist = H[key],
                prev = hist[Math.max(0, hist.length - 1 - back)],
                delta = m.v - prev,
                pct = prev ? (delta / Math.abs(prev)) * 100 : 0;
              const shown = m.text ?? fmt(m.v, m.d ?? 0);
              const len = shown.length + m.u.length * 0.5;
              const big = Math.max(14, Math.min(bigBox ? 56 : 36, Math.max(20, Math.min(tileH * 0.32, tileH - 62)), tileW / (Math.max(2.5, len) * 0.66)));
              const last = hist[hist.length - 1] ?? 0;
              return (
                <div key={key} className="relative flex min-h-0 min-w-0 flex-col gap-1 overflow-hidden pr-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-micro font-medium uppercase tracking-[0.06em] text-[color:var(--w-muted)]">{m.l}</span>
                    {tileW >= 112 && Math.abs(pct) >= 1 && <span title={`Change over the last ${back} readings`} className="whitespace-nowrap text-xs tabular-nums" style={{ color: delta > 0 ? STATE.warn : STATE.ok }}>
                      {`${delta > 0 ? "▲" : "▼"} ${fmt(Math.abs(pct), 0)}%`}
                    </span>}
                  </div>
                  <span className="whitespace-nowrap font-bold leading-none tracking-[-0.01em] tabular-nums" style={{ fontSize: big, ...numFont(sk) }}>
                    {shown}
                    <Unit>{m.u}</Unit>
                  </span>
                  {tileH > 126 && m.sub && <span className="truncate text-xs text-[color:var(--w-faint)]">{m.sub}</span>}
                  {tileH > 100 ? (
                    <div className="relative mt-auto h-[38%] min-h-4.5 max-h-10">
                      <Spark values={hist} min={0} max={m.max} className="absolute inset-0 h-full" />
                      <span className="absolute right-0 h-1.75 w-1.75 -translate-y-1/2 translate-x-1/2 rounded-full bg-[var(--w-accent)]" style={{ top: `${100 - ((last - 0) / ((m.max ?? Math.max(...hist) * 1.08) || 1)) * 94 - 3}%`, boxShadow: "0 0 0 3px color-mix(in oklab, var(--w-accent) 22%, transparent)" }} />
                    </div>
                  ) : (
                    tileH >= 76 && <Spark values={hist} min={0} max={m.max} className="mt-auto h-6 w-full" />
                  )}
                </div>
              );
            })}
          </div>
        );
      }}
    </Widget>
  );
}
