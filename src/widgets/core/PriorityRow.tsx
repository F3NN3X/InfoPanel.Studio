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
 * Widths are read when the row, the parent or an item resizes, and when the items' keys or labels change (so a label must carry what
 * its item shows), not on every render. A row
 * that measures 0 wide (a hidden tab, a collapsed parent) is not measured yet: everything shows, nothing is announced as dropped.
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
  const [rowW, setRowW] = useState(0);
  const sig = items.map((it) => `${it.key}\0${it.label}`).join("\u0001");
  const [widths, setWidths] = useState<number[]>([]);
  const known = useRef<number[]>([]);
  // one pass with nothing truncated, on mount and whenever the items change: only then is a width the item's own (a truncated item
  // is as wide as the row, and its inner nodes clip themselves, so its content cannot tell)
  const [probe, setProbe] = useState(true);
  const read = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const pad = (el: Element, ...sides: string[]) => {
      const cs = getComputedStyle(el);
      return sides.reduce((s, side) => s + (Number.parseFloat(cs.getPropertyValue(side)) || 0), 0);
    };
    // the room for the items is the content box: the caller's padding is not
    const own = row.clientWidth - pad(row, "padding-left", "padding-right");
    const parent = row.parentElement;
    const room = share !== undefined && parent ? (parent.clientWidth - pad(parent, "padding-left", "padding-right")) * share - pad(row, "padding-left", "padding-right") : own;
    setRowW(Math.max(0, room));
    const next = [...row.children]
      .filter((c) => c.hasAttribute("data-ip-item"))
      .map((c, i) => (c.hasAttribute("data-ip-cut") && known.current[i] !== undefined ? known.current[i] : c.getBoundingClientRect().width));
    known.current = next;
    setWidths((s) => (sameWidths(s, next) ? s : next));
  }, [share]);
  useLayoutEffect(() => setProbe(true), [sig]);
  useLayoutEffect(() => {
    if (!probe) return;
    read();
    setProbe(false);
  }, [probe, read]);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(read);
    const row = rowRef.current;
    if (row) {
      ro.observe(row);
      if (share !== undefined && row.parentElement) ro.observe(row.parentElement);
      for (const c of row.children) if (c.hasAttribute("data-ip-item")) ro.observe(c);
    }
    return () => ro.disconnect();
  }, [read, share, sig]);
  const measured = widths.length === items.length;
  // 0 wide is not measured: everything shows
  const kept = measured ? fitPriority(widths, rowW, gap, items) : items.map(() => true);
  const name = droppedLabel(
    items.map((it) => it.label),
    kept,
  );
  const dropped = items.filter((_, i) => !kept[i]).map((it) => it.label);
  const shownCount = kept.filter(Boolean).length;
  // only alerts can be left too wide for the row: they shrink and truncate
  const used = measured ? widths.reduce((s, w, i) => (kept[i] ? s + w : s), 0) + gap * (shownCount - 1) : 0;
  const over = !probe && rowW > 0 && used > rowW + SLACK;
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
