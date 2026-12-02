/**
 * The plugins that report frame rate and frame time, and the key each one uses for every reading a widget wants.
 * Three sources, in the order Studio trusts them: Rust Panel's RTSS plugin, InfoPanel's RTSS plugin and the PresentMon
 * FPS plugin. Both data sources are first-class: Rust Panel runs its own plugin, InfoPanel runs the other two (and Rust
 * Panel bridges InfoPanel's plugins as well), so which one is present depends on the PC, never on a preference.
 *
 * A widget reads from one source at a time (`fpsSourceOf`: the first with any key in the data), so the numbers on one
 * card never come from two plugins. Every widget, preset and import goes through this table; no one keeps key strings.
 */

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

/** The roles only PresentMon reports: they read from any source that has them, whichever one the card's numbers come from. */
export const FPS_EXTRA_ROLES: readonly FpsRole[] = ["gpuUtil", "gpuBusy", "cpuBusy", "displayLatency"];

/** Every source's key prefix, for a widget's `reads`. */
export const FPS_PREFIXES: readonly string[] = FPS_SOURCES.map((s) => s.prefix);

/** The Rust Panel RTSS source: the one the other two's keys are read through when only it runs. */
const [PRIMARY] = FPS_SOURCES;

const chosen = new WeakMap<object, FpsSource | null>();

/** The first source with any key in `sensors` (a sensor map or the widgets' flat data); undefined with none. Memoised per object. */
export function fpsSourceOf(sensors: object | undefined): FpsSource | undefined {
  if (!sensors) return undefined;
  const hit = chosen.get(sensors);
  if (hit !== undefined) return hit ?? undefined;
  const present = new Set<FpsSource>();
  for (const key in sensors) {
    const s = FPS_SOURCES.find((x) => key.startsWith(x.prefix));
    if (s) present.add(s);
    if (present.has(PRIMARY)) break;
  }
  const found = FPS_SOURCES.find((s) => present.has(s));
  chosen.set(sensors, found ?? null);
  return found;
}

/** A role's full keys in `source`, preferred first. */
export const fpsKeys = (source: FpsSource, role: FpsRole): string[] => (source.keys[role] ?? []).map((id) => source.prefix + id);

/** A source's role key for the key's entry id, or undefined (not this source's key, or no such role). */
function roleOf(source: FpsSource, key: string): FpsRole | undefined {
  if (!key.startsWith(source.prefix)) return undefined;
  const id = key.slice(source.prefix.length);
  return (Object.keys(source.keys) as FpsRole[]).find((r) => source.keys[r]!.includes(id));
}

/**
 * The Rust Panel RTSS key that stands in for an InfoPanel RTSS or PresentMon key: the same role in the primary source.
 * Undefined for any other key, for the primary source's own keys and for a role it has no entry for (benchmark mode).
 */
export function fpsStandIn(key: string): string | undefined {
  for (const source of FPS_SOURCES.slice(1)) {
    const role = roleOf(source, key);
    if (role) return fpsKeys(PRIMARY, role)[0];
  }
  return undefined;
}

/**
 * `prefixes` with Rust Panel's RTSS prefix added when one names a key of InfoPanel's RTSS or the PresentMon plugin: a
 * reading bound to such a key falls back to Rust Panel's (`fpsStandIn`), which needs that plugin's stream open and the
 * reader woken by its changes. Returns `prefixes` itself when none does.
 */
export function withFpsStandIns(prefixes: string[]): string[] {
  const bound = prefixes.some((p) => FPS_SOURCES.slice(1).some((s) => p.startsWith(s.prefix)));
  return bound && !prefixes.includes(PRIMARY.prefix) ? [...prefixes, PRIMARY.prefix] : prefixes;
}
