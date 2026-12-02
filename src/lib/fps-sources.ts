/**
 * The plugins that report frame rate and frame time, and the key each one uses for every reading a widget wants.
 * Three sources, in the order Studio trusts them: Rust Panel's RTSS plugin, InfoPanel's RTSS plugin and the PresentMon
 * FPS plugin. Both data sources are first-class: Rust Panel runs its own plugin, InfoPanel runs the other two (and Rust
 * Panel bridges InfoPanel's plugins as well), so which one is present depends on the PC, never on a preference.
 *
 * A widget reads from one source at a time (`fpsChoice`: the first with a live frame rate, else the first present), so the
 * numbers on one card never come from two plugins; only a reading the chosen plugin has no entry for at all (PresentMon's
 * GPU figures, InfoPanel's lack of a 0.1% low) comes from another plugin that is live. Every widget, preset and import goes through this table; no one keeps key strings.
 */

import type { StandInPair } from "./stand-ins.ts";

export type FpsRole =
  | "fps"
  | "frametime"
  | "avg"
  | "min"
  | "max"
  | "low1"
  | "low01"
  | "refresh"
  | "resolution"
  | "gameResolution"
  | "windowTitle"
  | "game"
  | "gpuName"
  | "api"
  | "architecture"
  | "displayMode"
  | "frameGeneration"
  | "status"
  | "history"
  | "benchmark"
  | "gpuUtil"
  | "gpuBusy"
  | "cpuBusy"
  | "displayLatency";

export type FpsSourceId = "rust-panel-rtss" | "infopanel-rtss" | "fps-plugin";

export interface FpsSource {
  id: FpsSourceId;
  /** What the widgets call it ("RTSS", "PresentMon"). */
  label: string;
  /** The keys' common prefix, plugin and container. */
  prefix: string;
  /** The same as InfoPanel's binding ref writes it (`plugin:/<plugin>/<container>/<entry>`). */
  ref: string;
  /** Each role's entry ids under the prefix, preferred first; a role the plugin doesn't report is left out. */
  keys: Partial<Record<FpsRole, readonly string[]>>;
}

/** In priority order. */
export const FPS_SOURCES: readonly FpsSource[] = [
  {
    id: "rust-panel-rtss",
    label: "RTSS",
    prefix: "plugins.RustPanel.RTSS.rtss.",
    ref: "plugin:/RustPanel.RTSS/rtss/",
    keys: {
      fps: ["fps"],
      frametime: ["frametime"],
      avg: ["fps-avg"],
      min: ["fps-min"],
      max: ["fps-max"],
      low1: ["fps-low-1"],
      low01: ["fps-low-0.1"],
      refresh: ["refresh-rate"],
      resolution: ["display-resolution"],
      gameResolution: ["game-resolution"],
      windowTitle: ["window-title"],
      game: ["game"],
      gpuName: ["gpu-name"],
      api: ["graphics-api"],
      architecture: ["architecture"],
      displayMode: ["display-mode"],
      frameGeneration: ["frame-generation"],
      status: ["status"],
      history: ["frametime-history"],
    },
  },
  {
    id: "infopanel-rtss",
    label: "RTSS",
    prefix: "plugins.InfoPanel.RTSS.rtss.",
    ref: "plugin:/InfoPanel.RTSS/rtss/",
    keys: {
      fps: ["fps"],
      frametime: ["current frame time"],
      avg: ["avg-fps"],
      min: ["min-fps"],
      max: ["max-fps"],
      low1: ["1% low fps"],
      refresh: ["refreshrate"],
      resolution: ["resolution"],
      windowTitle: ["windowtitle"],
      gpuName: ["gpu-name"],
      api: ["graphics-api"],
      architecture: ["architecture"],
      displayMode: ["display-mode"],
      benchmark: ["benchmark-mode"],
    },
  },
  {
    id: "fps-plugin",
    label: "PresentMon",
    prefix: "plugins.fps-plugin.fps.",
    ref: "plugin:/fps-plugin/fps/",
    keys: {
      fps: ["fps"],
      frametime: ["current frame time", "frame time"],
      low1: ["1% low fps", "1% low"],
      low01: ["0.1% low"],
      refresh: ["refreshrate"],
      resolution: ["resolution"],
      windowTitle: ["windowtitle"],
      gpuName: ["gpu-name"],
      gpuUtil: ["gpu utilization"],
      gpuBusy: ["gpu busy"],
      cpuBusy: ["cpu busy"],
      displayLatency: ["display latency"],
    },
  },
];

/** Every source's key prefix, for a widget's `reads`. */
export const FPS_PREFIXES: readonly string[] = FPS_SOURCES.map((s) => s.prefix);

/** The Rust Panel RTSS source: the one the other two's keys are read through when only it runs. */
const [PRIMARY] = FPS_SOURCES;

interface Inspection {
  /** The sources with any key in the data, in priority order. */
  present: readonly FpsSource[];
  /** Those whose frame rate is above zero (a game is running), in priority order. */
  live: readonly FpsSource[];
}

