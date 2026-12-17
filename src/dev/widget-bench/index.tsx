// The widget bench (`?widget-bench`; dev builds, or a build with VITE_WIDGET_BENCH=1): N placements of one widget on a page, fed
// through the real sensor store by a stand-in Data API stream, so a built-in widget and a scripted one (src/widgets/scripted) are
// measured on the same path the kiosk takes. tools/bench/widgets.mjs drives it and reads `window.__bench`.
//
//   ?widget-bench&mode=builtin|builtin-bars|scripted|package&n=24&hz=1&pkg=plugin.example.gpu-temps
//
// `package` places an installed or unpacked package by its id, through the same resolve path a screen takes (recipe/resolve.ts):
// served by sidegrid-server, which lists and serves the package (packages.rs).
//
// `builtin` is CpuMonitor with its threads off (what the scripted CPU widget draws), `builtin-bars` its default.
import { useEffect, useState } from "react";
import { useSensors } from "@/hooks/useSensors";
import { modules } from "@/modules";
import type { DashboardModule, ModuleSettings } from "@/modules/types";
import { scriptedHost } from "@/widgets/scripted/host";
import { scriptedModule } from "@/widgets/scripted/module";
import { recipeModule } from "@/widgets/recipe/resolve";
import snapshot from "@/widgets/__fixtures__/snapshot.json";
import cpuSource from "./cpu-widget.txt?raw";

const params = new URLSearchParams(window.location.search);
const MODE = params.get("mode") ?? "builtin";
const N = Math.max(1, Math.min(200, Number(params.get("n") ?? 24)));
const HZ = Math.max(1, Math.min(30, Number(params.get("hz") ?? 1)));

type Reading = { value?: number; text?: string; unit: string; min?: number; max?: number; name?: string; source?: string };
const SENSORS = (snapshot as { sensors: Record<string, Reading> }).sensors;

/**
 * A stand-in for the Data API's EventSource: the fixture snapshot first (filtered by the stream's prefix), then every 1/HZ s a
 * message moving every numeric reading under it a little, as a busy machine's stream does.
 */
class BenchEventSource {
  onopen: ((e: Event) => unknown) | null = null;
  onmessage: ((e: MessageEvent<string>) => unknown) | null = null;
  onerror: ((e: Event) => unknown) | null = null;
  readyState = 1;
  private timer: ReturnType<typeof setInterval>;
  private readonly keys: string[];
  constructor(url: string) {
    const prefix = new URL(url, location.href).searchParams.get("prefix") ?? "";
    this.keys = Object.keys(SENSORS).filter((k) => k.startsWith(prefix));
    const send = (sensors: Record<string, Reading>) => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ timestamp: Date.now(), sensors }) }));
    setTimeout(() => {
      this.onopen?.(new Event("open"));
      send(Object.fromEntries(this.keys.map((k) => [k, SENSORS[k]])));
    }, 0);
    let tick = 0;
    this.timer = setInterval(() => {
      tick++;
      const changed: Record<string, Reading> = {};
      for (const k of this.keys) {
        const r = SENSORS[k];
        if (typeof r.value !== "number") continue;
        const span = (r.max ?? r.value * 2) - (r.min ?? 0) || 1;
        changed[k] = { ...r, value: Math.max(r.min ?? 0, r.value + Math.sin(tick / 3 + k.length) * span * 0.05) };
      }
      send(changed);
    }, 1000 / HZ);
  }
  close() {
    clearInterval(this.timer);
    this.readyState = 2;
  }
  addEventListener() {}
  removeEventListener() {}
}
(window as unknown as { EventSource: unknown }).EventSource = BenchEventSource;

const CPU = scriptedModule({ id: "plugin.bench.cpu", title: "CPU", icon: "memory", size: { default: [3, 2], min: [1, 1] }, reads: ["libre."], source: cpuSource });
const builtin = (): DashboardModule => {
  const m = modules.find((x) => x.id === "CpuMonitor");
  if (!m) throw new Error("no CpuMonitor");
  return m;
};
const PKG = params.get("pkg") ?? "plugin.example.gpu-temps";
const MODULE: DashboardModule = MODE === "scripted" ? CPU : MODE === "package" ? (recipeModule(PKG) ?? builtin()) : builtin();
const SETTINGS: ModuleSettings = MODE === "builtin" ? { coreView: "off" } : {};

function Zone({ mod }: { mod: DashboardModule }) {
  const prefixes = mod.readsAll ? null : [...mod.prefixes, ...(mod.reads ?? [])];
  const sensors = useSensors(prefixes);
  return <div className="relative min-h-0 min-w-0 overflow-hidden">{mod.render(sensors, SETTINGS)}</div>;
}

/** Placements that show their content: a built-in widget's shell, a scripted one's tree. */
function ready(): number {
  return MODE === "scripted" || MODE === "package" ? document.querySelectorAll("[data-scripted-ready]").length : document.querySelectorAll("[data-bench-page] [data-wp-body]").length;
}

declare global {
  interface Window {
    __bench?: { mode: string; n: number; hz: number; ready(): number; switchPage(): Promise<number>; guestMs(): number[] };
  }
}

export default function WidgetBench() {
  const [page, setPage] = useState(0);
  useEffect(() => {
    window.__bench = {
      mode: MODE,
      n: N,
      hz: HZ,
      ready,
      guestMs: () => scriptedHost.timings(MODE === "package" ? PKG : "plugin.bench.cpu"),
      // A page switch: every placement unmounts and the next page's mount; resolves with the ms until all show content.
      switchPage: () =>
        new Promise((resolve) => {
          const start = performance.now();
          setPage((p) => p + 1);
          const poll = () => {
            const shown = document.querySelector(`[data-bench-page="${page + 1}"]`) ? ready() : 0;
            if (shown >= N) requestAnimationFrame(() => resolve(performance.now() - start));
            else requestAnimationFrame(poll);
          };
          requestAnimationFrame(poll);
        }),
    };
  });
  const cols = N <= 8 ? 4 : N <= 24 ? 6 : 8;
  return (
    <div
      data-bench-page={page}
      className="grid h-screen w-screen gap-2 bg-background p-2"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" }}
    >
      {Array.from({ length: N }, (_, i) => (
        <Zone key={`${page}:${i}`} mod={MODULE} />
      ))}
    </div>
  );
}
