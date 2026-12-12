import { SKINS } from "../core/theme";
import { readCpuFlat, readSystemFlat } from "@/lib/system-metrics";
import { inUnit } from "@/modules/setting-readers";
import type { ModuleSettings } from "@/modules/types";
import { fitRows, roomy, StatGrid, Widget, shell, get, num, fmt, unitStat, pretty, Metric, Ring, Spark, Stat, useHistory, tone, Empty, heat, hw, Num, scaleY, type ShellProps } from "../kit";
import { meta } from "./meta";

export { meta };

export interface CpuMonitorProps extends ShellProps {
  look?: ModuleSettings;
  cpu?: string;
  coreView?: "bars" | "heatmap" | "off";
  coreMetric?: "load" | "clock";
  heatRamp?: "accent" | "thermal";
  warn?: number;
  crit?: number;
  /** The unit its temperatures read in (default °C). */
  tempUnit?: "c" | "f";
  /** The temperatures' decimals; unset: none in the header and card, one for the Tctl/Tdie (Intel: Package) stat. */
  decimals?: number;
}

interface Core {
  i: number;
  load: number;
  mhz: number;
  vid: number;
  w: number;
}

export default function CpuMonitor(p: CpuMonitorProps) {
  const d = p.data;
  const id = p.cpu ?? hw(d).cpu;
  const k = (s: string) => get(d, `libre.${id}_${s}`);
  const totalKey = `libre.${id}_cpu_total`;
  const total = num(k("cpu_total")),
    maxCore = num(k("cpu_core_max"));
  // temperature, power and clock by role, so Intel's key shapes read as well as AMD's
  const cpu = id ? readCpuFlat(d ?? {}, id) : undefined;
  const temp = cpu?.temp ?? NaN,
    power = cpu?.power ?? NaN,
    clock = cpu?.clock ?? NaN;
  // the board's, where it reports them (an ASUS embedded controller, a Super I/O chip, HWiNFO)
  const board = readSystemFlat(d ?? {}).board;
  const vrm = board.vrm ?? NaN,
    fan = board.cpuFan ?? NaN;
  const either = (a: number, b: number) => (Number.isFinite(a) ? a : b);
  const cores: Core[] = (cpu?.cores ?? []).slice(0, 64).map((load, n) => {
    const i = n + 1;
    // AMD: `core__N__effective`, `core__N_vid`; Intel: `cpu_core__N_clock`, `cpu_core__N_voltage`
    return { i, load, mhz: either(num(k(`core__${i}__effective`)), num(k(`cpu_core__${i}_clock`))), vid: either(num(k(`core__${i}_vid`)), num(k(`cpu_core__${i}_voltage`))), w: either(num(k(`core__${i}__smu`)), num(k(`cpu_core__${i}_power`))) };
  });
  const hist = useHistory(total);
  if (!id)
    return (
      <Widget {...shell(p)} title="CPU" icon="memory">
        <Empty />
      </Widget>
    );
  const view = p.coreView ?? "bars",
    metric = p.coreMetric ?? "load";
  // a core without a clock reading (NaN) must not poison the scale, nor draw a NaN bar
  const maxMhz = Math.max(1, ...cores.map((c) => c.mhz).filter(Number.isFinite));
  const cv = (c: Core) => (metric === "clock" ? (Number.isFinite(c.mhz) ? (c.mhz / maxMhz) * 100 : 0) : c.load);
  const cols = Math.min(cores.length, 8);
  const sq = SKINS[p.skin ?? "default"]?.cellSquare ? "rounded-none" : "rounded-5";
  const warn = p.warn ?? 75,
    crit = p.crit ?? 90;
  const name = p.title ?? pretty(id).replace(/^AMD Ryzen (\d) /, "Ryzen $1 ");
  /** A °C reading in the temperature unit, with the chosen decimals (else `auto`). */
  const degStat = (c: number, auto: number) => unitStat(inUnit(c, p.tempUnit ?? "c"), p.tempUnit === "f" ? "°F" : "°C", p.decimals ?? auto);
  const deg = (c: number, auto: number) => {
    const { value, unit } = degStat(c, auto);
    return value + unit;
  };
  return (
    <Widget
      {...shell(p)}
      title={name}
      icon="memory"
      compact={{ label: "CPU", value: total, unit: "%", sub: Number.isFinite(temp) && temp > 0 ? `${deg(temp, 0)} · ${fmt(power, 0)} W` : `${fmt(power, 0)} W`, hist, min: 0, max: 100, t: tone(total, warn, crit) }}
      right={Number.isFinite(temp) && temp > 0 && <span className="tabular-nums text-[color:var(--w-fg)]">{deg(temp, 0)}</span>}
    >
      {({ size, w, h }) =>
        size === "xs" ? (
          <div className="flex h-full items-center justify-between gap-2">
            <Metric ipKey={totalKey} label={h >= 72 ? "CPU" : undefined} value={total} unit="%" scale={h >= 100 ? "lg" : h >= 60 ? "md" : "sm"} t={tone(total, warn, crit)} />
            <Spark ipKey={totalKey} values={hist} min={0} max={100} className="h-8 w-1/2" />
          </div>
        ) : size === "sm" ? (
          <div className="flex h-full items-center gap-3">
            <Ring ipKey={totalKey} value={total} t={tone(total, warn, crit)} className="h-full max-h-28">
              <Num ipKey={totalKey} ipUnit="%" className="text-xl font-semibold">
                {fmt(total, 0)}
                <span className="text-xs text-[color:var(--w-muted)]">%</span>
              </Num>
            </Ring>
            <div className="grid min-w-0 flex-1 gap-1.5">
              {[
                <Stat key="max" label="Max core" value={fmt(maxCore, 0)} unit="%" />,
                <Stat key="pkg" label="Package" value={fmt(power, 1)} unit="W" />,
                <Stat key="clk" label="Clock" value={fmt(clock / 1000, 2)} unit="GHz" />,
              ].slice(0, h > 0 ? fitRows(h, 41, 6) : 3)}
            </div>
          </div>
        ) : (
          <div data-part="body" className="flex h-full flex-col gap-3">
            <div className="flex items-end gap-5 [[data-wp-roomy]_&]:flex-col [[data-wp-roomy]_&]:items-start [[data-wp-roomy]_&]:gap-3">
              <Metric ipKey={totalKey} value={total} unit="%" scale={size === "lg" ? "xl" : "lg"} sub="Total load" t={tone(total, warn, crit)} />
              <div className="grid flex-1 grid-cols-3 gap-3 [[data-wp-roomy]_&]:w-full [[data-wp-roomy]_&]:flex-none">
                <Stat label="Max core" value={fmt(maxCore, 0)} unit="%" />
                <Stat label="Package" value={fmt(power, 1)} unit="W" />
                <Stat label="Avg clock" value={fmt(clock / 1000, 2)} unit="GHz" />
              </div>
            </div>
            {size === "md" && <Spark ipKey={totalKey} values={hist} min={0} max={100} marks={roomy(w, h)} format={(v) => fmt(v, 0)} className="min-h-0 flex-1" />}
            {cores.length > 0 && view === "heatmap" && (
              // rows share the height left over (20px at most below large), so a short box squeezes them instead of overflowing
              <div className="grid min-h-0 flex-1 gap-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridAutoRows: "minmax(0,1fr)", maxHeight: size === "lg" ? undefined : Math.ceil(cores.length / cols) * 24 - 4 }}>
                {cores.map((c) => {
                  const v = cv(c);
                  return (
                    <div
                      key={c.i}
                      title={`Core ${c.i} · ${fmt(c.load, 0)}% · ${fmt(c.mhz, 0)} MHz · ${fmt(c.vid, 2)} V · ${fmt(c.w, 1)} W`}
                      className={`flex items-center justify-center ${sq} text-micro font-medium tabular-nums`}
                      style={{ background: heat(v, p.heatRamp ?? "accent"), color: v > 55 ? "#0c0c0e" : "var(--w-muted)" }}
                    >
                      {size === "lg" && (metric === "clock" ? fmt(c.mhz / 1000, 1) : fmt(c.load, 0))}
                    </div>
                  );
                })}
              </div>
            )}
            {cores.length > 0 && view === "bars" && (
              <div className="grid min-h-0 flex-1 gap-1" style={{ gridTemplateColumns: `repeat(${size === "lg" ? cores.length : cols}, minmax(0,1fr))`, gridAutoRows: "minmax(0,1fr)", maxHeight: size === "lg" ? undefined : Math.ceil(cores.length / cols) * 24 - 4 }}>
                {cores.map((c) => {
                  const v = cv(c);
                  return (
                    <div key={c.i} title={`Core ${c.i} · ${fmt(c.load, 0)}% · ${fmt(c.mhz, 0)} MHz · ${fmt(c.vid, 2)} V`} className={`relative flex h-full flex-col justify-end overflow-hidden ${sq} bg-[color:var(--w-track)]`}>
                      <div className={`h-full w-full ${sq} transition-transform duration-700 ease-out`} style={{ ...scaleY(Math.max(4, v)), background: "var(--w-accent)", opacity: 0.4 + v / 170 }} />
                      {size === "lg" && <span className="absolute inset-x-0 bottom-0.5 text-center text-micro tabular-nums text-[color:var(--w-fg)]/80">{c.i}</span>}
                    </div>
                  );
                })}
              </div>
            )}
            {size === "lg" && (
              <StatGrid
                cols={4}
                items={[
                  { label: /^amd/.test(id) ? "Tctl/Tdie" : "Package", ...degStat(temp, 1) },
                  { label: "Core VID", ...unitStat(cores[0]?.vid ?? NaN, "V", 2) },
                  { label: "VRM", ...(Number.isFinite(vrm) ? degStat(vrm, 0) : { value: "–" }) },
                  { label: "CPU fan", ...(Number.isFinite(fan) ? unitStat(fan, "RPM") : { value: "–" }) },
                ]}
              />
            )}
          </div>
        )
      }
    </Widget>
  );
}
