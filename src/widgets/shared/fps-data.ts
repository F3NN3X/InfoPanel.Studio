// What the frame-rate widgets read from the widgets' flat data. Each widget
// chooses one family (`fpsSource`: RTSS or PresentMon, resolved to the plugin
// the active Data API provides); a card never shows one family's frame rate
// beside another family's low. A role the selected family has no entry for
// stays empty rather than borrowing the other family.
import { fpsSourceForData, type FpsSourceChoice } from "@/lib/fps-source";
import { fpsChoice, fpsKeys, type FpsRole, type FpsSource } from "@/lib/fps-sources";
import { get, has, num, rows } from "../core/data";
import type { Data } from "../core/types";

export interface FpsReader {
  /** The plugin the numbers come from; undefined when the family is absent or ambiguous. */
  source: FpsSource | undefined;
  /** "RTSS", "PresentMon", or "FPS" when no source runs. */
  label: string;
  /** Auto found both RTSS and PresentMon: the card reads neither until the user picks one in its Data tab. */
  ambiguous: boolean;
  /** The first of the role's entries with a value, as text; "" when none. */
  text(role: FpsRole): string;
  /** The first non-zero number of the role (zero is a plugin with nothing to report); NaN when none. */
  live(role: FpsRole): number;
  /** The role's number, a zero kept; NaN when absent. */
  value(role: FpsRole): number;
  /** The role's key in the card's source, for a tag or a binding; "" when no source. */
  key(role: FpsRole): string;
  /** The frame times, oldest first, of a source that reports its last frames; [] when it doesn't. */
  history(): number[];
}

/** What an idle frame-rate card says: no game, or (with both families and Auto) that a source must be picked. */
export const fpsIdleText = (r: FpsReader): string => (r.ambiguous ? "Pick a data source" : "No game running");
/** The longer line under it, where there's room, when a source must be picked. */
export const FPS_PICK_DETAIL = "RTSS and PresentMon are both running: pick one in the widget's Data › Data source.";

const readers = new WeakMap<Data, Map<FpsSourceChoice, FpsReader>>();

/** The reader of a data object for the widget's chosen family. */
export function fpsReader(d: Data): FpsReader {
  const choice = fpsSourceForData(d);
  const byChoice = readers.get(d) ?? new Map<FpsSourceChoice, FpsReader>();
  readers.set(d, byChoice);
  let reader = byChoice.get(choice);
  if (!reader) {
    reader = build(d, choice);
    byChoice.set(choice, reader);
  }
  return reader;
}

function build(d: Data, choice: FpsSourceChoice): FpsReader {
  const { source, ambiguous = false } = fpsChoice(d, choice);
  const label = source?.label ?? (choice === "rtss" ? "RTSS" : choice === "presentmon" ? "PresentMon" : "FPS");
  const keysOf = (role: FpsRole): string[] => (source ? fpsKeys(source, role) : []);
  const text = (role: FpsRole) => keysOf(role).map((k) => get(d, k)).find(has) ?? "";
  const nums = (role: FpsRole) => keysOf(role).map((k) => num(get(d, k)));
  let history: number[] | undefined;
  return {
    source,
    label,
    ambiguous,
    text,
    live: (role) => nums(role).find((v) => Number.isFinite(v) && v !== 0) ?? NaN,
    value: (role) => nums(role).find(Number.isFinite) ?? NaN,
    key: (role) => keysOf(role).find((k) => k in d) ?? keysOf(role)[0] ?? "",
    history: () => (history ??= frameHistory(text("history"))),
  };
}

/**
 * A `frametime-history` entry's flattened table (one frame time a line, "16.7" or "16.7 ms") as numbers; the "-" of an
 * empty one, a blank line and a row that is no frame time are dropped. The flat data holds the cells only, and the
 * table has one column (`ms`), so the first cell of a line is the frame time.
 */
export const frameHistory = (flat: string): number[] => rows(flat).map((r) => num(r[0])).filter((v) => Number.isFinite(v) && v > 0);
