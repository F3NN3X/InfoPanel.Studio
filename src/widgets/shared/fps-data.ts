// What the frame-rate widgets read from the widgets' flat data: one FPS source for the whole card (`lib/fps-sources.ts`),
// so a card never shows one plugin's frame rate beside another's 1% low. The source is the first plugin with a live frame
// rate, else the first present (Rust Panel's RTSS before InfoPanel's before PresentMon). A reading the source has no
// entry for at all (PresentMon's GPU figures, a 0.1% low on InfoPanel's RTSS) comes from another plugin that is live; a
// reading it has an entry for but no value stays absent.
import { FPS_SOURCES, fpsChoice, fpsKeys, type FpsRole, type FpsSource } from "@/lib/fps-sources";
import { get, has, num, rows } from "../core/data";
import type { Data } from "../core/types";

export interface FpsReader {
  /** The plugin the numbers come from; undefined when none runs. */
  source: FpsSource | undefined;
  /** "RTSS", "PresentMon", or "FPS" when no source runs. */
  label: string;
  /** The first of the role's entries with a value, as text; "" when none. */
  text(role: FpsRole): string;
  /** The first non-zero number of the role (zero is a plugin with nothing to report); NaN when none. */
  live(role: FpsRole): number;
  /** The role's number, a zero kept; NaN when absent. */
  value(role: FpsRole): number;
  /** The role's key in the card's source, for a tag or a binding; the first source's (Rust Panel's) when none runs. */
  key(role: FpsRole): string;
  /** The frame times, oldest first, of a source that reports its last frames (Rust Panel's `frametime-history`); [] when it doesn't. The same array on every call. */
  history(): number[];
}

const readers = new WeakMap<Data, { any?: FpsReader; rtss?: FpsReader }>();

/**
 * The reader of a data object, built once per object. `rtssOnly`: a card that never read PresentMon (Frame Pacing)
 * leaves it out.
 */
export function fpsReader(d: Data, rtssOnly = false): FpsReader {
  const slot = readers.get(d) ?? {};
  readers.set(d, slot);
  const name = rtssOnly ? "rtss" : "any";
  return (slot[name] ??= build(d, rtssOnly));
}

function build(d: Data, rtssOnly: boolean): FpsReader {
  const { source, fallbacks } = fpsChoice(d, rtssOnly);
  const keysOf = (role: FpsRole): string[] => {
    const own = source ? fpsKeys(source, role) : [];
    return own.length > 0 ? own : fallbacks.flatMap((s) => fpsKeys(s, role));
  };
  const text = (role: FpsRole) => keysOf(role).map((k) => get(d, k)).find(has) ?? "";
  const nums = (role: FpsRole) => keysOf(role).map((k) => num(get(d, k)));
  let history: number[] | undefined;
  return {
    source,
    label: source?.label ?? "FPS",
    text,
    live: (role) => nums(role).find((v) => Number.isFinite(v) && v !== 0) ?? NaN,
    value: (role) => nums(role).find(Number.isFinite) ?? NaN,
    key: (role) => {
      const keys = fpsKeys(source ?? FPS_SOURCES[0], role);
      return keys.find((k) => k in d) ?? keys[0] ?? "";
    },
    history: () => (history ??= frameHistory(text("history"))),
  };
}

/**
 * A `frametime-history` entry's flattened table (one frame time a line, "16.7" or "16.7 ms") as numbers; the "-" of an
 * empty one, a blank line and a row that is no frame time are dropped. The flat data holds the cells only, and the
 * table has one column (`ms`), so the first cell of a line is the frame time.
 */
export const frameHistory = (flat: string): number[] => rows(flat).map((r) => num(r[0])).filter((v) => Number.isFinite(v) && v > 0);
