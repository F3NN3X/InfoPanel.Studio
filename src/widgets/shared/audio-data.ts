// The audio plugins' keys the audio widgets read: Rust Panel's AudioMeter or InfoPanel's audio-level-meter (+ the volume
// plugin), through one source per card (`lib/audio-sources.ts`). A container id a screen saved against the other
// plugin resolves to the same device (GUID prefix), so a saved choice survives a change of data source.
import { AUDIO_SOURCES, audioSourceOf, guid8Of, isDefaultOutput, resolveContainer, type AudioRole, type AudioSource } from "@/lib/audio-sources";
import { get, num, type Data } from "../kit";

/** The plugin a card reads: Rust Panel's when it has any key in `d`, else InfoPanel's (also when neither runs). */
export const sourceOf = (d: Data): AudioSource => audioSourceOf(d) ?? AUDIO_SOURCES[AUDIO_SOURCES.length - 1];

const containers = new WeakMap<object, string[]>();

/** The audio containers, in key order: those with a device name. */
export function audioIds(d: Data): string[] {
  const hit = d && containers.get(d);
  if (hit) return hit;
  const src = sourceOf(d);
  const suffix = `.${src.entries.name}`;
  const ids = new Set<string>();
  for (const key of Object.keys(d || {})) {
    if (!key.startsWith(src.prefix) || !key.endsWith(suffix)) continue;
    const id = key.slice(src.prefix.length, key.length - suffix.length);
    if (id && !id.includes(".")) ids.add(id);
  }
  const out = [...ids];
  if (d) containers.set(d, out);
  return out;
}

/** The card's container for `id` (a saved id of either plugin, or one of its own); undefined when it has no such device. */
export const nativeId = (d: Data, id: string): string | undefined => resolveContainer(sourceOf(d), id, audioIds(d));

/** The default output's container of the card's plugin. */
export const defaultOutputId = (d: Data): string => sourceOf(d).defaultOutput;

/** The default input's container of the card's plugin. */
export const defaultInputId = (d: Data): string => sourceOf(d).defaultInput;

/** The key of a reading of one container; `id` may be one of the other plugin's. "" for a reading the plugin has no entry for. */
export function audioKey(d: Data, id: string, role: AudioRole): string {
  const src = sourceOf(d);
  const entry = src.entries[role];
  if (!entry) return "";
  const direct = `${src.prefix}${id}.${entry}`;
  if (d && d[direct] !== undefined) return direct;
  const own = nativeId(d, id);
  return own && own !== id ? `${src.prefix}${own}.${entry}` : direct;
}

/** One reading of a container, as the widgets' data holds it; undefined when it has none. */
export const audioGet = (d: Data, id: string, role: AudioRole): string | undefined => {
  const key = audioKey(d, id, role);
  return key ? get(d, key) : undefined;
};

export type Flow = "output" | "input";
/** The Show filter of the audio widgets: both flows, or one. */
export type FlowFilter = "all" | Flow;

/** A container's flow: its `data-flow` entry. Containers older plugin versions publish have none, and are all outputs. */
export const flowOf = (d: Data, id: string): Flow => (audioGet(d, id, "flow") === "input" ? "input" : "output");

/** The stored Show filter; anything else reads as All devices. */
export const flowFilterOf = (v: unknown): FlowFilter => (v === "output" || v === "input" ? v : "all");

/** Whether a flow passes the Show filter. */
export const inFlow = (flow: Flow, show: FlowFilter): boolean => show === "all" || show === flow;

/** The level-meter containers the Show filter lets through. */
export const audioIdsIn = (d: Data, show: FlowFilter): string[] => audioIds(d).filter((id) => inFlow(flowOf(d, id), show));

/** `ids` narrowed to the picked devices (container id, or device name as a saved bridge keeps it), in the picked order; nothing picked = all. */
export function pickedIds(d: Data, ids: string[], picked: string[] | undefined): string[] {
  if (!picked?.length) return ids;
  const nameOf = (id: string) => shortName(String(audioGet(d, id, "name"))).toLowerCase();
  const src = sourceOf(d);
  return picked.flatMap((c) => resolveContainer(src, c, ids) ?? ids.find((id) => nameOf(id) === c.toLowerCase()) ?? []);
}

