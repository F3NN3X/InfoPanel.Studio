import type { Box } from "../qa-geometry";
import { probeBox, selectorOf, visuallyHidden, type Issue, type Probed } from "./probe";

/**
 * The screen view's neighbour check: content a zone paints across its own edge, into another zone's box or off the page. A lone
 * gallery frame has no neighbours to hit, so this is the one check only a screen can make. The geometry is pure; `zoneBleeds` reads
 * it from the page.
 */

/** A zone on the screen: its placement id, its widget and its box. */
export interface ZoneBox {
  id: string;
  widget: string;
  box: Box;
}

/** Something a zone paints: the part of its box that shows (cut to the boxes that clip it), and what it is. */
export interface Painted<T> {
  box: Box;
  at: T;
}

/** One bleed: into a neighbour's widget (`into`), or off the page (`into` null); how far (px) and the worst painted part. */
export interface Bleed<T> {
  into: string | null;
  dx: number;
  dy: number;
  at: T;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** A box cut to the boxes that clip it; null where nothing of it is left. */
export function clipBox(box: Box, clips: readonly Box[]): Box | null {
  const cut = clips.reduce((b, c) => ({ left: Math.max(b.left, c.left), top: Math.max(b.top, c.top), right: Math.min(b.right, c.right), bottom: Math.min(b.bottom, c.bottom) }), box);
  return cut.right > cut.left && cut.bottom > cut.top ? cut : null;
}

/**
 * Where a zone's painted content crosses into another zone's box, or out of the page's, beyond `tolerance` px: one bleed per neighbour
 * (the painted part that goes deepest into it, dx/dy the overlap's width and height) and one off the page (dx/dy how far past its
 * edges), off the page first. Content in the gap between zones crosses nothing.
 */
export function bleeds<T>(painted: readonly Painted<T>[], self: string, zones: readonly ZoneBox[], page: Box, tolerance = 1): Bleed<T>[] {
  let off: Bleed<T> | undefined;
  for (const p of painted) {
    const dx = Math.max(page.left - p.box.left, p.box.right - page.right, 0);
    const dy = Math.max(page.top - p.box.top, p.box.bottom - page.bottom, 0);
    if ((dx > tolerance || dy > tolerance) && (!off || dx + dy > off.dx + off.dy)) off = { into: null, dx: round(dx), dy: round(dy), at: p.at };
  }
  const into = zones.flatMap((z) => {
    if (z.id === self) return [];
    let worst: Bleed<T> | undefined;
    for (const p of painted) {
      const dx = Math.min(p.box.right, z.box.right) - Math.max(p.box.left, z.box.left);
      const dy = Math.min(p.box.bottom, z.box.bottom) - Math.max(p.box.top, z.box.top);
      if (dx > tolerance && dy > tolerance && (!worst || dx * dy > worst.dx * worst.dy)) worst = { into: z.widget, dx: round(dx), dy: round(dy), at: p.at };
    }
    return worst ? [worst] : [];
  });
  return [...(off ? [off] : []), ...into];
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
const OPEN: Box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };

/** The zone box of a `[data-qa-zone]`: a widget zone's kiosk frame (`PlacementFrame`, `data-zone-id`), or the placeholder itself. */
const zoneBoxOf = (zone: Element): Element | null => (zone.tagName === "FIGURE" ? zone.querySelector(":scope > [data-zone-id]") : zone);

/** What a zone box paints, each element cut to its clipping ancestors up to the box (as the probe reads it: no svg internals, nothing hidden). */
function paintedIn(root: Element): Painted<Element>[] {
  const clips = new Map<Element, Box>();
  const clipOf = (n: Element): Box => {
    let c = clips.get(n);
    if (!c) {
      const cs = getComputedStyle(n);
      const r = n.getBoundingClientRect();
      c = { left: cs.overflowX === "visible" ? -Infinity : r.left, right: cs.overflowX === "visible" ? Infinity : r.right, top: cs.overflowY === "visible" ? -Infinity : r.top, bottom: cs.overflowY === "visible" ? Infinity : r.bottom };
      clips.set(n, c);
    }
    return c;
  };
  const out: Painted<Element>[] = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    if (visuallyHidden(el, getComputedStyle(el))) continue;
    const chain: Box[] = [];
    for (let n = el.parentElement; n && n !== root.parentElement; n = n.parentElement) chain.push(clipOf(n));
    const box = clipBox(toBox(rect), chain.length ? chain : [OPEN]);
    if (box) out.push({ box, at: el });
  }
  return out;
}

/** A screen zone's bleeds (`bleeds`), read from the page, as probe issues: `bleeds into <widget>` or `bleeds off the page`. */
export function zoneBleeds(box: Element): Probed[] {
  const zone = box.closest("[data-qa-zone]");
  const grid = box.closest("[data-qa-screen-grid]");
  if (!zone || !grid) return [];
  const zones = [...grid.querySelectorAll("[data-qa-zone]")].flatMap((z): ZoneBox[] => {
    const b = zoneBoxOf(z);
    return b ? [{ id: z.getAttribute("data-qa-zone") ?? "", widget: z.getAttribute("data-qa-widget") ?? "", box: toBox(b.getBoundingClientRect()) }] : [];
  });
  return bleeds(paintedIn(box), zone.getAttribute("data-qa-zone") ?? "", zones, toBox(grid.getBoundingClientRect())).map((b) => ({
    issue: { selector: `${b.into ? `into ${b.into}` : "off the page"} · ${selectorOf(b.at, box)}`, kind: "bleeds", dx: b.dx, dy: b.dy },
    el: b.at,
  }));
}

/** The screen's zones in `__qaOverflow`'s shape (module: the widget, span: `zone:<placement id>`): the probe and the bleeds of each zone box. */
export function zoneReport(): { module: string; span: string; issues: Issue[] }[] {
  return [...document.querySelectorAll("figure[data-qa-zone]")].map((fig) => {
    const box = fig.querySelector("[data-qa-box]") ?? fig;
    return { module: fig.getAttribute("data-qa-widget") ?? "", span: `zone:${fig.getAttribute("data-qa-zone")}`, issues: [...probeBox(box), ...zoneBleeds(box).map((b) => b.issue)] };
  });
}
