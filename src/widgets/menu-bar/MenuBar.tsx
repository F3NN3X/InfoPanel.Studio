import { useState } from "react";
import { readSystemFlat } from "@/lib/system-metrics";
import type { ModuleSettings } from "@/modules/types";
import { PriorityRow } from "../core/PriorityRow";
import { Widget, shell, lowStrip, get, num, fmt, gbParts, fmtRate, adapterOf, firstDisk, Spark, useHistory, tone, TONES, useSkin, numFont, hw, type RateUnit, type ShellProps } from "../kit";
import { meta } from "./meta";

export { meta };

export type Key = "cpu" | "gpu" | "temp" | "mem" | "down" | "up" | "nvme";
interface Item {
  k: string;
  /** The reading (bars and tones scale by it). */
  v: number;
  u: string;
  /** The value as shown, when it is not `fmt(v, 0)` + `u` (a rate in the chosen unit). */
  text?: [value: string, unit: string];
  max?: number;
  warn?: number;
  crit?: number;
  /** Detail readings: label, value, unit. */
  more: [string, string, string?][];
}

export interface MenuBarProps extends ShellProps {
  look?: ModuleSettings;
  items?: Key[];
  stacked?: boolean;
  dropdown?: boolean;
  /** The item shown selected, with its detail, until one is clicked (for screens nobody touches). */
  active?: Key;
  /** Network adapter for Down / Up; default = the busiest. */
  adapter?: string;
  /** The Down / Up unit, as Network Traffic's Speed units. */
  rateUnit?: RateUnit;
}

/** A rate as [value, unit] for the item's two-part readout. */
const rateText = (bytesPerSec: number, unit: RateUnit | undefined): [string, string] => {
  const s = fmtRate(bytesPerSec, unit);
  const at = s.lastIndexOf(" ");
  return at < 0 ? [s, ""] : [s.slice(0, at), s.slice(at + 1)];
};

