/**
 * The plugins that meter audio, and how a container and an entry of the old one is called in the new one. Two sources:
 * Rust Panel's AudioMeter plugin and InfoPanel's audio-level-meter. Both data sources are first-class: Rust Panel runs
 * its own plugin (and replaces the old one), InfoPanel runs the old one, so which is present depends on the PC.
 *
 * A widget reads from one source at a time (`audioSourceOf`: Rust Panel's when it has any container, else
 * InfoPanel's), so one card never mixes two plugins' numbers. A device saved as a container of the other plugin
 * resolves to the same device by the GUID both name it with (`resolveContainer`).
 *
 * Units: both plugins report peak, RMS and peak hold in dB (floor -96) and left, right and level in %, so every entry
 * maps like for like and nothing here converts. The new plugin's % follows its own `scale` setting (dB-linear by
 * default, the old plugin's curve with `legacy`); it is a % either way.
 */
import type { StandInPair } from "./stand-ins.ts";

export type AudioRole = "name" | "flow" | "peak" | "rms" | "hold" | "left" | "right" | "level" | "spectrum" | "channels";

export type AudioSourceId = "rust-panel-audiometer" | "audio-level-meter";

export interface AudioSource {
  id: AudioSourceId;
  /** The keys' common prefix, the plugin. */
  prefix: string;
  /** The entry id of each role under a container; a role the plugin doesn't report is left out. */
  entries: Partial<Record<AudioRole, string>>;
  /** The default output's container. */
  defaultOutput: string;
  /** The default input's container. */
  defaultInput: string;
}

/** In priority order. */
export const AUDIO_SOURCES: readonly AudioSource[] = [
  {
    id: "rust-panel-audiometer",
    prefix: "plugins.RustPanel.AudioMeter.",
    entries: { name: "device-name", flow: "flow", peak: "peak-db", rms: "rms-db", hold: "peak-hold-db", left: "left", right: "right", level: "level", spectrum: "spectrum", channels: "channels" },
    defaultOutput: "default-output",
    defaultInput: "default-input",
  },
  {
    id: "audio-level-meter",
    prefix: "plugins.audio-level-meter.",
    entries: { name: "device-name", flow: "data-flow", peak: "peak-level", rms: "rms-level", hold: "peak-hold", left: "left-channel", right: "right-channel", level: "audio-level", spectrum: "spectrum" },
    defaultOutput: "default-audio",
    defaultInput: "default-input",
  },
];

const [RUST_PANEL, INFOPANEL] = AUDIO_SOURCES;

/** Every source's key prefix, for a widget's `reads`. */
export const AUDIO_PREFIXES: readonly string[] = AUDIO_SOURCES.map((s) => s.prefix);

/** Whether a key is one of an audio plugin's. */
export const isAudioKey = (key: string): boolean => AUDIO_PREFIXES.some((p) => key.startsWith(p));

/** Whether `id` is a default-output container of either plugin. */
export const isDefaultOutput = (id: string): boolean => AUDIO_SOURCES.some((s) => s.defaultOutput === id);

const OLD_DEVICE = /^audio-meter-\d+-\d+-(\d+)-[0-9a-f]{8}-([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEW_DEVICE = /^(out|in)-([0-9a-f]{8})(?:-\d+)?$/i;

/** The first 8 hex digits of a container's device GUID (lower case), with its flow; undefined for a default or error container. */
function deviceOf(container: string): { flow: "output" | "input"; guid8: string } | undefined {
  const old = OLD_DEVICE.exec(container);
  if (old) return { flow: old[1] === "1" ? "input" : "output", guid8: old[2].toLowerCase() };
  const next = NEW_DEVICE.exec(container);
  return next ? { flow: next[1].toLowerCase() === "in" ? "input" : "output", guid8: next[2].toLowerCase() } : undefined;
}

/** The first 8 hex digits of the device GUID a container id names (either plugin's), lower case. */
export const guid8Of = (container: string): string | undefined => deviceOf(container)?.guid8;

/** The new plugin's container for one of the old plugin's (or its own), undefined for an id that names none. */
export function newContainer(container: string): string | undefined {
  const lower = container.toLowerCase();
  if (lower === "default-audio" || lower === "default-output") return RUST_PANEL.defaultOutput;
  if (lower === "default-input") return RUST_PANEL.defaultInput;
  if (lower === "audio-error" || lower === "audiometer") return "audiometer";
  const device = deviceOf(container);
  return device ? `${device.flow === "input" ? "in" : "out"}-${device.guid8}` : undefined;
}

/**
 * `container` (any plugin's id) as the id `source` uses for the same device, given the containers it has: an id it
 * has stays; a default maps to its default; a device is found by GUID prefix. Undefined when it has no such container.
 */
export function resolveContainer(source: AudioSource, container: string, has: readonly string[]): string | undefined {
  if (has.includes(container)) return container;
  const lower = container.toLowerCase();
  if (lower === "default-audio" || lower === "default-output") return has.find((c) => c === source.defaultOutput);
  if (lower === "default-input") return has.find((c) => c === source.defaultInput);
  const device = deviceOf(container);
  return device && has.find((c) => { const o = deviceOf(c); return o && o.guid8 === device.guid8 && o.flow === device.flow; });
}

const NEW_ENTRY: Record<string, string> = Object.fromEntries(
  (Object.keys(RUST_PANEL.entries) as AudioRole[]).filter((r) => INFOPANEL.entries[r]).map((r) => [INFOPANEL.entries[r]!, RUST_PANEL.entries[r]!])
);

/** The key of Rust Panel's AudioMeter for a key of InfoPanel's audio-level-meter (any case); undefined for any other key. */
export function audioStandInKey(key: string): string | undefined {
  const lower = key.toLowerCase();
  if (!lower.startsWith(INFOPANEL.prefix)) return undefined;
  const rest = lower.slice(INFOPANEL.prefix.length);
  const dot = rest.indexOf(".");
  if (dot < 1) return undefined;
  const container = newContainer(rest.slice(0, dot));
  const id = rest.slice(dot + 1);
  const entry = container === "audiometer" ? (id === "status" ? id : undefined) : NEW_ENTRY[id];
  return container && entry ? RUST_PANEL.prefix + container + "." + entry : undefined;
}

/** The pair for the stand-in mechanism (`stand-ins.ts`): audio-level-meter's keys read AudioMeter's when it isn't running. */
export const AUDIO_PAIR: StandInPair = { from: [INFOPANEL.prefix], to: RUST_PANEL.prefix, map: audioStandInKey };

const seen = new WeakMap<object, AudioSource | undefined>();

/** The source a card reads: Rust Panel's when it has any key in `sensors` (a sensor map or the widgets' flat data), else InfoPanel's when it has. Memoised per object. */
export function audioSourceOf(sensors: object | undefined): AudioSource | undefined {
  if (!sensors) return undefined;
  if (seen.has(sensors)) return seen.get(sensors);
  let found: AudioSource | undefined;
  for (const key in sensors) {
    const s = AUDIO_SOURCES.find((x) => key.startsWith(x.prefix));
    if (s && (!found || AUDIO_SOURCES.indexOf(s) < AUDIO_SOURCES.indexOf(found))) found = s;
    if (found === RUST_PANEL) break;
  }
  seen.set(sensors, found);
  return found;
}
