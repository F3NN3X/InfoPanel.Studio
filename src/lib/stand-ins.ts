/**
 * One plugin standing in for another: a screen bound to a key of an old plugin (InfoPanel's RTSS, audio-level-meter)
 * reads the key of Rust Panel's native plugin for the same thing, when the old plugin isn't running. A new pair is a
 * new table (`PAIRS`): where the old plugin's keys start, where the new plugin's do, and how one key maps to the other.
 * It is applied once, where a bound key is resolved against the sensor map (`sensorAt`), where a stream list is built
 * (`withStandIns`) and where an import maps a reference (`mapBinding`); a saved binding is never rewritten.
 */
import { AUDIO_PAIR } from "./audio-sources.ts";
import { FPS_PAIR } from "./fps-sources.ts";

export interface StandInPair {
  /** The old plugin's key prefixes (compared without regard to case). */
  from: readonly string[];
  /** The new plugin's key prefix: the stream a stand-in needs. */
  to: string;
  /** The key under `to` for an old key; undefined when it has no counterpart. */
  map(key: string): string | undefined;
}

export const PAIRS: readonly StandInPair[] = [FPS_PAIR, AUDIO_PAIR];

const present = new WeakMap<object, Map<string, boolean>>();

/** Whether any key of `sensors` starts with `prefix` (lower case), without regard to case. Memoised per object and prefix. */
function hasPlugin(sensors: object, prefix: string): boolean {
  const memo = present.get(sensors) ?? new Map<string, boolean>();
  present.set(sensors, memo);
  let hit = memo.get(prefix);
  if (hit === undefined) {
    hit = false;
    for (const key in sensors) {
      if (key.length >= prefix.length && key.slice(0, prefix.length).toLowerCase() === prefix) {
        hit = true;
        break;
      }
    }
    memo.set(prefix, hit);
  }
  return hit;
}

/**
 * The new plugin's key that stands in for `key`; undefined for any other key. With `sensors`, also undefined while the
 * old prefix `key` is under has any key in them (a plugin that runs is never replaced, whatever key it lacks for a moment).
 */
export function standInFor(key: string, sensors?: object): string | undefined {
  if (key.slice(0, 8).toLowerCase() !== "plugins.") return undefined;
  const lower = key.toLowerCase();
  for (const pair of PAIRS) {
    const from = pair.from.map((f) => f.toLowerCase()).find((f) => lower.startsWith(f));
    if (!from) continue;
    if (sensors && hasPlugin(sensors, from)) return undefined;
    return pair.map(key);
  }
  return undefined;
}

/** Whether one of `prefixes` names a key of an old plugin that has a stand-in. */
export const namesOldKey = (prefixes: readonly string[]): boolean => prefixes.some((p) => PAIRS.some((pair) => pair.from.some((f) => p.startsWith(f))));

/** `prefix`, and the new plugin's prefix of each pair whose old plugin it names. */
export const standInPrefixes = (prefix: string): string[] => [prefix, ...PAIRS.filter((pair) => pair.from.some((f) => prefix.startsWith(f))).map((pair) => pair.to)];

/**
 * `prefixes` with each new plugin's prefix added when `rustPanel` (the active data source) and one names a key of its
 * old plugin: such a reading falls back to the new plugin's (`standInFor`), which needs that plugin's stream open and
 * the reader woken by its changes. InfoPanel gets nothing new. Returns `prefixes` itself when nothing is added.
 */
export function withStandIns(prefixes: string[], rustPanel: boolean): string[] {
  if (!rustPanel) return prefixes;
  const add = PAIRS.filter((pair) => prefixes.some((p) => pair.from.some((f) => p.startsWith(f))) && !prefixes.includes(pair.to)).map((pair) => pair.to);
  return add.length > 0 ? [...prefixes, ...add] : prefixes;
}
