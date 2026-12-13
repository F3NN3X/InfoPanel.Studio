import type { Canvas } from "@/qa/engine";
import type { QaView } from "./url-state";

/** What a key does on the page (the footer's hint line names them). */
export type KeyAction =
  | { type: "search" }
  | { type: "widget"; by: 1 | -1 }
  | { type: "frame"; by: 1 | -1 }
  | { type: "check-all" }
  | { type: "note" }
  | { type: "send" }
  | { type: "pick" }
  | { type: "tool"; tool: "select" | "hand" | "zoom" | "measure" }
  | { type: "canvas"; canvas: Canvas }
  | { type: "clear" }
  // a rail screen's own keys, handled by the screen (`useScreenKeys`)
  | { type: "filter" }
  | { type: "row"; by: 1 | -1 }
  | { type: "column"; by: 1 | -1 }
  | { type: "differences" }
  | { type: "open" }
  | { type: "new-note" };

/** The keys as Settings lists them: what each does, and its keys (a chip each). */
export const SHORTCUTS: readonly { what: string; keys: readonly string[] }[] = [
  { what: "Search widgets", keys: ["/"] },
  { what: "Check all", keys: ["C"] },
  { what: "Next / previous widget", keys: ["J", "K"] },
  { what: "Note on the frame or the widget", keys: ["N"] },
  { what: "Previous / next frame", keys: ["←", "→"] },
  { what: "Pick an element", keys: ["P"] },
  { what: "Select, Hand, Zoom, Measure", keys: ["V", "H", "Z", "M"] },
  { what: "Send to agent", keys: ["Shift", "C"] },
  { what: "Canvases", keys: ["1–4"] },
  { what: "Clear the selection, or leave a screen", keys: ["Esc"] },
  { what: "Save a note or Settings", keys: ["Ctrl", "Enter"] },
];

const TOOL_KEYS: Readonly<Record<string, "select" | "hand" | "zoom" | "measure">> = { v: "select", h: "hand", z: "zoom", m: "measure" };
const CANVAS_KEYS: Readonly<Record<string, Canvas>> = { "1": "sizes", "2": "screen", "3": "free", "4": "surfaces" };

/**
 * The page's keys: `/` search, j/k widget, ←/→ frame, `c` Check all, `n` a note on the frame (none selected: on the widget), `C`
 * (Shift+C, as `c` is Check all) Send to agent, `p` Pick an element (the design scenes), 1/2/3/4 canvas, Esc clears the selection. A rail screen
 * has the keys its footer names (`view`): Compare ←/→ column, `d` differences, j/k widget; Runs `/` filter, j/k row, Enter open in Sizes;
 * Notes `/` search, `n` new note, j/k note; each also `c` and `C`. None while a modifier is held, and none but Esc in a control with keys
 * of its own (`ownsKeys`).
 */
export function keyAction(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey"> & Partial<Pick<KeyboardEvent, "repeat">>, typing: boolean, view: QaView = "widgets"): KeyAction | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  if (e.key === "Escape") return { type: "clear" };
  if (typing) return undefined;
  const step = e.key === "j" ? 1 : e.key === "k" ? -1 : undefined;
  if (view !== "widgets") {
    if (e.repeat && (e.key === "c" || e.key === "C" || e.key === "n" || e.key === "d" || e.key === "Enter")) return undefined;
    // held down, `c` would start and cancel Check all over and over
    if (e.key === "c") return { type: "check-all" };
    if (e.key === "C") return { type: "send" };
    if (view === "compare") {
      if (step) return { type: "widget", by: step };
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") return { type: "column", by: e.key === "ArrowRight" ? 1 : -1 };
      return e.key === "d" ? { type: "differences" } : undefined;
    }
    if (view === "runs") {
      if (step) return { type: "row", by: step };
      return e.key === "/" ? { type: "filter" } : e.key === "Enter" ? { type: "open" } : undefined;
    }
    if (view === "notes") {
      if (step) return { type: "row", by: step };
      return e.key === "/" ? { type: "filter" } : e.key === "n" ? { type: "new-note" } : undefined;
    }
    return undefined;
  }
  if (e.key === "/") return { type: "search" };
  if (step) return { type: "widget", by: step };
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") return { type: "frame", by: e.key === "ArrowRight" ? 1 : -1 };
  if (e.key === "c") return e.repeat ? undefined : { type: "check-all" };
  if (e.key === "n") return e.repeat ? undefined : { type: "note" };
  if (e.key === "C") return e.repeat ? undefined : { type: "send" };
  if (e.key === "p") return e.repeat ? undefined : { type: "pick" };
  const tool = TOOL_KEYS[e.key];
  if (tool) return e.repeat ? undefined : { type: "tool", tool };
  const canvas = CANVAS_KEYS[e.key];
  return canvas ? { type: "canvas", canvas } : undefined;
}

/**
 * Whether a key lands in a control that has keys of its own: something that takes text (an input, a select, a text area, an editable
 * element), or a tab list or radio group, whose arrows move it.
 */
export const ownsKeys = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) || !!target.closest('[role="tablist"], [role="radiogroup"]'));

/** The item `by` steps from `current` to: none yet starts at the first (or the last), and the ends hold. */
export function stepIn<T>(items: readonly T[], current: T | undefined, by: 1 | -1): T | undefined {
  if (!items.length) return undefined;
  const at = current === undefined ? -1 : items.indexOf(current);
  if (at < 0) return by > 0 ? items[0] : items[items.length - 1];
  return items[Math.min(items.length - 1, Math.max(0, at + by))];
}
