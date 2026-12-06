/**
 * The plugins that report frame rate and frame time, grouped into the two
 * interchangeable families a widget can choose from: RTSS and PresentMon.
 *
 * A widget picks a family (`lib/fps-source.ts`); the table resolves it to the
 * concrete plugin the active Data API provides. InfoPanel and Rust Panel
 * versions of the same family use the same roles and display names, so moving
 * the Data API from 3921 to 39210 does not require editing a widget.
 *
 * A widget never falls back to the other family. If the chosen family is not
 * present, its readings are empty until the user chooses another source.
 */

import type { StandInPair } from "./stand-ins.ts";
import type { FpsSourceChoice } from "./fps-source.ts";

export type FpsFamily = "rtss" | "presentmon";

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

export type FpsSourceId = "rust-panel-rtss" | "infopanel-rtss" | "rust-panel-fps" | "fps-plugin";

export interface FpsSource {
  id: FpsSourceId;
  family: FpsFamily;
  /** What the widgets call it ("RTSS", "PresentMon"). */
  label: string;
  /** The keys' common prefix, plugin and container. */
  prefix: string;
  /** The same as InfoPanel's binding ref writes it (`plugin:/<plugin>/<container>/<entry>`). */
  ref: string;
  /** Each role's entry ids under the prefix, preferred first; a role the plugin doesn't report is left out. */
  keys: Partial<Record<FpsRole, readonly string[]>>;
}

const NEW_RTSS_KEYS: Partial<Record<FpsRole, readonly string[]>> = {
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
  benchmark: ["benchmark-mode"],
};

const OLD_RTSS_KEYS: Partial<Record<FpsRole, readonly string[]>> = {
  fps: ["fps"],
  frametime: ["current frame time"],
  avg: ["avg-fps"],
  min: ["min-fps"],
  max: ["max-fps"],
  low1: ["1% low fps"],
  low01: ["0.1% low"],
  refresh: ["refreshrate"],
  resolution: ["resolution"],
  gameResolution: ["game-resolution"],
  windowTitle: ["windowtitle"],
  game: ["game"],
  gpuName: ["gpu-name"],
  api: ["graphics-api"],
  architecture: ["architecture"],
  displayMode: ["display-mode"],
  status: ["status"],
  history: ["frametime-history"],
  benchmark: ["benchmark-mode"],
};

const NEW_PRESENTMON_KEYS: Partial<Record<FpsRole, readonly string[]>> = {
  fps: ["fps"],
  frametime: ["frametime"],
  avg: ["fps-avg"],
  min: ["fps-min"],
  max: ["fps-max"],
  low1: ["fps-low-1"],
  low01: ["fps-low-0.1"],
  refresh: ["refresh-rate"],
  resolution: ["resolution"],
  gameResolution: ["resolution"],
  windowTitle: ["window-title"],
  // PresentMon has no separate game name; the window title is the same fact.
  game: ["window-title"],
  gpuName: ["gpu-name"],
  api: ["graphics-api"],
  displayMode: ["display-mode"],
  frameGeneration: ["frame-generation"],
  status: ["status"],
  history: ["frametime-history"],
  gpuUtil: ["gpu-utilization"],
  gpuBusy: ["gpu-busy"],
  cpuBusy: ["cpu-busy"],
  displayLatency: ["display-latency"],
};

const OLD_PRESENTMON_KEYS: Partial<Record<FpsRole, readonly string[]>> = {
  fps: ["fps"],
  frametime: ["current frame time", "frame time"],
  avg: ["avg-fps"],
  min: ["min-fps"],
  max: ["max-fps"],
  low1: ["1% low fps", "1% low"],
  low01: ["0.1% low"],
  refresh: ["refreshrate"],
  resolution: ["resolution"],
  gameResolution: ["resolution"],
  windowTitle: ["windowtitle"],
  game: ["windowtitle"],
  gpuName: ["gpu-name"],
  api: ["graphics-api"],
  displayMode: ["display-mode"],
  frameGeneration: ["frame-generation"],
  status: ["status"],
  history: ["frametime-history"],
  gpuUtil: ["gpu utilization"],
  gpuBusy: ["gpu busy"],
  cpuBusy: ["cpu busy"],
  displayLatency: ["display latency"],
};

export const FPS_SOURCES: readonly FpsSource[] = [
  {
    id: "rust-panel-rtss",
    family: "rtss",
    label: "RTSS",
    prefix: "plugins.RustPanel.RTSS.rtss.",
    ref: "plugin:/RustPanel.RTSS/rtss/",
    keys: NEW_RTSS_KEYS,
  },
  {
    id: "infopanel-rtss",
    family: "rtss",
    label: "RTSS",
    prefix: "plugins.InfoPanel.RTSS.rtss.",
    ref: "plugin:/InfoPanel.RTSS/rtss/",
    keys: OLD_RTSS_KEYS,
  },
  {
    id: "rust-panel-fps",
    family: "presentmon",
    label: "PresentMon",
    prefix: "plugins.RustPanel.FPS.fps.",
    ref: "plugin:/RustPanel.FPS/fps/",
    keys: NEW_PRESENTMON_KEYS,
  },
  {
    id: "fps-plugin",
    family: "presentmon",
    label: "PresentMon",
    prefix: "plugins.fps-plugin.fps.",
    ref: "plugin:/fps-plugin/fps/",
    keys: OLD_PRESENTMON_KEYS,
  },
];

/** Every source's key prefix, for a widget's `reads`. */
export const FPS_PREFIXES: readonly string[] = FPS_SOURCES.map((s) => s.prefix);

