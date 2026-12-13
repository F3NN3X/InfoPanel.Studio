/**
 * The four "looks wrong" reads on a settled frame: text cut to a stub, text too small to read, a large card that holds its content in a
 * corner, and text stacked in a card one line high. Each is a draft of an amber finding (`lookFindings`, `findings.ts`). They run
 * only when asked (`__qa2.findings({ looks: true })`, `report.mjs`), not with the page's checks. The rules are the investigator's
 * (`_docs/redesign/widget-qa-v3/INVESTIGATION-1.md`, the matrix): the geometry here is pure, `readLooks` reads it from the page.
 */
import { lowStrip, roomy, shapeOf } from "@/widgets/core/layout";
import { selectorOf } from "./probe";

export type LookKind = "truncated" | "tiny" | "wasted" | "stacked";

/** What a read found, before it is a finding: `key` is what it is about (an element's path), never a measure. */
export interface LookRead {
  kind: LookKind;
  key: string;
  title: string;
  detail?: string;
  evidence?: string;
}

/** Text under this many px is too small to read. */
export const TINY_PX = 10;
/** A unit (the "%" beside a number, the `unit` part) is small on purpose: its own floor. */
export const TINY_UNIT_PX = 7;
/** Text cut to fewer characters than this, then an ellipsis, says nothing. */
export const STUB_CHARS = 4;
/** A large card whose content takes less of it than this share is mostly empty. */
export const WASTED_EXTENT = 0.5;

/** Widgets whose emptiness is by design, each with why: a read of them is not a finding. */
export const WASTED_ALLOWED: Readonly<Record<string, string>> = {
  PageRail: "made for a 72 px rail slot: in a large card it is a thin strip by design",
  WebPage: "its content is an iframe, which the extent read cannot see into",
};

/** How many characters of a run fit before `limit`, taken one at a time from `edgeAt(n)`, the right edge of its first `n` characters. */
export function charsBefore(length: number, limit: number, edgeAt: (n: number) => number): number {
  let n = 0;
  for (let i = 1; i <= length; i++) {
    if (edgeAt(i) <= limit + 0.5) n = i;
    else break;
  }
  return n;
}

interface Span {
  top: number;
  bottom: number;
}

