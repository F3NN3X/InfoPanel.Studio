/**
 * Picking an element in a frame (4.1): which part is under the pointer, what to call it, and where the arrow keys go from it. Pure DOM
 * reads, so the layer, the inspector and the specs share them. A part is an element with `data-part`; a frame's box is `[data-qa2-box]`.
 */
import type { NoteAnchor } from "@/qa/engine/notes-file";
import { ownsKeys } from "./keys";

const BOX = "[data-qa2-box]";
const PART = "[data-part]";

/** The frame box an element is in. */
export const boxOf = (el: Element): HTMLElement | null => el.closest<HTMLElement>(BOX);

/** The widget a box draws: its frame key before the `@`. */
export const widgetOfBox = (box: Element): string => (box.getAttribute("data-qa2-box") ?? "").split("@")[0];

/** The nearest part at or above `el`, no higher than `box`. */
export function nearestPart(el: Element, box: Element): HTMLElement | null {
  for (let at: Element | null = el; at && at !== box.parentElement; at = at.parentElement) if (at.matches(PART)) return at as HTMLElement;
  return null;
}

/** The part above `el` (not `el` itself), inside the box. */
const partAbove = (el: Element, box: Element): HTMLElement | null => (el === box || !el.parentElement ? null : nearestPart(el.parentElement, box));

/** What an element is called: `CodingAgents › card.num`. An element without a part is its nearest named ancestor and its tag. */
export function partName(el: Element, box: Element): { name: string; named: boolean } {
  const own = el.matches(PART) ? (el as HTMLElement) : null;
  const chain: string[] = [];
  for (let at = own ?? nearestPart(el, box); at; at = partAbove(at, box)) chain.unshift(at.getAttribute("data-part") ?? "");
  const widget = widgetOfBox(box);
  if (own) return { name: `${widget} › ${chain.join(".")}`, named: true };
  const tag = el.tagName.toLowerCase();
  return { name: `${widget} › ${chain.length ? `${chain.join(".")} ` : ""}${tag}`, named: false };
}

