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
 * is dropped stays reachable: the row's `title` and accessible name list it.
 */
export function PriorityRow({ items, gap = 8, className = "" }: { items: readonly PriorityRowItem[]; gap?: number; className?: string }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState(0);
  const [widths, setWidths] = useState<number[]>([]);
  const read = useCallback(() => {
    if (rowRef.current) setRowW(rowRef.current.clientWidth);
    if (measureRef.current) {
      const next = [...measureRef.current.children].map((c) => (c as HTMLElement).offsetWidth);
      setWidths((s) => (sameWidths(s, next) ? s : next));
    }
  }, []);
  // after every render (an item's text changed), and when either box resizes
  useLayoutEffect(read);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(read);
    if (rowRef.current) ro.observe(rowRef.current);
    if (measureRef.current) ro.observe(measureRef.current);
    return () => ro.disconnect();
  }, [read]);
  const measured = widths.length === items.length;
  const kept = measured ? fitPriority(widths, rowW, gap, items) : items.map(() => true);
  const name = droppedLabel(
    items.map((it) => it.label),
    kept,
  );
  const shown = items.filter((_, i) => kept[i]);
  // only alerts can be left too wide for the row: they shrink and truncate
  const used = measured ? widths.reduce((s, w, i) => (kept[i] ? s + w : s), 0) + gap * (shown.length - 1) : 0;
  const over = rowW > 0 && used > rowW;
  return (
    <div ref={rowRef} role={name ? "group" : undefined} title={name} aria-label={name} className={`relative flex min-w-0 items-center overflow-hidden whitespace-nowrap ${className}`} style={{ columnGap: gap }}>
      {shown.map((it) => (
        <span key={it.key} className={over ? "min-w-0 truncate" : "shrink-0"}>
          {it.node}
        </span>
      ))}
      <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 flex whitespace-nowrap" style={{ columnGap: gap }}>
        {items.map((it) => (
          <span key={it.key} className="shrink-0">
            {it.node}
          </span>
        ))}
      </div>
    </div>
  );
}
