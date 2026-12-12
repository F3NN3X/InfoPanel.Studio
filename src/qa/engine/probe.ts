import { clippedContent, exceeds, overlaps, type Box } from "@/widgets/qa-geometry";

/** A side of a box. */
export type Edge = "top" | "right" | "bottom" | "left";

export interface Issue {
  selector: string;
  /** `bleeds`: a screen zone's content crosses into a neighbour's zone or off the page (`overlap.ts`). */
  kind: "exceeds" | "overlaps" | "clipped" | "bleeds";
  dx: number;
  dy: number;
  /** The sides it crosses: an `exceeds`'s past the zone box, a `clipped`'s where the content runs on (right, bottom); none for the rest. */
  edges?: Edge[];
  /** How far it crosses each of `edges`, in px: an `exceeds`'s per side (it can poke out further on one than the other), a `clipped`'s per axis. `dx` and `dy` keep the larger of each axis. */
  amounts?: Partial<Record<Edge, number>>;
  /** The element it is about, by part (`header.value`: the `data-part` names from the card down); where it has none, its nearest named ancestor and tag (`header > span`) and `unnamed`. An overlap: both, joined ` × `. */
  part?: string;
  unnamed?: boolean;
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

/** A short CSS-ish path (tag, first classes, `[part]` where it has a `data-part`, nth-child) up to the zone box, to find the element by eye. `stablePath` is its form for an id. */
export function selectorOf(el: Element, root: Element): string {
  const parts: string[] = [];
  for (let n: Element | null = el; n && n !== root && parts.length < 4; n = n.parentElement) {
    const cls = typeof n.className === "string" ? n.className.split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
    const part = n.getAttribute("data-part");
    const idx = n.parentElement ? Array.prototype.indexOf.call(n.parentElement.children, n) + 1 : 1;
    parts.unshift(`${n.tagName.toLowerCase()}${cls ? "." + cls : ""}${part ? `[${part}]` : ""}:nth-child(${idx})`);
  }
  return parts.join(" > ");
}

/**
 * A path without its `[part]` annotations: what an id or a baseline key hashes, so naming an element (`data-part`) leaves them as they were.
 * An annotation follows a tag or class name's last letter, or a Tailwind value's `]` (`h-[40px][body]`); the value itself (`w-[10px]`) follows a `-` or `/` and stays.
 */
export const stablePath = (path: string): string => path.replace(/(?<=[A-Za-z0-9_\]])\[[A-Za-z0-9_.-]+\](?=:nth-child)/g, "");

/**
 * An element by part: the `data-part` names from the card down to it, joined by `.` (`header.value`; the card itself: `card`). An
 * element with no part of its own is its nearest named ancestor and its tag (`header > span`), and `unnamed`.
 */
export function partOf(el: Element, root: Element): { part: string; unnamed?: true } {
  const names: string[] = [];
  let card = false;
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    const part = n.getAttribute("data-part");
    if (part === "card") card = true;
    else if (part) names.unshift(part);
  }
  if (el.getAttribute("data-part")) return { part: names.length ? names.join(".") : "card" };
  const near = names.length ? names.join(".") : card ? "card" : "";
  const tag = el.tagName.toLowerCase();
  return { part: near ? `${near} > ${tag}` : tag, unnamed: true };
}

/** The deepest element inside `el` that runs past its right and bottom (a clip's content): the one a cut-off is about, not the box that cuts. Measured against the padding box, inside any border. */
function crossing(el: Element, edges: readonly Edge[]): Element {
  const at = el.getBoundingClientRect();
  // an element with no client box (inline) has no border to step in from: its border box is its padding box
  const [right, bottom] = [el.clientWidth ? at.left + el.clientLeft + el.clientWidth : at.right, el.clientHeight ? at.top + el.clientTop + el.clientHeight : at.bottom];
  for (const child of el.children) {
    const r = child.getBoundingClientRect();
    if ((edges.includes("right") && r.right > right + 1) || (edges.includes("bottom") && r.bottom > bottom + 1)) return crossing(child, edges);
  }
  return el;
}

/** The sides of `box` that `rect` pokes out of by more than `tol` px, on the axes that count (`dx`, `dy` not 0). */
function edgesOf(rect: Box, box: Box, dx: number, dy: number, tol = 1): Edge[] {
  return [
    ...(dy && box.top - rect.top > tol ? (["top"] as const) : []),
    ...(dx && rect.right - box.right > tol ? (["right"] as const) : []),
    ...(dy && rect.bottom - box.bottom > tol ? (["bottom"] as const) : []),
    ...(dx && box.left - rect.left > tol ? (["left"] as const) : []),
  ];
}

/** How far `rect` pokes past each of `edges` of `box`, in px to a tenth. */
function amountsOf(rect: Box, box: Box, edges: readonly Edge[]): Partial<Record<Edge, number>> {
  const past = { top: box.top - rect.top, right: rect.right - box.right, bottom: rect.bottom - box.bottom, left: box.left - rect.left };
  return Object.fromEntries(edges.map((e) => [e, Math.round(past[e] * 10) / 10]));
}

