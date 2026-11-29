/** The Gauges tab's main area (spec §5): Your gauges, then Start from a preset (one row, "All N" for the rest), each a grid of live square thumbnails, and the placed-gauges line under them. */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { previewScale, type GaugeEntry } from "@/lib/gauge-studio/model";
import { draggableGauge } from "./gauge-drag";
import { GaugeView } from "./gauge-view";

export interface GaugeSection {
  id: string;
  title: string;
  note?: string;
  entries: GaugeEntry[];
  /** One row at first, with "All N": the rest are one click away. */
  row?: boolean;
  /** Beside the title: a link the page adds ("2 older versions"). */
  trailing?: ReactNode;
  /** The one quiet line when there is nothing. */
  empty: string;
}

export interface GaugesBrowseProps {
  /** Under the grids: the placed-gauges line. */
  foot?: ReactNode;
  /** Above them: the page's one-time tip. */
  tip?: ReactNode;
  sections: GaugeSection[];
  selectedKey: string | null;
  /** The slow value every thumbnail shows. */
  p: number;
  scope: Record<string, string>;
  onSelect: (entry: GaugeEntry) => void;
  onOpen: (entry: GaugeEntry) => void;
  /** A card is dragged (to the canvas). */
  onDragStart: (entry: GaugeEntry, dt: DataTransfer) => void;
  /** Right-click (or the menu key) on a card at a viewport point. */
  onMenu: (entry: GaugeEntry, x: number, y: number) => void;
  /** Delete / Backspace on the focused card (the page decides which cards can). */
  onRemove: (entry: GaugeEntry) => void;
  /** The card whose name is being edited in place. */
  renamingKey: string | null;
  /** The edited name is kept (name) or dropped (null). */
  onRenamed: (entry: GaugeEntry, name: string | null) => void;
}

const MIN_CARD = 132;
const GAP = 12;
/** The browse area's padding on both sides (`p-6`). */
const PAD = 48;

/** How many cards fit one row of the grid (it is `auto-fill`, minmax(132px, 1fr)); a row's worth before the grid is measured. */
function useColumns(ref: RefObject<HTMLElement | null>): number {
  const [columns, setColumns] = useState(6);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setColumns(Math.max(1, Math.floor((el.clientWidth - PAD + GAP) / (MIN_CARD + GAP))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return columns;
}

export function GaugesBrowse({ foot, tip, sections, selectedKey, p, scope, onSelect, onOpen, onDragStart, onMenu, onRemove, renamingKey, onRenamed }: GaugesBrowseProps) {
  const [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const columns = useColumns(box);
  return (
    <div ref={box} className="min-w-0 flex-1 overflow-y-auto p-6 font-ui">
      {tip}
      {sections.map((s) => {
        const more = s.row && s.entries.length > columns && !all.has(s.id);
        // A selected card past the row stays on screen.
        const shown = more ? s.entries.filter((e, i) => i < columns || e.key === selectedKey) : s.entries;
        return (
          <section key={s.id} aria-label={s.title} className="mb-8">
            <div className="flex items-baseline gap-2">
              <h2 className="text-body font-medium text-ui-1">{s.title}</h2>
              {s.note && <span className="text-caption text-ui-3">· {s.note}</span>}
              <span className="ml-auto flex items-baseline gap-3">
                {s.trailing}
                {s.row && s.entries.length > columns && (
                  <button type="button" aria-expanded={!more} onClick={() => setAll((cur) => (more ? new Set(cur).add(s.id) : new Set([...cur].filter((x) => x !== s.id))))} className="rounded-ui-sm text-caption text-ui-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent">
                    {more ? `All ${s.entries.length}` : "Fewer"}
                  </button>
                )}
              </span>
            </div>
            {s.entries.length === 0 ? (
              <p className="mt-3 rounded-ui-lg border border-dashed border-ui-strong px-4 py-5 text-center text-caption text-ui-3">{s.empty}</p>
            ) : (
              <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3">
                {shown.map((e) => (
                  <Thumb key={e.key} entry={e} selected={e.key === selectedKey} p={p} scope={scope} renaming={e.key === renamingKey} onSelect={onSelect} onOpen={onOpen} onDragStart={onDragStart} onMenu={onMenu} onRemove={onRemove} onRenamed={onRenamed} />
                ))}
              </div>
            )}
          </section>
        );
      })}
      {foot}
    </div>
  );
}

interface ThumbProps extends Pick<GaugesBrowseProps, "onSelect" | "onOpen" | "onDragStart" | "onMenu" | "onRemove" | "onRenamed"> {
  entry: GaugeEntry;
  selected: boolean;
  p: number;
  scope: Record<string, string>;
  renaming: boolean;
}

// A div, not a button: the name turns into a text field when it is renamed.
function Thumb({ entry, selected, p, scope, renaming, onSelect, onOpen, onDragStart, onMenu, onRemove, onRenamed }: ThumbProps) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      draggable={draggableGauge(entry) && !renaming}
      onDragStart={(e) => onDragStart(entry, e.dataTransfer)}
      title={`${entry.name}: double-click to ${entry.source.kind === "preset" ? "customize" : "edit"}`}
      onClick={() => onSelect(entry)}
      onDoubleClick={() => onOpen(entry)}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect(entry);
        // The menu key fires at 0,0: open from the card instead.
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX === 0 && e.clientY === 0) onMenu(entry, r.left + 12, r.top + 12);
        else onMenu(entry, e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        // The card's own keys, not the name field's.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(entry);
        }
        if ((e.key === "Delete" || e.key === "Backspace") && !e.repeat) {
          e.preventDefault();
          onRemove(entry);
        }
      }}
      className={cn(
        "group flex flex-col overflow-hidden rounded-ui-lg border bg-ui-panel text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent",
        selected ? "border-ui-accent" : "border-ui-subtle hover:border-ui-menu",
      )}
    >
      <span className="flex aspect-square w-full items-center justify-center bg-ui-app">
        {/* A fixed box; the transform (not the layout) evens out the gauges' optical size. */}
        <span className="flex size-24 items-center justify-center" style={{ transform: `scale(${previewScale(entry.gauge)})` }}>
          <GaugeView gauge={entry.gauge} frames={entry.frames} p={p} size={96} scope={scope} />
        </span>
      </span>
      {renaming ? (
        <input
          autoFocus
          aria-label="Gauge name"
          defaultValue={entry.name}
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
          onBlur={(e) => onRenamed(entry, e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onRenamed(entry, e.currentTarget.value);
            if (e.key === "Escape") onRenamed(entry, null);
          }}
          className="mx-1.5 my-1.5 h-7 min-w-0 rounded-ui-sm border border-ui-accent bg-ui-app px-1.5 text-caption text-ui-1 outline-none"
        />
      ) : (
        <span className="line-clamp-2 min-h-12 break-words px-2.5 py-2 text-caption text-ui-2 group-aria-pressed:text-ui-1">{entry.name}</span>
      )}
    </div>
  );
}