export default function MenuBar(p: MenuBarProps) {
  const d = p.data;
  const sk = useSkin();
  const cpu = hw(d).cpu,
    gpu = hw(d).gpu;
  const disk = firstDisk(hw(d).disks);
  const libreOf = (k: string) => num(get(d, `libre.${k}`));
  const r = readSystemFlat(d ?? {});
  // the GPU's die hot spot, where the card reports one
  const c = { ...r.cpu, hot: r.gpu.hotspot };
  // the same adapter, readings (bytes per second) and units as Network Traffic
  const net = adapterOf(d, p.adapter);
  const netNumOf = (k: string) => (net ? libreOf(`${net}_${k}`) : NaN);
  const dn = netNumOf("download_speed"),
    up = netNumOf("upload_speed");
  const ALL: Record<Key, Item> = {
    cpu: { k: "CPU", v: libreOf(`${cpu}_cpu_total`), u: "%", max: 100, more: [["Package", fmt(c.power ?? NaN, 0), "W"], ["Max core", fmt(libreOf(`${cpu}_cpu_core_max`), 0), "%"], ["Clock", fmt((c.clock ?? NaN) / 1000, 2), "GHz"]] },
    gpu: { k: "GPU", v: libreOf(`${gpu}_gpu_core_load`), u: "%", max: 100, more: [["Power", fmt(libreOf(`${gpu}_gpu_package`), 0), "W"], ["Clock", fmt(libreOf(`${gpu}_gpu_core_clock`), 0), "MHz"], ["VRAM", fmt(libreOf(`${gpu}_gpu_memory_used`) / 1024, 1), "GB"]] },
    temp: { k: "Temp", v: libreOf(`${gpu}_gpu_core`), u: "°", max: 100, warn: 75, crit: 85, more: [["CPU", fmt(c.temp ?? NaN, 0), "°C"], [c.hot === undefined ? "Memory" : "Hotspot", fmt(c.hot ?? libreOf(`${gpu}_gpu_memory_junction`), 0), "°C"]] },
    mem: { k: "Mem", v: libreOf("total_memory_memory"), u: "%", max: 100, warn: 85, crit: 95, more: [["Used", fmt(libreOf("total_memory_memory_used"), 1), "GB"], ["Free", fmt(libreOf("total_memory_memory_available"), 1), "GB"]] },
    down: { k: "↓ Down", v: dn, u: "", text: rateText(dn, p.rateUnit), more: [["Downloaded", ...gbParts(netNumOf("data_downloaded"))], ["Utilisation", fmt(netNumOf("network_utilization"), 1), "%"]] },
    up: { k: "↑ Up", v: up, u: "", text: rateText(up, p.rateUnit), more: [["Uploaded", ...gbParts(netNumOf("data_uploaded"))], ["Utilisation", fmt(netNumOf("network_utilization"), 1), "%"]] },
    nvme: { k: "NVMe", v: libreOf(`${disk}_composite_temperature`) || libreOf(`${disk}_temperature`), u: "°", max: 90, warn: 70, crit: 80, more: [["Life", fmt(libreOf(`${disk}_life`), 0), "%"], ["Read", ...rateText(libreOf(`${disk}_read_rate`), undefined)]] },
  };
  const keys = p.items ?? (Object.keys(ALL) as Key[]);
  const H: Record<Key, number[]> = {
    cpu: useHistory(ALL.cpu.v, 40, 0.5),
    gpu: useHistory(ALL.gpu.v, 40, 0.5),
    temp: useHistory(ALL.temp.v, 40, 0.5),
    mem: useHistory(ALL.mem.v, 40, 0.5),
    down: useHistory(ALL.down.v, 40, 0.5),
    up: useHistory(ALL.up.v, 40, 0.5),
    nvme: useHistory(ALL.nvme.v, 40, 0.5),
  };
  // A click overrides the active item until the setting changes (the pick is kept per active value).
  const [picked, setPicked] = useState<{ for: Key | undefined; key: Key | null } | null>(null);
  const open = picked && picked.for === p.active ? picked.key : (p.active ?? null);
  const setOpen = (key: Key | null) => setPicked({ for: p.active, key });
  const shown = (m: Item): [string, string] => m.text ?? [fmt(m.v, 0), m.u];
  return (
    <Widget
      {...shell(p)}
      fixedType
      showHeader={false}
      compact={(box) => (box.shape === "strip" ? undefined : { label: "CPU · GPU", value: ALL.cpu.v, unit: "%", sub: `GPU ${fmt(ALL.gpu.v, 0)}% · Mem ${fmt(ALL.mem.v, 0)}%`, hist: H.cpu, min: 0, max: 100 })}
      studio={{ label: "Glance", value: ALL.cpu.v, unit: "%", sub: "CPU", hist: H.cpu, min: 0, max: 100, rows: keys.map((key) => ({ n: ALL[key].k, v: shown(ALL[key]).join(ALL[key].text ? " " : ""), pct: ALL[key].max ? (ALL[key].v / ALL[key].max!) * 100 : undefined })) }}
    >
      {({ w, h, outerH }) => {
        // one short grid row: the bar fills the row and its items fill the bar (a finger's target the card's height), each label beside its value
        const low = lowStrip(outerH);
        const stacked = !low && (p.stacked ?? h >= 40);
        const per = stacked ? 74 : 92,
          n = Math.max(1, Math.min(keys.length, Math.floor((w - 8) / per)));
        // a tall zone shows a detail card even before an item is picked (the first one), so it is never an empty card
        const detailKey = open ?? keys[0];
        const it = detailKey ? ALL[detailKey] : undefined;
        // the items that fit; the open one always stays among them (it takes the last place)
        const first = keys.slice(0, n);
        const visible = open && keys.includes(open) && !first.includes(open) ? [...first.slice(0, n - 1), open] : first;
        // `fixedH`: one tab's height in the one-row bar, px; the tabs of a taller bar take their own
        const tab = (key: Key, fixedH?: number) => {
          const m = ALL[key],
            t = tone(m.v, m.warn, m.crit),
            on = open === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => p.dropdown !== false && setOpen(on ? null : key)}
              style={fixedH === undefined ? undefined : { height: fixedH }}
              className={`flex ${low ? "min-h-0" : "min-h-8.5"} min-w-0 ${fixedH === undefined ? "flex-1" : "shrink-0"} items-center gap-2 rounded-md px-2.5 ${low ? "py-0.5" : "py-1"} text-left transition-colors ${on ? "bg-[var(--w-accent)] text-w-ink" : "hover:bg-[color:var(--w-track)]"}`}
            >
              <span className={`grid min-w-0 leading-[1.05] ${stacked ? "" : "grid-flow-col items-baseline gap-1.5"}`}>
                <span className={`truncate text-micro font-semibold uppercase tracking-[0.08em] ${on ? "opacity-80" : "text-[color:var(--w-muted)]"}`}>{m.k}</span>
                <span className="whitespace-nowrap text-lead font-semibold tabular-nums" style={{ ...numFont(sk), color: !on && t !== "ok" ? TONES[t] : undefined }}>
                  {shown(m)[0]}
                  <small className={`text-micro font-medium ${m.text ? "ml-0.5" : ""}`}>{shown(m)[1]}</small>
                </span>
              </span>
              {w / n > 120 && (
                <span className="ml-auto flex h-5.5 w-10.5 shrink-0 items-end gap-px">
                  {H[key].slice(-14).map((v, i) => (
                    <i key={i} className="min-h-px flex-1 rounded-t-[1px] bg-current opacity-80" style={{ height: `${Math.max(4, (v / (m.max ?? Math.max(1, ...H[key]))) * 100)}%` }} />
                  ))}
                </span>
              )}
            </button>
          );
        };
        return (
          <div data-part="body" className="flex h-full flex-col gap-2.5">
            <div className={`flex shrink-0 ${low ? "" : "flex-wrap "}gap-0.5 rounded-lg border border-[color:var(--w-track)] bg-[color:var(--w-track)] ${low ? "h-full items-center p-0.5" : "p-1"}`}>
              {low ? (
                // one short grid row: the tabs that fit by priority (the first ones stay longest, the open one never drops), each a finger's target the bar's height
                <PriorityRow
                  className="w-full justify-between"
                  gap={2}
                  items={keys.map((key, i) => ({ key, label: `${ALL[key].k} ${shown(ALL[key]).join(" ")}`.trim(), priority: keys.length - i, alert: open === key, node: tab(key, Math.max(0, h - 6)) }))}
                />
              ) : (
                visible.map((key) => tab(key))
              )}
            </div>
            {/* the detail needs the bar (~44px) plus its own ~110px; shorter zones keep just the selected tab */}
            {it && detailKey && h >= 160 && (
              <div className="flex min-h-0 flex-1 flex-col gap-2 rounded-10 border border-[color:var(--w-track)] bg-w-wash-2 p-3 shadow-[0_8px_24px_-12px_rgba(0,0,0,.5)]">
                <div className="flex items-baseline justify-between gap-3">
                  <b className="text-sm font-semibold">{it.k}</b>
                  <span className="text-stat font-bold leading-none tabular-nums" style={{ ...numFont(sk) }}>
                    {shown(it)[0]}
                    <span className={`text-[0.6em] font-semibold ${it.text ? "ml-1" : ""}`}>{shown(it)[1]}</span>
                  </span>
                </div>
                <Spark values={H[detailKey]} min={0} max={it.max} className="min-h-6 flex-1" />
                <div className="grid gap-x-4 gap-y-1 text-xs" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(100px, 1fr))" }}>
                  {it.more.map(([a, b, u]) => (
                    <div key={a} className="flex flex-col">
                      <span className="text-micro uppercase tracking-[0.06em] text-[color:var(--w-muted)]">{a}</span>
                      <span className="font-medium tabular-nums">
                        {b}
                        {u && <span className="ml-0.5 text-[color:var(--w-muted)]">{u}</span>}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
