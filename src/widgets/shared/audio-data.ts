// The audio plugins' keys the audio widgets read: Rust Panel's AudioMeter or InfoPanel's audio-level-meter (+ the volume
// plugin), through one source per card (`lib/audio-sources.ts`). A container id a screen saved against the other
// plugin resolves to the same device (GUID prefix), so a saved choice survives a change of data source.
import { AUDIO_SOURCES, audioSourceOf, guid8Of, isDefaultOutput, resolveContainer, type AudioRole, type AudioSource } from "@/lib/audio-sources";
import { get, num } from "../core/data";
import type { Data } from "../core/types";

/** The whole device GUID an InfoPanel container id ends with (`audio-meter-0-0-0-00000000-<guid>`); none for Rust Panel's ids. */
const guidOf = (id: string): string | undefined => id.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1];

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

const resolved = new WeakMap<object, Map<string, string | undefined>>();

/** The device name a container id has in any audio plugin's keys of `d` (a saved id's own plugin may still be there), "" when none. */
const nameIn = (d: Data, id: string): string => {
  for (const s of AUDIO_SOURCES) {
    const v = d[`${s.prefix}${id}.${s.entries.name}`];
    if (v) return String(v);
  }
  return "";
};

/**
 * The card's container for `id` (a saved id of either plugin, or one of its own); undefined when it has no such device.
 * Where several containers share the saved device's 8 GUID digits, the one with its device name wins when the data
 * still names the saved one. Memoised per data object and id: the viz reads it every frame.
 */
export function nativeId(d: Data, id: string): string | undefined {
  const memo = resolved.get(d) ?? new Map<string, string | undefined>();
  resolved.set(d, memo);
  if (memo.has(id)) return memo.get(id);
  const ids = audioIds(d);
  const src = sourceOf(d);
  const out = resolveContainer(src, id, ids, { wanted: nameIn(d, id), of: (c) => String(audioGet(d, c, "name") ?? "") });
  memo.set(id, out);
  return out;
}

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

/** The device GUID inside any id (a volume-plugin entry id keeps it in braces). */
const guidIn = (id: string): string | undefined => id.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)?.[1];

/**
 * Whether a container is the device with GUID `g`: InfoPanel's container ids carry the whole GUID and match on all of it;
 * only Rust Panel's (`out-<8 hex>`) match on the first 8 digits.
 */
function isDeviceOf(container: string, g: string): boolean {
  const full = guidOf(container);
  if (full) return full.toLowerCase() === g.toLowerCase();
  const g8 = guid8Of(container);
  return !!g8 && g8 === g.slice(0, 8).toLowerCase();
}

/** The flow of a volume-plugin entry: that of the level-meter container with the same device GUID, else output. */
export function volumeFlowOf(d: Data, volumeId: string): Flow {
  const g = guidIn(volumeId);
  const container = g && audioIds(d).find((id) => isDeviceOf(id, g));
  return container ? flowOf(d, container) : "output";
}

/** The level-meter container of a volume-plugin entry (matched by device GUID; the entry `default` is the default output), if the plugin reports one. */
export function levelContainerOf(d: Data, volumeId: string): string | undefined {
  const ids = audioIds(d);
  if (volumeId === "default") return ids.includes(defaultOutputId(d)) ? defaultOutputId(d) : undefined;
  const g = guidIn(volumeId);
  return g ? ids.find((id) => isDeviceOf(id, g)) : undefined;
}

/** Whether a volume-plugin entry is one of the picked devices (container ids of either plugin; a default output is the entry `default`). */
export const volumePicked = (volumeId: string, picks: readonly string[]): boolean =>
  picks.some((x) => {
    if (isDefaultOutput(x)) return volumeId === "default";
    const g = guidIn(volumeId);
    return guidOf(x) || guid8Of(x) ? !!g && isDeviceOf(x, g) : x === volumeId;
  });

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
  const full = guidOf(id);
  const g8 = full ? undefined : guid8Of(id);
  const has = (k: string) => (full ? k.toLowerCase().includes(`{${full.toLowerCase()}}`) : !!g8 && k.toLowerCase().includes(`{${g8}`));
  const key = (full || g8) && Object.keys(d).find((k) => k.startsWith("plugins.volume-plugin") && has(k) && k.endsWith(`.${suffix}`));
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

/**
 * A device's left, right and overall level as % of full scale (linear amplitude, what the meters, their warn and hot zones
 * and the dB ruler are drawn on). InfoPanel's plugin reports them so. Rust Panel's `left`, `right` and `level` are on the
 * plugin's own `scale` and `floor_db` settings, so they only give the balance of the two channels: the louder one is
 * placed where `peak-db` puts it, whatever the setting, and the other keeps its ratio to it.
 */
export function levelsOf(d: Data, id: string): { l: number; r: number; level: number } {
  const l = num(audioGet(d, id, "left")),
    r = num(audioGet(d, id, "right")),
    level = num(audioGet(d, id, "level"));
  const peak = num(audioGet(d, id, "peak"));
  if (sourceOf(d).id !== "rust-panel-audiometer" || !Number.isFinite(peak) || !(Number.isFinite(l) || Number.isFinite(r))) return { l, r, level };
  // a peak over 0 dBFS (inter-sample clipping) is full scale
  const loud = peak <= -96 ? 0 : Math.min(100, 100 * 10 ** (peak / 20));
  const top = Math.max(l || 0, r || 0);
  // a plugin tick that has the peak but no channel yet: both sides at the peak
  const side = (v: number) => (top > 0 ? ((v || 0) / top) * loud : loud);
  return { l: side(l), r: side(r), level: loud };
}

export function readDevice(d: Data, id: string): AudioDevice {
  const k = (role: AudioRole) => audioGet(d, id, role);
  const hold = num(k("hold"));
  const full = String(k("name"));
  return {
    id,
    name: deviceLabel(id, full),
    full,
    ...levelsOf(d, id),
    peak: num(k("peak")),
    rms: num(k("rms")),
    hold: hold < -200 ? -96 : hold,
    vol: num(volumeEntry(d, id, "volume")),
    muted: volumeEntry(d, id, "mute") === "True",
  };
}