/** Line boxes grouped into rows: those that share more than half of the shorter one's height are one row. */
export function rowsOf(lines: readonly Span[], within: Span): number {
  const rows: { t: number; b: number }[] = [];
  for (const r of lines) {
    const h = r.bottom - r.top;
    if (h < 4 || r.bottom <= within.top || r.top >= within.bottom) continue;
    const hit = rows.find((q) => Math.min(q.b, r.bottom) - Math.max(q.t, r.top) > 0.5 * Math.min(q.b - q.t, h));
    if (hit) {
      hit.t = Math.min(hit.t, r.top);
      hit.b = Math.max(hit.b, r.bottom);
    } else rows.push({ t: r.top, b: r.bottom });
  }
  return rows.length;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GRID = 2;

/** The share of `card` taken by the bounding box of everything `marks` cover, on a 2 px grid, each mark cut to the card: 0 for nothing. */
export function extentOf(card: Rect, marks: readonly Rect[]): number {
  const W = Math.max(1, Math.ceil((card.right - card.left) / GRID));
  const H = Math.max(1, Math.ceil((card.bottom - card.top) / GRID));
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (const r of marks) {
    const a = Math.max(0, Math.floor((r.left - card.left) / GRID));
    const b = Math.min(W, Math.ceil((r.right - card.left) / GRID));
    const c = Math.max(0, Math.floor((r.top - card.top) / GRID));
    const d = Math.min(H, Math.ceil((r.bottom - card.top) / GRID));
    if (b <= a || d <= c) continue;
    x0 = Math.min(x0, a);
    x1 = Math.max(x1, b - 1);
    y0 = Math.min(y0, c);
    y1 = Math.max(y1, d - 1);
  }
  return x1 < 0 ? 0 : ((x1 - x0 + 1) * (y1 - y0 + 1)) / (W * H);
}

/** A card that is large enough for the extent read: a box (not a tile, strip or column) or a roomy one, on its px. */
export const largeCard = (w: number, h: number): boolean => shapeOf(w, h) === "box" || roomy(w, h);

const ICON_FONT = ".material-symbols-rounded, .material-symbols-outlined";
const ownText = (el: Element) => [...el.childNodes].filter((n): n is Text => n.nodeType === 3 && !!n.textContent?.trim());
const painted = (s: CSSStyleDeclaration) => (s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent") || s.backgroundImage !== "none";

function visible(el: Element): boolean {
  const s = getComputedStyle(el);
  if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return false;
  if (el.closest(".sr-only")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** The text elements of a card: visible, with a text node of their own, not an icon font's glyph. */
function textLeaves(card: Element): Element[] {
  return [...card.querySelectorAll("*")].filter((el) => ownText(el).length && visible(el) && !el.closest(ICON_FONT));
}

/** An element's rendered font size in px: its font size times CSS zoom, or for SVG text its screen scale. */
function renderedPx(el: Element): number {
  const px = parseFloat(getComputedStyle(el).fontSize);
  const m = el instanceof SVGGraphicsElement ? el.getScreenCTM() : null;
  return m ? px * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : px * ((el as { currentCSSZoom?: number }).currentCSSZoom ?? 1);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Text cut under `STUB_CHARS` characters: by CSS (`text-overflow: ellipsis` that does) or written with its own "…". */
function truncatedIn(leaves: readonly Element[], box: Element): LookRead[] {
  const canvas = document.createElement("canvas").getContext?.("2d") ?? null;
  const reads: LookRead[] = [];
  for (const el of leaves) {
    const s = getComputedStyle(el);
    const text = (el.textContent ?? "").trim();
    let shown = -1;
    const node = ownText(el)[0];
    if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 0.5) {
      const zoom = (el as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      if (canvas) canvas.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const ellipsis = (canvas ? canvas.measureText("…").width : parseFloat(s.fontSize)) * zoom;
      const limit = el.getBoundingClientRect().right - parseFloat(s.paddingRight) * zoom - ellipsis;
      const range = document.createRange();
      const raw = node.textContent ?? "";
      const n = charsBefore(raw.length, limit, (i) => {
        range.setStart(node, 0);
        range.setEnd(node, i);
        return range.getBoundingClientRect().right;
      });
      shown = raw.slice(0, n).trim().length;
    } else if (/…$/.test(text) && text.length > 1) shown = text.slice(0, -1).trim().length;
    if (shown >= 0 && shown < STUB_CHARS) {
      const at = selectorOf(el, box);
      reads.push({ kind: "truncated", key: at, title: `Text cut to ${shown} ${shown === 1 ? "character" : "characters"}`, detail: text.slice(0, 40), evidence: at });
    }
  }
  return reads;
}

/** Text drawn under `TINY_PX` (a unit under `TINY_UNIT_PX`). */
function tinyIn(leaves: readonly Element[], card: Element, box: Element): LookRead[] {
  return leaves.flatMap((el) => {
    const px = renderedPx(el);
    const unit = el.closest("[data-part]") !== card && el.closest("[data-part]")?.getAttribute("data-part") === "unit";
    if (px >= (unit ? TINY_UNIT_PX : TINY_PX)) return [];
    const at = selectorOf(el, box);
    return [{ kind: "tiny" as const, key: at, title: `Text drawn at ${round1(px)} px`, detail: (el.textContent ?? "").trim().slice(0, 40), evidence: at }];
  });
}

/** The line boxes of the text of `leaves`, one per line each text node wraps to (an element's own rects are one block). */
function textRects(leaves: readonly Element[]): DOMRect[] {
  return leaves.flatMap((el) =>
    ownText(el).flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()];
    })
  );
}

/** What a card's content covers: its text lines, svg and canvas, and images, videos and painted elements under 60 % of the card (bars, chips, rings). */
function marksIn(card: Element, leaves: readonly Element[]): Rect[] {
  const cr = card.getBoundingClientRect();
  const area = cr.width * cr.height;
  const marks: Rect[] = textRects(leaves);
  for (const el of card.querySelectorAll("svg, canvas, img, video, [data-part]")) {
    if (el === card || el.parentElement?.closest("svg") || !visible(el)) continue;
    const r = el.getBoundingClientRect();
    const graphic = el.matches("svg, canvas, img, video");
    if (!el.matches("svg, canvas") && r.width * r.height > 0.6 * area) continue;
    if (!graphic) {
      const s = getComputedStyle(el);
      if (!painted(s) && !(parseFloat(s.borderTopWidth) > 0)) continue;
    }
    marks.push(r);
  }
  for (const el of card.querySelectorAll("*")) {
    if (el.closest("svg") || el.matches("[data-part]")) continue;
    if (!painted(getComputedStyle(el)) || !visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width * r.height <= 0.6 * area) marks.push(r);
  }
  return marks;
}

/**
 * The four reads on a frame's zone box. The card is the box's `data-part="card"` (the box itself without one); `widget` is the frame's
 * widget, for the allowlist.
 */
export function readLooks(box: Element, widget: string): LookRead[] {
  const card = box.querySelector('[data-part="card"]') ?? box;
  const cr = card.getBoundingClientRect();
  const leaves = textLeaves(card);
  const reads = [...truncatedIn(leaves, box), ...tinyIn(leaves, card, box)];
  if (largeCard(cr.width, cr.height) && !Object.hasOwn(WASTED_ALLOWED, widget)) {
    const extent = extentOf(cr, marksIn(card, leaves));
    if (extent > 0 && extent < WASTED_EXTENT) reads.push({ kind: "wasted", key: "wasted", title: "Content fills little of the card", detail: `${Math.round(extent * 100)} % of ${Math.round(cr.width)}×${Math.round(cr.height)} px` });
  }
  if (lowStrip(cr.height)) {
    const lines = rowsOf(textRects(leaves), cr);
    if (lines >= 2) reads.push({ kind: "stacked", key: "stacked", title: `${lines} lines of text in a ${Math.round(cr.height)} px card`, detail: `${Math.round(cr.width)}×${Math.round(cr.height)} px` });
  }
  return reads;
}