/** True when an ancestor between `el` and `root` clips that axis, so poking past the box there is invisible. */
function clipped(el: Element, root: Element, axis: "x" | "y"): boolean {
  for (let n = el.parentElement; n && n !== root; n = n.parentElement) {
    const o = getComputedStyle(n);
    if ((axis === "x" ? o.overflowX : o.overflowY) !== "visible") return true;
  }
  return false;
}

/** Hidden but read by a screen reader: `sr-only`, or clipped to nothing (`clip: rect(0 0 0 0)`, `clip-path: inset(50%)`), however it is written. */
export function visuallyHidden(el: Element, cs: Pick<CSSStyleDeclaration, "clip" | "clipPath">): boolean {
  if (el.classList.contains("sr-only")) return true;
  if (/^rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)$/.test(cs.clip)) return true;
  return /^inset\((50%|100%)\)$/.test(cs.clipPath);
}

/** An issue with the element it is about (an overlap: both), so the inspector can outline it in its frame. */
export interface Probed {
  issue: Issue;
  el: Element;
  other?: Element;
}

/** Text boxes that meet by less than this (px, either way) do not overlap: a line's content area pokes a pixel past its line box. */
const TEXT_SLIVER = 1.5;

/** An overlap's two elements by part, joined ` × `. */
function overlapPart(a: Element, b: Element, root: Element): { part: string; unnamed?: true } {
  const [pa, pb] = [partOf(a, root), partOf(b, root)];
  return { part: `${pa.part} × ${pb.part}`, ...(pa.unnamed || pb.unnamed ? { unnamed: true as const } : {}) };
}

/** What overflows, overlaps or is clipped inside one zone box (`[data-qa-box]`). */
export function probeBox(root: Element): Issue[] {
  return probeElements(root).map((p) => p.issue);
}

/** `probeBox`, each issue with its element. */
export function probeElements(root: Element): Probed[] {
  const rootBox = toBox(root.getBoundingClientRect());
  const issues: Probed[] = [];
  // A wrapped inline run paints on its line boxes, not in its bounding box (which spans the lines between them).
  const leaves: { el: Element; boxes: Box[] }[] = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    // a widget's hidden measuring copy (`PriorityRow`) repeats text that is drawn elsewhere: it is not on the card
    if (el.closest("[data-qa-measure]")) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const box = toBox(rect);
    const out = exceeds(box, rootBox, 1);
    const dx = clipped(el, root, "x") ? 0 : out.dx;
    const dy = clipped(el, root, "y") ? 0 : out.dy;
    if (dx || dy) {
      const edges = edgesOf(box, rootBox, dx, dy);
      issues.push({ issue: { selector: selectorOf(el, root), kind: "exceeds", dx, dy, edges, amounts: amountsOf(box, rootBox, edges), ...partOf(el, root) }, el });
    }
    if (el.children.length === 0 && el.textContent?.trim()) leaves.push({ el, boxes: [...el.getClientRects()].map(toBox) });
    const cs = getComputedStyle(el);
    // screen-reader-only content is a clip by design: a tone cue's "warning: " (`sr-only`), a slider's own range input (Base UI hides it
    // with an inline clip)
    if (visuallyHidden(el, cs)) continue;
    const cut = clippedContent({
      tag: el.tagName,
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      textOverflow: cs.textOverflow,
      whiteSpace: cs.whiteSpace,
      lineClamp: cs.getPropertyValue("-webkit-line-clamp"),
      bleed: el.closest("[data-qa-bleed]") !== null,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    if (cut.dx || cut.dy) {
      const edges = [...(cut.dx ? (["right"] as const) : []), ...(cut.dy ? (["bottom"] as const) : [])];
      issues.push({ issue: { selector: selectorOf(el, root), kind: "clipped", ...cut, edges, amounts: { ...(cut.dx ? { right: cut.dx } : {}), ...(cut.dy ? { bottom: cut.dy } : {}) }, ...partOf(crossing(el, edges), root) }, el });
    }
  }
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      const area = Math.max(0, ...leaves[i].boxes.flatMap((a) => leaves[j].boxes.map((b) => overlaps(a, b, 2, TEXT_SLIVER))));
      if (area) issues.push({ issue: { selector: `${selectorOf(leaves[i].el, root)}  X  ${selectorOf(leaves[j].el, root)}`, kind: "overlaps", dx: area, dy: 0, ...overlapPart(leaves[i].el, leaves[j].el, root) }, el: leaves[i].el, other: leaves[j].el });
    }
  }
  return issues;
}

/** What `emptyState` says of a mounted frame that drew nothing at all. */
export const NOTHING = "nothing: the widget drew nothing (no data for it, so a kiosk zone stays empty)";

/**
 * The empty state a frame draws, as its text: the first element marked `data-wp-empty` inside the zone box (`Empty`, or a widget's own
 * idle card through `useEmptyMark`), or undefined when it draws content. On the QA page an empty state means the demo data or the demo
 * settings miss something the widget needs (`demo-settings.ts`, `__fixtures__`), or the frame's data is `empty` on purpose (`wdata=`).
 */
export function emptyState(box: Element): string | undefined {
  const el = box.querySelector("[data-wp-empty]");
  // a mounted frame with nothing in it: the widget drew nothing, as a kiosk zone with no data for it
  if (!el) return box.hasAttribute("data-qa-mounted") && box.childElementCount === 0 ? NOTHING : undefined;
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  return (text || "an empty state").slice(0, 120);
}
