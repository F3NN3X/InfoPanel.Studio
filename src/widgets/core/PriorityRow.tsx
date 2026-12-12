import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { droppedLabel, fitPriority } from "./priority-row";

export interface PriorityRowItem {
  key: string;
  node: ReactNode;
  /** Higher stays longer. */
  priority: number;
  /** An alert is never dropped. */
  alert?: boolean;
  /** What the item reads as ("GPU 90 %"): the row names the ones it drops by it. */
  label: string;
}

const sameWidths = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((w, i) => w === b[i]);

const itemEls = (row: Element) => [...row.children].filter((c) => c.hasAttribute("data-ip-item"));

const pad = (el: Element, ...sides: string[]) => {
  const cs = getComputedStyle(el);
  return sides.reduce((s, side) => s + (Number.parseFloat(cs.getPropertyValue(side)) || 0), 0);
};

/** The CSS `zoom` on an element and its ancestors: a rect reads it, `offsetWidth` does not. */
const zoomOf = (el: HTMLElement): number => {
  let z = 1;
  for (let e: HTMLElement | null = el; e; e = e.parentElement) z *= Number.parseFloat(getComputedStyle(e).zoom) || 1;
  return z;
};

/**
 * How much a CSS transform (a scaled studio preview) scales an element: its drawn width over its layout width, less the zoom (the shell zooms
 * `[data-wp-body]`, and a zoomed zone reads as it always did). 1 where there is none; `offsetWidth` is an integer, so a ratio within 0.5 % of 1
 * (a sub-pixel width) is 1.
 */
const scaleOf = (el: HTMLElement): number => {
  const layout = el.offsetWidth;
  const ratio = layout > 0 ? el.getBoundingClientRect().width / layout / zoomOf(el) || 1 : 1;
  return Math.abs(ratio - 1) < 0.005 ? 1 : ratio;
};

/**
 * The room (px, in the row's own unscaled px: what a gap and a padding are in) the row's items are fitted to: its content box, or `share` of its parent's. Null when the row is not laid out (a hidden
 * tab, a collapsed ancestor): that is "not measured", where a row laid out at 0 wide is a real 0 (no room).
 */
function roomOf(row: HTMLElement, share: number | undefined): number | null {
  if (!row.isConnected || row.getClientRects().length === 0) return null;
  // the caller's padding is not room for the items
  const scale = scaleOf(row);
  const own = row.getBoundingClientRect().width / scale - pad(row, "padding-left", "padding-right");
  const parent = row.parentElement;
  // the parent's own scale: a transform can sit between it and the row
  const room = share !== undefined && parent ? (parent.getBoundingClientRect().width / scaleOf(parent) - pad(parent, "padding-left", "padding-right")) * share - pad(row, "padding-left", "padding-right") : own;
  return Math.max(0, room);
}

/** A kept item may run this far (px) past the row before the row truncates: a measured width and a clipped one differ by a sub-pixel. */
const SLACK = 1;

/**
 * A one-line row that shows the highest-priority items that fit, in their own order. Every item is rendered once: a kept one in the
 * flow, a dropped one stays mounted but out of flow (`absolute invisible`, `data-qa-measure`, which Widget QA's probe skips), so its
 * width is still read and it comes back when the room does. It sits above and left of the row, where overflow is not scrollable: it
 * never makes the row, or a card around it, read as clipped. The cut follows the real width, not an estimate. An alert is never dropped
 * (alone too wide, it truncates). What is dropped stays reachable: the row's `title` lists it, and a screen reader hears it once, as
 * "not shown: …" after the kept items.
 *
 * Widths are read when the row, the parent or an item resizes, and again (probed) when the items' keys change, or the text of a cut
 * item (so a cut item's label must carry what it shows), not on every render or label change. A row that is not laid out (a hidden tab,
 * a collapsed parent) is not measured yet: everything shows, nothing is announced as dropped. A row laid out at 0 wide has no room: it
 * keeps its alerts only.
 *
 * `share`: the row takes only what its kept items need, up to this fraction of its parent's width (a flex sibling then gets the rest, and
 * a dropped item gives its room back). That fraction, not the row's own width, is the room the items are fitted to.
 *
 * The row clips across only: its height is its caller's, and an item a few px taller than it (a line-height overshoot) is Widget QA's
 * "exceeds" to report, not something to cut off silently.
 *
 * An item's `node` must be cheap and not measure itself (a self-measuring child would answer for a row that is not its own).
 */
