import type { ModuleSettings } from "@/modules/types";
import { roomy, StatGrid, Widget, shell, get, num, fmt, unitStat, pretty, Metric, Ring, Spark, Stat, BarRow, useHistory, tone, Empty, hw, STATE, Num, type ShellProps } from "../kit";
import { fpsReader } from "../shared/fps-data";
import GpuRings, { type GpuRingsProps } from "./GpuRings";
import { meta } from "./meta";

export { meta };

export interface GpuMonitorProps extends ShellProps {
  look?: ModuleSettings;
  gpu?: string;
  warnTemp?: number;
  critTemp?: number;
}

/** The view: `monitor` the card (the default), `rings` the GPU Rings widget until config v19. */
export type GpuMonitorView = "monitor" | "rings";

/** Each view's props: the rings view reads the two rings and their colours. */
export type GpuMonitorWidgetProps = GpuMonitorProps & Pick<GpuRingsProps, "outer" | "inner" | "colors"> & { view?: GpuMonitorView };

export default function GpuMonitor(p: GpuMonitorWidgetProps) {
  return p.view === "rings" ? <GpuRings {...p} /> : <Monitor {...p} />;
}

function Monitor(p: GpuMonitorProps) {
  const d = p.data;
  const id = p.gpu ?? hw(d).gpu;
  const k = (s: string) => num(get(d, `libre.${id}_${s}`));
  const loadKey = `libre.${id}_gpu_core_load`;
  const load = k("gpu_core_load"),
    temp = k("gpu_core"),
    // the die's hot spot (0 on cards without one, RTX 50), else the memory junction
    hotSpot = k("gpu_hot_spot"),
    hasHotSpot = Number.isFinite(hotSpot) && hotSpot > 0,
    hot = hasHotSpot ? hotSpot : k("gpu_memory_junction"),
    watts = k("gpu_package");
  const used = k("gpu_memory_used"),
    total = k("gpu_memory_total");
  const fans = [1, 2, 3].map((i) => k(`gpu_fan_${i}`)).filter(Number.isFinite);
  const engines: [string, number][] = [["3D", k("d3d_3d")], ["Copy", k("d3d_copy")], ["Decode", k("d3d_video_decode")], ["Encode", k("d3d_video_encode")], ["Mem ctrl", k("gpu_memory_controller")], ["Video eng", k("gpu_video_engine")]];
  const hist = useHistory(load);
  if (!id)
    return (
      <Widget {...shell(p)} title="GPU" icon="developer_board">
        <Empty />
      </Widget>
    );
  const name = p.title ?? (fpsReader(d).text("gpuName") || pretty(id)).replace(/^NVIDIA GeForce /i, "");
  const warnT = p.warnTemp ?? 75,
    critT = p.critTemp ?? 85;
  const tt = tone(temp, warnT, critT);
  return (
    <Widget
      {...shell(p)}
      title={name}
      icon="developer_board"
      compact={{ label: "GPU", value: load, unit: "%", sub: `${fmt(temp, 0)}°C · ${fmt(watts, 0)} W`, hist, min: 0, max: 100 }}
      right={
        <span className="tabular-nums" style={{ color: tt === "ok" ? "var(--w-fg)" : STATE[tt] }}>
          {fmt(temp, 0)}°C
        </span>
      }
    >
      {({ size, w, h }) =>
        size === "xs" ? (
          <div className="flex h-full items-center justify-between gap-2">
            <Metric ipKey={loadKey} label="GPU" value={load} unit="%" scale="lg" />
            <div className="text-right text-micro leading-tight text-[color:var(--w-muted)]">
              <div className="tabular-nums text-[color:var(--w-fg)]">{fmt(watts, 0)} W</div>
              {fmt(temp, 0)}°C
            </div>
          </div>
        ) : size === "sm" ? (
          <div className="flex h-full items-center gap-3">
            <Ring ipKey={loadKey} value={load} className="h-full max-h-28">
              <Num ipKey={loadKey} ipUnit="%" className="text-xl font-semibold">
                {fmt(load, 0)}
                <span className="text-xs text-[color:var(--w-muted)]">%</span>
              </Num>
            </Ring>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <BarRow label="VRAM" value={used} max={total} display={`${fmt(used / 1024, 1)} GB`} />
              <div className="grid grid-cols-2 gap-2">
                <Stat label="Power" value={fmt(watts, 0)} unit="W" />
                <Stat label="Clock" value={`${fmt(k("gpu_core_clock"), 0)}`} />
              </div>
            </div>
          </div>
        ) : (
          <div data-part="body" className="flex h-full flex-col gap-3">
            <div className="flex items-end gap-5 [[data-wp-roomy]_&]:flex-col [[data-wp-roomy]_&]:items-start [[data-wp-roomy]_&]:gap-3">
              <Metric ipKey={loadKey} value={load} unit="%" scale={size === "lg" ? "xl" : "lg"} sub="Core load" />
              <div className="grid flex-1 grid-cols-3 gap-3 [[data-wp-roomy]_&]:w-full [[data-wp-roomy]_&]:flex-none">
                <Stat label="Power" value={fmt(watts, 1)} unit="W" />
                <Stat label="Core" value={fmt(k("gpu_core_clock"), 0)} unit="MHz" />
                <Stat label={hasHotSpot ? "Hotspot" : "Memory"} value={fmt(hot, 0)} unit="°C" />
              </div>
            </div>
            <BarRow label="VRAM" value={used} max={total} hint={`of ${fmt(total / 1024, 0)} GB`} display={`${fmt(used / 1024, 1)} GB`} />
            {size === "md" ? (
              <Spark ipKey={loadKey} values={hist} min={0} max={100} marks={roomy(w, h)} format={(v) => `${fmt(v, 0)} %`} className="min-h-0 flex-1" />
            ) : (
              <>
                <div className="grid grid-cols-3 gap-x-4 gap-y-2.5">
                  {engines.map(([l, v]) => (
                    <BarRow key={l} label={l} value={v} />
                  ))}
                </div>
                <Spark ipKey={loadKey} values={hist} min={0} max={100} className="min-h-0 flex-1" />
                <StatGrid
                  cols={4}
                  items={[
                    { label: "Mem clock", ...unitStat(k("gpu_memory_clock"), "MHz") },
                    { label: "Voltage", ...unitStat(k("gpu_core_voltage"), "V", 3) },
                    { label: "Board power", ...unitStat(k("gpu_board_power"), "%", 1) },
                    { label: "Fans", ...(fans.length ? unitStat(fans.reduce((a, b) => a + b, 0) / fans.length, "RPM") : { value: "–" }) },
                  ]}
                />
              </>
            )}
          </div>
        )
      }
    </Widget>
  );
}
