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

/**
 * A one-line row that shows the highest-priority items that fit, in their own order. Each item is measured as it renders (in a hidden
 * copy of the row), so the cut follows the real text, not an estimate. An alert is never dropped (alone too wide, it truncates). What
 * is dropped stays reachable: the row's `title` lists it, and a screen reader hears it once, as "not shown: …" after the kept items.
 *
 * Every item's `node` is rendered twice (shown, and in the measuring copy): it must be cheap and stateless (no effects, no live
 * subscription, no decoding text). It reads `getComputedStyle` after every render: fine for one row, worth a look if many mount. The copy is zero-high (it is read for widths only, and clips what is taller than the row) and marked `data-qa-measure`, which Widget QA's probe skips.
 */
export function PriorityRow({ items, gap = 8, className = "" }: { items: readonly PriorityRowItem[]; gap?: number; className?: string }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState<number | null>(null);
  const keys = items.map((it) => it.key).join("\0");
  const [widths, setWidths] = useState<number[]>([]);
  const read = useCallback(() => {
    const row = rowRef.current;
    if (row) {
      // the room for the items is the content box: the caller's padding is not
      const cs = getComputedStyle(row);
      setRowW(Math.max(0, row.clientWidth - (Number.parseFloat(cs.paddingLeft) || 0) - (Number.parseFloat(cs.paddingRight) || 0)));
    }
    if (measureRef.current) {
      const next = [...measureRef.current.children].map((c) => (c as HTMLElement).offsetWidth);
      setWidths((s) => (sameWidths(s, next) ? s : next));
    }
  }, []);
  // after every render (an item's text changed), and when the row or an item resizes (the copy is clipped to the row, so its own box does not follow its items)
  useLayoutEffect(read);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(read);
    if (rowRef.current) ro.observe(rowRef.current);
    for (const c of measureRef.current?.children ?? []) ro.observe(c);
    return () => ro.disconnect();
  }, [read, keys]);
  const measured = widths.length === items.length;
  const kept = measured ? fitPriority(widths, rowW === null ? 0 : Math.max(rowW, Number.EPSILON), gap, items) : items.map(() => true);
  const name = droppedLabel(
    items.map((it) => it.label),
    kept,
  );
  const dropped = items.filter((_, i) => !kept[i]).map((it) => it.label);
  const shown = items.filter((_, i) => kept[i]);
  // only alerts can be left too wide for the row: they shrink and truncate
  const used = measured ? widths.reduce((s, w, i) => (kept[i] ? s + w : s), 0) + gap * (shown.length - 1) : 0;
  const over = rowW !== null && rowW > 0 && used > rowW;
  return (
    <div ref={rowRef} title={name} className={`relative flex min-w-0 items-center overflow-x-clip whitespace-nowrap ${className}`} style={{ columnGap: gap }}>
      {shown.map((it) => (
        <span key={it.key} className={over ? "min-w-0 truncate" : "shrink-0"}>
          {it.node}
        </span>
      ))}
      {dropped.length > 0 && <span className="sr-only">not shown: {dropped.join(", ")}</span>}
      <div ref={measureRef} aria-hidden data-qa-measure="" className="pointer-events-none invisible absolute left-0 top-0 flex h-0 w-full overflow-clip whitespace-nowrap" style={{ columnGap: gap }}>
        {items.map((it) => (
          <span key={it.key} className="shrink-0">
            {it.node}
          </span>
        ))}
      </div>
    </div>
  );
}