export function PriorityRow({ items, gap = 8, className = "", share }: { items: readonly PriorityRowItem[]; gap?: number; className?: string; share?: number }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState<number | null>(null);
  const keySig = items.map((it) => it.key).join("\u0001");
  const labels = items.map((it) => it.label);
  const labelSig = labels.join("\u0001");
  const [widths, setWidths] = useState<number[]>([]);
  const known = useRef<number[]>([]);
  // the room the widths were last read for: a row that resizes with an item cut needs a new probe
  const readRoom = useRef<number | null>(null);
  const seenLabels = useRef<string[]>([]);
  // one pass with nothing truncated, on mount and whenever the items or a cut item's text change: only then is a width the item's own
  // (a truncated item is as wide as the row, and its inner nodes clip themselves, so its content cannot tell)
  const [probe, setProbe] = useState(true);
  const read = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const room = roomOf(row, share);
    readRoom.current = room;
    setRowW(room);
    const scale = scaleOf(row);
    const next = itemEls(row).map((c, i) => (c.hasAttribute("data-ip-cut") && known.current[i] !== undefined ? known.current[i] : c.getBoundingClientRect().width / scale));
    known.current = next;
    setWidths((s) => (sameWidths(s, next) ? s : next));
  }, [share]);
  // a resize of the row with an item cut re-probes (the cut width is stale); an item's own resize reads
  const onResize = useCallback(() => {
    const row = rowRef.current;
    if (row?.querySelector("[data-ip-cut]") && roomOf(row, share) !== readRoom.current) setProbe(true);
    else read();
  }, [read, share]);
  useLayoutEffect(() => setProbe(true), [keySig]);
  // a kept or dropped item's observer carries its own width; only a cut item cannot (it is as wide as the row), so its text change re-probes
  useLayoutEffect(() => {
    const seen = seenLabels.current;
    seenLabels.current = labels;
    const row = rowRef.current;
    if (row && itemEls(row).some((c, i) => c.hasAttribute("data-ip-cut") && seen[i] !== labels[i])) setProbe(true);
  }, [labelSig]);
  useLayoutEffect(() => {
    if (!probe) return;
    read();
    setProbe(false);
  }, [probe, read]);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(onResize);
    const row = rowRef.current;
    if (row) {
      ro.observe(row);
      if (share !== undefined && row.parentElement) ro.observe(row.parentElement);
      for (const c of itemEls(row)) ro.observe(c);
    }
    return () => ro.disconnect();
  }, [onResize, share, keySig]);
  const measured = widths.length === items.length;
  // a row that is not laid out is not measured: everything shows
  const kept = measured ? fitPriority(widths, rowW, gap, items) : items.map(() => true);
  const name = droppedLabel(
    items.map((it) => it.label),
    kept,
  );
  const dropped = items.filter((_, i) => !kept[i]).map((it) => it.label);
  const shownCount = kept.filter(Boolean).length;
  // only alerts can be left too wide for the row: they shrink and truncate
  const used = measured ? widths.reduce((s, w, i) => (kept[i] ? s + w : s), 0) + gap * (shownCount - 1) : 0;
  const over = !probe && rowW !== null && used > rowW + SLACK;
  return (
    <div ref={rowRef} title={name} className={`relative flex min-w-0 items-center overflow-x-clip whitespace-nowrap ${share === undefined ? "" : "flex-none "}${className}`} style={{ columnGap: gap, ...(share === undefined ? null : { maxWidth: `${share * 100}%` }) }}>
      {items.map((it, i) =>
        kept[i] ? (
          <span key={it.key} data-ip-item="" {...(over ? { "data-ip-cut": "" } : null)} className={over ? "min-w-0 truncate" : "shrink-0"}>
            {it.node}
          </span>
        ) : (
          <span key={it.key} data-ip-item="" aria-hidden data-qa-measure="" className="pointer-events-none invisible absolute bottom-full right-full w-max">
            {it.node}
          </span>
        ),
      )}
      {dropped.length > 0 && <span className="sr-only">not shown: {dropped.join(", ")}</span>}
    </div>
  );
}
