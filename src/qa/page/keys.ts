import type { Canvas } from "@/qa/engine";

/** What a key does on the page (the footer's hint line names them). */
export type KeyAction =
  | { type: "search" }
  | { type: "widget"; by: 1 | -1 }
  | { type: "frame"; by: 1 | -1 }
  | { type: "check-all" }
  | { type: "note" }
  | { type: "send" }
  | { type: "pick" }
  | { type: "canvas"; canvas: Canvas }
  | { type: "clear" };

/** The keys as Settings lists them: what each does, and its keys (a chip each). */
export const SHORTCUTS: readonly { what: string; keys: readonly string[] }[] = [
  { what: "Search widgets", keys: ["/"] },
  { what: "Check all", keys: ["C"] },
  { what: "Next / previous widget", keys: ["J", "K"] },
  { what: "Note on the frame or the widget", keys: ["N"] },
  { what: "Previous / next frame", keys: ["←", "→"] },
  { what: "Pick an element", keys: ["P"] },
  { what: "Send to Claude", keys: ["Shift", "C"] },
  { what: "Canvases", keys: ["1–4"] },
  { what: "Clear the selection, or leave a screen", keys: ["Esc"] },
  { what: "Save a note or Settings", keys: ["Ctrl", "Enter"] },
];

const CANVAS_KEYS: Readonly<Record<string, Canvas>> = { "1": "sizes", "2": "screen", "3": "free", "4": "surfaces" };

/**
 * The page's keys: `/` search, j/k widget, ←/→ frame, `c` Check all, `n` a note on the frame (none selected: on the widget), `C`
 * (Shift+C, as `c` is Check all) Send to Claude, `p` Pick an element (the design scenes), 1/2/3/4 canvas, Esc clears the selection. On a rail screen (`onRail`) only `c`, `C` and Esc act. None while a modifier is held, and none but Esc in a control with keys of its own (`ownsKeys`).
 */
export function keyAction(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey"> & Partial<Pick<KeyboardEvent, "repeat">>, typing: boolean, onRail = false): KeyAction | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  if (e.key === "Escape") return { type: "clear" };
  if (typing) return undefined;
  // a rail screen draws no canvas: only Check all and Send to Claude still act
  if (onRail) return e.repeat ? undefined : e.key === "c" ? { type: "check-all" } : e.key === "C" ? { type: "send" } : undefined;
  if (e.key === "/") return { type: "search" };
  if (e.key === "j" || e.key === "k") return { type: "widget", by: e.key === "j" ? 1 : -1 };
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") return { type: "frame", by: e.key === "ArrowRight" ? 1 : -1 };
  // held down, `c` would start and cancel Check all over and over
  if (e.key === "c") return e.repeat ? undefined : { type: "check-all" };
  if (e.key === "n") return e.repeat ? undefined : { type: "note" };
  if (e.key === "C") return e.repeat ? undefined : { type: "send" };
  if (e.key === "p") return e.repeat ? undefined : { type: "pick" };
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
