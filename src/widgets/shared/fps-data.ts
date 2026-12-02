// What the frame-rate widgets read from the widgets' flat data: one FPS source for the whole card (`lib/fps-sources.ts`),
// so a card never shows one plugin's frame rate beside another's 1% low. The source is the first plugin present, Rust
// Panel's RTSS before InfoPanel's before PresentMon; a reading the source has no entry for is simply absent.
import { FPS_EXTRA_ROLES, FPS_SOURCES, fpsKeys, fpsSourceOf, type FpsRole, type FpsSource } from "@/lib/fps-sources";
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
  /** The frame times, oldest first, of a source that reports its last frames (Rust Panel's `frametime-history`); [] when it doesn't. */
  history(): number[];
}

/** The role's full keys of the card's source, plus those of every source for the PresentMon-only readings. */
function keysOf(source: FpsSource | undefined, role: FpsRole): string[] {
  const from = FPS_EXTRA_ROLES.includes(role) ? FPS_SOURCES : source ? [source] : [];
  return from.flatMap((s) => fpsKeys(s, role));
}

/** `rtssOnly`: a card that never read PresentMon (Frame Pacing) leaves it out. */
export function fpsReader(d: Data, rtssOnly = false): FpsReader {
  const found = fpsSourceOf(d);
  const source = rtssOnly && found?.id === "fps-plugin" ? undefined : found;
  const text = (role: FpsRole) => keysOf(source, role).map((k) => get(d, k)).find(has) ?? "";
  const nums = (role: FpsRole) => keysOf(source, role).map((k) => num(get(d, k)));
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
    history: () => frameHistory(text("history")),
  };
}

/** A `frametime-history` entry's flattened table (one frame time per line) as numbers; the "-" of an empty one gives []. */
export const frameHistory = (flat: string): number[] => rows(flat).map((r) => num(r[0])).filter((v) => Number.isFinite(v) && v > 0);
