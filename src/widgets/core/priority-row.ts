// The pure part of the priority row: which of a one-line row's items stay, from their measured widths.

export interface PriorityItem {
  /** Higher stays longer. */
  priority: number;
  /** An alert is never dropped. */
  alert?: boolean;
}

/**
 * Which items of a one-line row fit `rowW` px, `gap` apart: the alerts first (always kept, even when they alone overflow), then the
 * rest by priority (ties in their own order) until one does not fit. The result is in the items' own order. A row not measured yet
 * (`rowW` null: not laid out) keeps everything; a measured row with no room (0) keeps only its alerts.
 */
export function fitPriority(widths: readonly number[], rowW: number | null, gap: number, items: readonly PriorityItem[]): boolean[] {
  if (rowW === null) return items.map(() => true);
  const kept = items.map((it) => !!it.alert);
  let used = -gap;
  for (let i = 0; i < items.length; i++) if (kept[i]) used += gap + widths[i];
  const rest = items.map((_, i) => i).filter((i) => !kept[i]);
  rest.sort((a, b) => items[b].priority - items[a].priority || a - b);
  for (const i of rest) {
    const next = used + gap + widths[i];
    // `!(<=)`: a width that is not a number (NaN) does not fit either
    if (!(next <= rowW)) break;
    used = next;
    kept[i] = true;
  }
  return kept;
}

/** The accessible name of a row that dropped items: what it shows, then what it left out; undefined when nothing is dropped. */
export function droppedLabel(labels: readonly string[], kept: readonly boolean[]): string | undefined {
  const dropped = labels.filter((_, i) => !kept[i]);
  if (!dropped.length) return undefined;
  const shown = labels.filter((_, i) => kept[i]);
  return `${shown.join(", ")}${shown.length ? "; " : ""}not shown: ${dropped.join(", ")}`;
}
