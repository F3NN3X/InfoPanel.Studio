import type { ReactNode } from "react";
import { Widget, shell, get, num, fmt, has, stacksIn, useSkin, useIpTag, ToneCue, hw, TONES, useEmptyMark, type IpTagExtra, type ShellProps } from "../kit";
import { fpsSubLine } from "../shared/fps-line";
import { fpsIdleText, fpsReader } from "../shared/fps-data";
import { meta } from "./meta";

export { meta };

export type OsdCell = "fps" | "low" | "ft" | "gpu" | "cpu" | "vram" | "display";

export interface OsdStripProps extends ShellProps {
  /** Subset / order of the cells; default = all. */
  cells?: OsdCell[];
  /** Fps target; default = refresh rate. */
  target?: number;
}

/** The content height (px) under which a cell's label and value go on one line. */
const INLINE_H = 52;
/** The colours a dropped frame rate takes: below half and below three quarters of the target; the card's, readable on a light pack too. */
const DROP_CRIT = TONES.crit;
const DROP_WARN = TONES.warn;

/** A stacked cell's height (px) at its value size, for how many rows fit. */
const STACK_CELL_H = { 28: 66, 32: 70 } as const;

/** The strip's panel: a step off the card it sits on, in the card's own ink (docs/theming.md), on a light Look too. */
const OSD_BG = "bg-w-osd";

