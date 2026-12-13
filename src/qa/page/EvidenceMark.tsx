import { useLayoutEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { Finding } from "@/qa/engine";
import type { FixtureEvidence } from "./tone";
import { selectorOf } from "@/qa/engine/probe";

/** A box in px from the frame box's top left, as it is drawn (before any zoom). */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How often a frame that changes under the mark (a widget that draws late) is measured again, ms. */
const REMEASURE_MS = 250;

/** The tag's words: what the finding says in px ("cut 9 px"), or for a flag its kind. */
export function amountText(f: Finding): string {
  const n = Math.max(0, ...Object.values(f.amounts ?? {}), f.dx ?? 0, f.dy ?? 0);
  if (f.kind === "flag") return f.flag ? `flag · ${f.flag}` : "flag";
  if (f.issue === "overlaps") return `overlap ${f.dx ?? 0} px²`;
  if (f.issue === "clipped") return `cut ${n} px`;
  if (f.issue === "bleeds") return `bleeds ${n} px`;
  return `over ${n} px`;
}

/** The finding's element in the frame's live DOM: the one whose short path is its evidence (an overlap: its first element). */
function elementOf(box: HTMLElement, f: Finding): Element | undefined {
  const path = (f.evidence ?? "").split("  X  ")[0];
  if (!path) return undefined;
  return [...box.querySelectorAll("*")].find((el) => selectorOf(el, box) === path);
}

/** Where the element is now, from the live DOM; the checked read (`element.rects`) when the path finds nothing (a frame drawn another way). */
function measure(box: HTMLElement, f: Finding): Rect | undefined {
  const el = elementOf(box, f);
  const b = box.getBoundingClientRect();
  // a zoomed frame is scaled by a transform: its px are the box's own size over what is drawn
  const scale = box.offsetWidth ? b.width / box.offsetWidth : 1;
  if (el) {
    const r = el.getBoundingClientRect();
    return { x: (r.left - b.left) / scale, y: (r.top - b.top) / scale, w: r.width / scale, h: r.height / scale };
  }
  const read = f.element?.rects[0];
  return read && { x: read[0], y: read[1], w: read[2], h: read[3] };
}

const same = (a?: Rect, b?: Rect) => (!a || !b ? a === b : a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** A fixture's box: fractions of the frame, so it sits right at any size and zoom. */
function fixtureRect(box: HTMLElement, f: FixtureEvidence): Rect {
  return { x: f.x * box.offsetWidth, y: f.y * box.offsetHeight, w: f.w * box.offsetWidth, h: f.h * box.offsetHeight };
}

/**
 * The selected finding on its frame: a dashed box round its element, measured from the live DOM, with a small tag of the amount. Red for an
 * error, amber for a flag. It sits over the box and is none of the widget: the frame's own marks come off while a picture is taken. A design
 * scene's fixture group has no element to measure: its box is the fixture's own (`fixture`).
 */
export function EvidenceMark({ boxOf, finding, fixture, id }: { boxOf: () => HTMLElement | null | undefined; finding?: Finding; fixture?: FixtureEvidence; id?: string }) {
  const [rect, setRect] = useState<Rect>();
  const key = finding?.id ?? id ?? "";
  useLayoutEffect(() => {
    const box = boxOf();
    if (!box) return;
    const read = () => setRect((was) => ((now) => (same(was, now) ? was : now))(finding ? measure(box, finding) : fixture ? fixtureRect(box, fixture) : undefined));
    read();
    const resize = new ResizeObserver(read);
    resize.observe(box);
    // a widget that draws late (a chart, a font) moves the element: measured again while it is mounted
    const timer = setInterval(read, REMEASURE_MS);
    return () => {
      resize.disconnect();
      clearInterval(timer);
    };
  }, [key, finding?.evidence, fixture]);
  if (!rect) return null;
  const warn = (finding?.severity ?? fixture?.severity) !== "error";
  // the tag sits over the box; where the box is at the frame's top edge (the caption is there) it sits beside it, to the right: under it is
  // the frame, and the floating toolbar under a small frame would cover it
  const aside = rect.y < 20;
  return (
    <div aria-hidden data-qa2-evidence={key} className="pointer-events-none absolute z-20" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      <span className={cn("absolute inset-0 rounded-xs border-[1.5px] border-dashed", warn ? "border-ui-warn" : "border-ui-danger")} />
      <span style={{ transform: "scale(calc(1 / var(--qa-zoom, 1)))", transformOrigin: aside ? "left top" : "left bottom" }} className={cn("absolute whitespace-nowrap rounded-xs px-1 font-ui-mono text-nano font-semibold text-white", aside ? "left-full top-0 ml-1" : "bottom-full left-0 mb-0.5", warn ? "bg-ui-warn" : "bg-ui-danger")}>
        {finding ? amountText(finding) : fixture!.tag}
      </span>
    </div>
  );
}