/** Where each family's keys live on the other API, for the legacy stand-ins. */
const MODERN_RTSS = FPS_SOURCES.find((s) => s.id === "rust-panel-rtss")!;
const MODERN_FPS = FPS_SOURCES.find((s) => s.id === "rust-panel-fps")!;
const MODERN: Readonly<Record<FpsFamily, FpsSource>> = { rtss: MODERN_RTSS, presentmon: MODERN_FPS };

/** The old InfoPanel plugins that a Rust Panel source stands in for. */
const LEGACY: readonly FpsSource[] = FPS_SOURCES.filter((s) => s.id === "infopanel-rtss" || s.id === "fps-plugin");

const present = new WeakMap<object, Map<FpsSource, boolean>>();

/** Whether `sensors` has any key under `source`'s prefix. Memoised per object. */
function isPresent(sensors: object, source: FpsSource): boolean {
  const memo = present.get(sensors) ?? new Map<FpsSource, boolean>();
  present.set(sensors, memo);
  let hit = memo.get(source);
  if (hit === undefined) {
    hit = false;
    for (const key in sensors) {
      if (key.startsWith(source.prefix)) {
        hit = true;
        break;
      }
    }
    memo.set(source, hit);
  }
  return hit;
}

/**
 * The source of the chosen family. `auto` resolves only when exactly one
 * family is present; with both, the widget must choose. Within a family (an
 * API that somehow exposes both the old and the new plugin) the live one is
 * used, else the Rust Panel one. No liveness preference across families: an
 * idle selected family stays selected, so a card shows that plugin's status
 * rather than silently borrowing another.
 */
/** The source a card reads for `choice`; `ambiguous` when Auto finds both families, so the user must pick one. */
export function fpsChoice(sensors: object | undefined, choice: FpsSourceChoice = "auto"): { source?: FpsSource; ambiguous?: boolean } {
  if (!sensors) return {};
  const available = FPS_SOURCES.filter((s) => isPresent(sensors, s));
  if (available.length === 0) return {};

  let family: FpsFamily | undefined;
  if (choice === "auto") {
    const families = new Set(available.map((s) => s.family));
    if (families.size !== 1) return { ambiguous: true };
    family = [...families][0];
  } else {
    family = choice;
  }

  const inFamily = available.filter((s) => s.family === family);
  if (inFamily.length === 1) return { source: inFamily[0] };
  if (inFamily.length === 0) return {};
  // Both APIs' plugins of one family: a live frame rate first, then the
  // modern (Rust Panel) plugin, so the choice is never arbitrary.
  return { source: inFamily.find((s) => isLive(sensors, s)) ?? inFamily.find((s) => s.id.startsWith("rust-panel")) ?? inFamily[0] };
}

/** Whether `source` reports a frame rate above zero in `sensors`. */
function isLive(sensors: object, source: FpsSource): boolean {
  for (const id of source.keys.fps ?? []) {
    const value = (sensors as Record<string, unknown>)[source.prefix + id];
    const n = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value) : Number((value as { value?: unknown } | undefined)?.value);
    if (Number.isFinite(n) && n > 0) return true;
  }
  return false;
}

/** The source a card reads (`fpsChoice`); undefined with none or an ambiguous choice. */
export const fpsSourceOf = (sensors: object | undefined, choice: FpsSourceChoice = "auto"): FpsSource | undefined =>
  fpsChoice(sensors, choice).source;

/** A role's full keys in `source`, preferred first. */
export const fpsKeys = (source: FpsSource, role: FpsRole): string[] => (source.keys[role] ?? []).map((id) => source.prefix + id);

/** The role an old plugin's key names, and the same role's key in its Rust Panel source. */
function mapLegacyKey(old: FpsSource, key: string): string | undefined {
  if (key.slice(0, 8).toLowerCase() !== "plugins.") return undefined;
  const lower = key.toLowerCase();
  if (!lower.startsWith(old.prefix.toLowerCase())) return undefined;
  const id = lower.slice(old.prefix.length);
  const role = (Object.keys(old.keys) as FpsRole[]).find((r) => old.keys[r]!.some((k) => k.toLowerCase() === id));
  if (!role) return undefined;
  return fpsKeys(MODERN[old.family], role)[0];
}

/** The Rust Panel key that stands in for an old InfoPanel key, preserving its family. */
export function fpsStandIn(key: string, sensors?: object): string | undefined {
  if (key.slice(0, 8).toLowerCase() !== "plugins.") return undefined;
  const lower = key.toLowerCase();
  const old = LEGACY.find((s) => lower.startsWith(s.prefix.toLowerCase()));
  if (!old) return undefined;
  // A plugin that runs is never replaced, whatever key it lacks for a moment.
  if (sensors && isPresent(sensors, old)) return undefined;
  return mapLegacyKey(old, key);
}

/** Whether one of `prefixes` names a key of an old InfoPanel FPS/RTSS plugin. */
export const namesOldFpsKey = (prefixes: readonly string[]): boolean =>
  prefixes.some((p) => LEGACY.some((s) => p.startsWith(s.prefix)));

/** `prefixes` with the Rust Panel source of each legacy family they name. */
export function withFpsStandIns(prefixes: string[], rustPanel: boolean): string[] {
  if (!rustPanel) return prefixes;
  const add = LEGACY.filter((s) => prefixes.some((p) => p.startsWith(s.prefix)))
    .map((s) => MODERN[s.family].prefix)
    .filter((p) => !prefixes.includes(p));
  return add.length > 0 ? [...prefixes, ...add] : prefixes;
}

/** One stand-in pair per family: old InfoPanel plugin → its Rust Panel plugin. */
export const FPS_PAIRS: readonly StandInPair[] = LEGACY.map((old) => ({
  from: [old.prefix],
  to: MODERN[old.family].prefix,
  map: (key: string) => mapLegacyKey(old, key),
}));