export default function OsdStrip(p: OsdStripProps) {
  const d = p.data;
  const sk = useSkin();
  // under a pack the values leave the OSD's own face (IBM Plex) to the pack's fonts: the app's mono, which a pack's CSS may set
  const packMono = p.packId && !sk.numReadout ? " font-mono" : "";
  const r = fpsReader(d);
  const cpu = hw(d).cpu,
    gpu = hw(d).gpu;
  const libreOf = (k: string) => num(get(d, `libre.${k}`));
  const fps = r.value("fps"),
    low = r.value("low1"),
    ft = r.value("frametime"),
    hz = r.value("refresh");
  const idle = !(fps > 0);
  const idleText = fpsIdleText(r);
  // a source to pick is an empty state: the strip reads nothing until one is chosen
  const pickMark = useEmptyMark();
  const target = p.target ?? hz;
  const drop = (v: number): string | null => (idle || !Number.isFinite(v) ? null : v < target * 0.5 ? DROP_CRIT : v < target * 0.75 ? DROP_WARN : null);
  const res = String(r.text("resolution")).replace(/\s/g, ""),
    resL = /3840x2160/.test(res) ? "4K" : /2560x1440/.test(res) ? "1440p" : /1920x1080/.test(res) ? "1080p" : res;
  const ALL: Record<OsdCell, [string, string, string | null]> = {
    fps: ["FPS", idle ? "—" : fmt(fps), drop(fps)],
    low: ["1% low", idle ? "—" : fmt(low), drop(low)],
    ft: ["Frame time", idle ? "—" : `${fmt(ft, 1)} ms`, null],
    gpu: ["GPU", `${fmt(libreOf(`${gpu}_gpu_core_load`), 0)}% · ${fmt(libreOf(`${gpu}_gpu_core`), 0)}°`, null],
    cpu: ["CPU", `${fmt(libreOf(`${cpu}_cpu_total`), 0)}%`, null],
    vram: ["VRAM", `${fmt(libreOf(`${gpu}_gpu_memory_used`) / 1024, 1)} GB`, null],
    display: ["Display", resL || hz > 0 ? `${resL} · ${fmt(hz)} Hz` : "—", null],
  };
  const keys = (p.cells ?? (Object.keys(ALL) as OsdCell[])).filter((k) => k in ALL);
  // Each cell's readings for InfoPanel: one per part of its text (the GPU cell is a load and a temperature).
  const tag = useIpTag();
  const IP: Partial<Record<OsdCell, [string, IpTagExtra][]>> = {
    fps: [[r.key("fps"), { decimals: 0, unit: "" }]],
    low: [[r.key("low1"), { decimals: 0, unit: "" }]],
    ft: [[r.key("frametime"), { decimals: 1, unit: " ms" }]],
    gpu: [[`libre.${gpu}_gpu_core_load`, { decimals: 0, unit: "%" }], [`libre.${gpu}_gpu_core`, { decimals: 0, unit: "°" }]],
    cpu: [[`libre.${cpu}_cpu_total`, { decimals: 0, unit: "%" }]],
    vram: [[`libre.${gpu}_gpu_memory_used`, { decimals: 1, unit: " GB", mul: 1 / 1024 }]],
  };
  // Tagged (the studio canvas only), a two-part text is two spans; elsewhere the cell's markup is as it was.
  const shownAs = (k: OsdCell, v: string): ReactNode => {
    const parts = IP[k]?.map(([key, extra]) => tag(key, extra)) ?? [];
    if (!parts[0]?.["data-ip-key"]) return v;
    if (parts.length === 1) return <span {...parts[0]}>{v}</span>;
    const [a, b] = v.split(" · ");
    return (
      <>
        <span {...parts[0]}>{a}</span> · <span {...parts[1]}>{b}</span>
      </>
    );
  };
  return (
    <Widget
      {...shell(p)}
      showHeader={false}
      namesItself
      compact={(box) =>
        box.shape === "strip" ? undefined : { label: "FPS", value: idle ? "—" : fps, sub: idle ? idleText : fpsSubLine(low, ft), idle: idle ? idleText : undefined, kind: "value", icon: idle ? "sports_esports" : "videogame_asset", t: drop(fps) === DROP_CRIT ? "crit" : drop(fps) ? "warn" : "ok" }
      }
      studio={{ label: "OSD", live: !idle, value: idle ? "—" : fps, unit: idle ? "" : "fps", rows: keys.map((k) => ({ n: ALL[k][0], v: ALL[k][1] })) }}
    >
      {({ w, h }) => {
        // not a strip (a square-ish zone): two columns of cells, label over a big value, as many rows as fit
        if (stacksIn(w, h)) {
          const big = h >= 340 ? 32 : 28;
          const shown = keys.slice(0, 2 * Math.max(1, Math.floor((h - 28) / (STACK_CELL_H[big] + 1))));
          return (
            <div data-part="body" className="flex h-full flex-col justify-center gap-1.5">
              <div className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-md bg-w-border ring-1 ring-w-border">
                {shown.map((k, i) => {
                  const [l, v, c] = ALL[k];
                  return (
                    <div key={k} className={`flex min-w-0 flex-col gap-1 ${OSD_BG} px-3 py-3 ${i === shown.length - 1 && i % 2 === 0 ? "col-span-2" : ""}`}>
                      <span className="truncate text-micro font-semibold uppercase tracking-[0.08em] text-[color:var(--w-muted)]">{l}</span>
                      <span
                        className={`truncate font-medium leading-none tabular-nums text-[color:var(--w-fg)]${packMono}`}
                        style={{ fontSize: big, fontFamily: sk.numReadout ? sk.num : p.packId ? undefined : "'IBM Plex Mono','JetBrains Mono',ui-monospace,monospace", color: c ?? (k === "fps" && !idle ? "var(--w-accent)" : undefined) }}
                      >
                        {c && <ToneCue t={c === DROP_CRIT ? "crit" : "warn"} size="0.75em" />}
                        {shownAs(k, v)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <span {...(r.ambiguous ? pickMark : {})} className="truncate text-micro text-[color:var(--w-faint)]">
                {r.label}: {r.ambiguous ? idleText : has(r.text("windowTitle")) ? r.text("windowTitle") : "—"}
                {/✓|enabled/i.test(r.text("benchmark")) ? " · benchmark mode on" : ""}
              </span>
            </div>
          );
        }
        // Under INLINE_H the label and the value share one line, so the strip still fits.
        const inline = h > 0 && h < INLINE_H;
        const n = Math.max(1, Math.min(keys.length, Math.floor(w / (inline ? 160 : 92))));
        return (
          <div data-part="body" className="flex h-full flex-col justify-center gap-1.5">
            <div className={`grid min-w-0 overflow-hidden rounded-md ${OSD_BG} ring-1 ring-w-border`} style={{ gridTemplateColumns: `repeat(${n}, minmax(0,1fr))` }}>
              {keys.slice(0, n).map((k, i) => {
                const [l, v, c] = ALL[k];
                return (
                  <div key={k} className={`flex min-w-0 ${inline ? "items-baseline gap-1.5 px-2 py-1" : "flex-col gap-0.5 px-2.5 py-1.5"} ${i ? "border-l border-w-border" : ""}`}>
                    <span className={`${inline ? "shrink-0 " : ""}truncate text-micro font-semibold uppercase tracking-[0.08em] text-[color:var(--w-muted)]`}>{l}</span>
                    <span
                      className={`truncate ${inline && h < 30 ? "text-body" : "text-title"} font-medium tabular-nums text-[color:var(--w-fg)]${packMono}`}
                      style={{ fontFamily: sk.numReadout ? sk.num : p.packId ? undefined : "'IBM Plex Mono','JetBrains Mono',ui-monospace,monospace", color: c ?? (k === "fps" && !idle ? "var(--w-accent)" : undefined) }}
                    >
                      {c && <ToneCue t={c === DROP_CRIT ? "crit" : "warn"} size="0.75em" />}
                      {shownAs(k, v)}
                    </span>
                  </div>
                );
              })}
            </div>
            {h > 90 && (
              <span {...(r.ambiguous ? pickMark : {})} className="truncate text-micro text-[color:var(--w-faint)]">
                {r.label}: {r.ambiguous ? idleText : has(r.text("windowTitle")) ? r.text("windowTitle") : "—"}
                {/✓|enabled/i.test(r.text("benchmark")) ? " · benchmark mode on" : ""}
              </span>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