/** Is a part drawn: not `display: none` (itself or above it, in the box) and not zero-size? The arrow keys pass over the others. */
function drawn(el: HTMLElement, box: Element): boolean {
  for (let at: Element | null = el; at && at !== box; at = at.parentElement) if (getComputedStyle(at).display === "none") return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * The element an arrow key moves to from `el`: its part's parent, its first child part, or the previous or next part beside it, drawn parts
 * only. From an element that is no part (a hovered plain element) the parent is the part it is in, the child the first part inside it, and
 * the siblings the parts beside it in that part, before and after it in the page.
 */
export function stepPart(el: HTMLElement, box: Element, to: "parent" | "child" | "prev" | "next"): HTMLElement | null {
  const parts = [...box.querySelectorAll<HTMLElement>(PART), ...(box.matches(PART) ? [box as HTMLElement] : [])].filter((p) => p === box || drawn(p, box));
  const parentOf = (p: Element): HTMLElement | null => {
    let up = partAbove(p, box);
    while (up && !parts.includes(up)) up = partAbove(up, box);
    return up;
  };
  const kids = (parent: HTMLElement | null) => parts.filter((p) => parentOf(p) === parent && p !== parent);
  if (to === "parent") return parentOf(el);
  if (to === "child") return el.matches(PART) ? (kids(el)[0] ?? null) : (parts.find((p) => p !== el && el.contains(p)) ?? null);
  const row = kids(parentOf(el));
  const at = row.indexOf(el);
  if (at >= 0) return row[at + (to === "next" ? 1 : -1)] ?? null;
  const after = (p: HTMLElement) => !!(el.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING);
  return (to === "next" ? row.find(after) : row.filter((p) => !after(p)).at(-1)) ?? null;
}

/** The first part in a box (where the arrow keys start when nothing was hovered). */
export const firstPart = (box: Element): HTMLElement | null => box.querySelector<HTMLElement>(PART);

/**
 * The part (or the plain element) under a point, in a frame box; none when the point is outside every frame, or when what is on top there
 * is no frame (a toast, an open menu over a frame: a click on it is not a pick of what it covers).
 */
export function targetAt(x: number, y: number): { el: HTMLElement; box: HTMLElement } | null {
  const hit = document.elementsFromPoint(x, y)[0];
  const box = hit && boxOf(hit);
  // a box with a `|` in its key is a before or after copy in a proposal card, not a frame
  if (!box || box.getAttribute("data-qa2-box")?.includes("|")) return null;
  return { el: nearestPart(hit, box) ?? (hit as HTMLElement), box };
}

/** An element's box in px from its frame box's top left, rounded to a tenth: `[x, y, w, h]`. */
export function rectIn(el: Element, box: Element): [number, number, number, number] {
  const a = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const r = (n: number) => Math.round(n * 10) / 10;
  return [r(a.left - b.left), r(a.top - b.top), r(a.width), r(a.height)];
}

/** The computed styles the picked-element panel lists. */
export interface PickedStyles {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  color: string;
  padding: string;
  gap: string;
}

export function stylesOf(el: Element): PickedStyles {
  const s = getComputedStyle(el);
  const compact = (a: string, b: string, c: string, d: string) => (a === b && b === c && c === d ? a : `${a} ${b} ${c} ${d}`);
  return {
    fontFamily: s.fontFamily.split(",")[0].replace(/["']/g, "").trim(),
    fontSize: s.fontSize,
    fontWeight: s.fontWeight,
    lineHeight: s.lineHeight,
    color: s.color,
    padding: compact(s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft),
    gap: s.columnGap === "normal" ? "0px" : s.columnGap,
  };
}

/** The text colours a Look sets as tokens (`--foreground` and the rest, HSL triplets), by the name the panels give them. */
const TOKEN_NAMES: readonly { id: string; name: string }[] = [
  { id: "foreground", name: "Text" },
  { id: "muted-foreground", name: "Muted text" },
  { id: "primary", name: "Accent" },
  { id: "destructive", name: "Danger" },
];

/** The colour tokens the Look worn at `el` sets, read as `el` resolves them (a Look's pack or screen level may set them on a card, not the page). */
export const lookTokens = (el: Element): { id: string; name: string }[] => TOKEN_NAMES.filter((t) => getComputedStyle(el).getPropertyValue(`--${t.id}`).trim() !== "");

/** A token as a CSS colour. */
export const tokenColour = (id: string): string => `hsl(var(--${id}))`;

/** The Look token (its id) a computed colour resolves to, among those the Look sets at `el`; else none. */
export function tokenOf(color: string, el: Element): string | undefined {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  el.appendChild(probe);
  try {
    return lookTokens(el).find((t) => {
      probe.style.color = "";
      probe.style.color = tokenColour(t.id);
      return getComputedStyle(probe).color === color;
    })?.id;
  } finally {
    probe.remove();
  }
}

/** Files of the pieces every widget shares: a stamp there names the piece, not the widget that placed it. */
const SHARED_SRC = /^src\/widgets\/(core|shared)\//;

/**
 * The source location (`<file>:<line>`) the dev-only transform stamped on the element or the nearest one above it inside the frame's box;
 * none in a build. The nearest stamp outside the shared widget pieces wins, so an element a core primitive draws points at the widget's
 * line that placed it (what a fix edits), and the primitive's own stamp only where nothing else is stamped.
 */
export function sourceOf(el: Element, box: Element): string | undefined {
  let shared: string | undefined;
  for (let at: Element | null = el; at && at !== box.parentElement; at = at.parentElement) {
    const src = at.getAttribute("data-src");
    if (!src) continue;
    if (!SHARED_SRC.test(src)) return src;
    shared ??= src;
  }
  return shared;
}

/** A picked element as a note's anchor (4.1): its part's name, its box as fractions of the frame, the styles the inspector lists (the colour's token too) and its source. */
export function anchorOf(el: Element, box: Element): NoteAnchor {
  const [x, y, w, h] = rectIn(el, box);
  const b = box.getBoundingClientRect();
  const fraction = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 10000) / 10000 : 0);
  const st = stylesOf(el);
  const token = tokenOf(st.color, el);
  const src = sourceOf(el, box);
  return { part: partName(el, box).name, box: [fraction(x, b.width), fraction(y, b.height), fraction(w, b.width), fraction(h, b.height)], styles: { ...st, ...(token ? { colorToken: token } : {}) }, ...(src ? { src } : {}) };
}

/** Whether a key lands in something with keys of its own: a field, a dialog or a menu. Pick mode leaves those keys to it. */
export const keysAreTheirs = (target: EventTarget | null): boolean => ownsKeys(target) || (target instanceof Element && !!target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], dialog'));