const inspected = new WeakMap<object, Inspection>();

/** A reading of a flat string ("143.5 FPS"), a `{ value }` or a sensor value, as above zero. */
function above0(v: unknown): boolean {
  const raw = typeof v === "object" && v !== null ? ((v as { value?: unknown }).value ?? (v as { text?: unknown }).text) : v;
  return (typeof raw === "number" ? raw : parseFloat(String(raw ?? "").replace(",", "."))) > 0;
}

/** Which sources are in `sensors` (a sensor map or the widgets' flat data) and which of them run a game. Memoised per object. */
function inspect(sensors: object): Inspection {
  const hit = inspected.get(sensors);
  if (hit) return hit;
  const seen = new Set<FpsSource>();
  for (const key in sensors) {
    const s = FPS_SOURCES.find((x) => key.startsWith(x.prefix));
    if (s) seen.add(s);
    if (seen.size === FPS_SOURCES.length) break;
  }
  const present = FPS_SOURCES.filter((s) => seen.has(s));
  const data = sensors as Record<string, unknown>;
  const live = present.filter((s) => fpsKeys(s, "fps").some((k) => above0(data[k])));
  const out = { present, live };
  inspected.set(sensors, out);
  return out;
}

/**
 * The source a card reads, and the other live ones it may take a reading from that the source has no entry for.
 * The source is the first with a live frame rate, else the first present (an idle card still shows its own status); a
 * source that is present but idle never beats one that runs a game. `rtssOnly` leaves PresentMon out.
 */
export function fpsChoice(sensors: object | undefined, rtssOnly = false): { source: FpsSource | undefined; fallbacks: readonly FpsSource[] } {
  if (!sensors) return { source: undefined, fallbacks: [] };
  const { present, live } = inspect(sensors);
  const allowed = (list: readonly FpsSource[]) => (rtssOnly ? list.filter((s) => s.id !== "fps-plugin") : list);
  const source = allowed(live)[0] ?? allowed(present)[0];
  return { source, fallbacks: allowed(live).filter((s) => s !== source) };
}

/** The source a card reads (`fpsChoice`); undefined with none. */
export const fpsSourceOf = (sensors: object | undefined): FpsSource | undefined => fpsChoice(sensors).source;

/** A role's full keys in `source`, preferred first. */
export const fpsKeys = (source: FpsSource, role: FpsRole): string[] => (source.keys[role] ?? []).map((id) => source.prefix + id);

/**
 * The Rust Panel RTSS key that stands in for a key of InfoPanel's RTSS or the PresentMon plugin: the same role in the
 * primary source. Keys match without regard to case, as the Data API's do. Undefined for any other key, for the
 * primary source's own keys and for a role it has no entry for (benchmark mode). With `sensors`, also undefined while
 * the bound key's plugin is in them (a plugin that runs is never replaced, whatever key it lacks for a moment).
 */
export function fpsStandIn(key: string, sensors?: object): string | undefined {
  if (key.slice(0, 8).toLowerCase() !== "plugins.") return undefined;
  const lower = key.toLowerCase();
  const source = FPS_SOURCES.slice(1).find((s) => lower.startsWith(s.prefix.toLowerCase()));
  if (!source || (sensors && inspect(sensors).present.includes(source))) return undefined;
  const id = lower.slice(source.prefix.length);
  const role = (Object.keys(source.keys) as FpsRole[]).find((r) => source.keys[r]!.some((k) => k.toLowerCase() === id));
  return role ? fpsKeys(PRIMARY, role)[0] : undefined;
}

/** Whether one of `prefixes` names a key of InfoPanel's RTSS or the PresentMon plugin. */
export const namesOldFpsKey = (prefixes: readonly string[]): boolean => prefixes.some((p) => FPS_SOURCES.slice(1).some((s) => p.startsWith(s.prefix)));

/**
 * `prefixes` with Rust Panel's RTSS prefix added when `rustPanel` (the active data source) and one names a key of
 * InfoPanel's RTSS or the PresentMon plugin: such a reading falls back to Rust Panel's (`fpsStandIn`), which needs that
 * plugin's stream open and the reader woken by its changes. InfoPanel gets nothing new. Returns `prefixes` itself when
 * nothing is added.
 */
export function withFpsStandIns(prefixes: string[], rustPanel: boolean): string[] {
  const bound = rustPanel && namesOldFpsKey(prefixes);
  return bound && !prefixes.includes(PRIMARY.prefix) ? [...prefixes, PRIMARY.prefix] : prefixes;
}

/** The pair for the stand-in mechanism (`stand-ins.ts`): InfoPanel's RTSS and PresentMon keys read Rust Panel's RTSS when it runs alone. */
export const FPS_PAIR: StandInPair = { from: FPS_SOURCES.slice(1).map((s) => s.prefix), to: PRIMARY.prefix, map: (key) => fpsStandIn(key) };