/** The loudest of the containers (the first when none reports a level); undefined without any. */
export function loudestId(d: Data, ids: string[]): string | undefined {
  let best: string | undefined;
  let top = -Infinity;
  for (const id of ids) {
    const v = num(audioGet(d, id, "level"));
    if (best === undefined || v > top) {
      best = id;
      top = Number.isFinite(v) ? v : top;
    }
  }
  return best;
}

/** "Speakers (Realtek …)" → "Speakers". */
export const shortName = (full: string): string => full.replace(/\s*\(.+\)$/, "");

/** The first 8 hex digits of the device GUID inside any id (a volume-plugin entry id keeps its GUID in braces). */
const guidIn = (id: string): string | undefined => id.match(/([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[1].toLowerCase();

/** The flow of a volume-plugin entry: that of the level-meter container with the same device GUID, else output. */
export function volumeFlowOf(d: Data, volumeId: string): Flow {
  const g = guidIn(volumeId);
  const container = g && audioIds(d).find((id) => guid8Of(id) === g);
  return container ? flowOf(d, container) : "output";
}

/** The level-meter container of a volume-plugin entry (matched by device GUID; the entry `default` is the default output), if the plugin reports one. */
export function levelContainerOf(d: Data, volumeId: string): string | undefined {
  const ids = audioIds(d);
  if (volumeId === "default") return ids.includes(defaultOutputId(d)) ? defaultOutputId(d) : undefined;
  const g = guidIn(volumeId);
  return g ? ids.find((id) => guid8Of(id) === g) : undefined;
}

/** Whether a volume-plugin entry is one of the picked devices (container ids of either plugin; a default output is the entry `default`). */
export const volumePicked = (volumeId: string, picks: readonly string[]): boolean =>
  picks.some((x) => (isDefaultOutput(x) ? volumeId === "default" : guid8Of(x) ? guidIn(volumeId) === guid8Of(x) : x === volumeId));

/** The container that meters the active default device is labelled so it does not read as a duplicate. */
export const deviceLabel = (id: string, full: string): string => (isDefaultOutput(id) ? "Default device" : shortName(full));

/** `volume` / `mute` of the volume-plugin entry for a container, matched by the device GUID its id carries (all of it with
 * InfoPanel's plugin, the first 8 digits with Rust Panel's). The default-device container has no GUID; the plugin
 * publishes the default device under `default`. */
export function volumeEntry(d: Data, id: string, suffix: "volume" | "mute"): string | undefined {
  if (isDefaultOutput(id)) {
    const key = `plugins.volume-plugin.default.${suffix}`;
    return d?.[key] == null ? undefined : get(d, key);
  }
  const g = guid8Of(id);
  const key = g && Object.keys(d).find((k) => k.startsWith("plugins.volume-plugin") && k.toLowerCase().includes(`{${g}`) && k.endsWith(`.${suffix}`));
  return key ? get(d, key) : undefined;
}

export interface AudioDevice {
  id: string;
  name: string;
  full: string;
  /** % of full scale */
  l: number;
  r: number;
  level: number;
  /** dB */
  peak: number;
  rms: number;
  hold: number;
  /** volume %, NaN when the volume plugin has no entry */
  vol: number;
  muted: boolean;
}

export function readDevice(d: Data, id: string): AudioDevice {
  const k = (role: AudioRole) => audioGet(d, id, role);
  const hold = num(k("hold"));
  const full = String(k("name"));
  return {
    id,
    name: deviceLabel(id, full),
    full,
    l: num(k("left")),
    r: num(k("right")),
    level: num(k("level")),
    peak: num(k("peak")),
    rms: num(k("rms")),
    hold: hold < -200 ? -96 : hold,
    vol: num(volumeEntry(d, id, "volume")),
    muted: volumeEntry(d, id, "mute") === "True",
  };
}
