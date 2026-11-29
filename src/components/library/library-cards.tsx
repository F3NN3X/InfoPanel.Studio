/**
 * The Library's cards (spec §3): a thumbnail, the name and "type · size" (the duration too on a video), the Duplicate and
 * Older version badges, and the dashed upload tile that starts the grid. Not used is not a badge: the detail, the Not used
 * node and Clean up say it.
 */
import { useRef } from "react";
import { ImagePlus, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LibraryItem } from "@/lib/library";
import { setActiveLibraryDrag, setLibraryDrag } from "@/lib/my-library/drag";
import { isOlderItem } from "@/lib/my-library/item-format";
import { cardLine, flagOf, isDraggable, type LibraryIndex } from "@/lib/my-library/model";
import { FOCUS } from "@/components/studio/menu-styles";
import { AssetThumb } from "./asset-thumb";
import type { ClickMod } from "./multi-delete";

interface CardProps {
  item: LibraryItem;
  index: LibraryIndex;
  selected: boolean;
  /** Part of a multi-selection (a ticked box). */
  checked?: boolean;
  /** Select mode: every card shows its box, and a click toggles it. */
  selectMode?: boolean;
  onSelect: (mod: ClickMod) => void;
  onOpen: () => void;
  /** Right-click (or the menu key) at a viewport point. */
  onMenu?: (x: number, y: number) => void;
  /** Delete / Backspace on the focused card. */
  onRemove?: () => void;
  /** A suggestion's reason line (Shelves). */
  reason?: string;
  /** The one card of its list the Tab key reaches; the arrow keys move between the others. */
  tabStop?: boolean;
  className?: string;
}

/** The card the Tab key reaches in a list: the selected one, else the first. */
export const stopId = (items: readonly LibraryItem[], selectedId: string | null | undefined) => (items.some((i) => i.id === selectedId) ? selectedId : items[0]?.id);

export function LibraryCard({ item, index, selected, checked, selectMode, onSelect, onOpen, onMenu, onRemove, reason, tabStop = true, className }: CardProps) {
  const flag = flagOf(item, index);
  return (
    <div
      role="option"
      aria-selected={selected || checked}
      tabIndex={tabStop ? 0 : -1}
      draggable={isDraggable(item)}
      onDragStart={(e) => {
        setLibraryDrag(e.dataTransfer, { libraryItemId: item.id, kind: item.kind });
        setActiveLibraryDrag(item);
      }}
      onClick={(e) => onSelect({ toggle: e.ctrlKey || e.metaKey, range: e.shiftKey })}
      onDoubleClick={onOpen}
      onContextMenu={(e) => {
        if (!onMenu) return;
        e.preventDefault();
        onSelect({ toggle: false, range: false });
        // The menu key fires at 0,0: open from the card instead.
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX === 0 && e.clientY === 0) onMenu(r.left + 12, r.top + 12);
        else onMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        // The card's own keys, not a field's or a button's inside it.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") onOpen();
        if ((e.key === "Delete" || e.key === "Backspace") && onRemove && !e.repeat) {
          e.preventDefault();
          onRemove();
        }
        if (e.key === " ") {
          e.preventDefault();
          onSelect({ toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
        }
      }}
      className={cn(
        "group flex cursor-pointer flex-col gap-2 rounded-ui-lg border border-ui-subtle bg-ui-panel p-1.5 pb-2.5 hover:border-ui-default",
        FOCUS,
        (selected || checked) && "border-ui-accent bg-ui-accent/[.06] hover:border-ui-accent",
        className,
      )}
    >
      <div className="relative">
        <AssetThumb item={item} className="aspect-[4/3] w-full" />
        {(selectMode || checked) && (
          <input
            type="checkbox"
            aria-label={`Select ${item.name}`}
            checked={!!checked}
            tabIndex={-1}
            onChange={() => {}}
            onClick={(e) => {
              e.stopPropagation();
              onSelect({ toggle: true, range: e.shiftKey });
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className="absolute left-1.5 top-1.5 h-4 w-4 cursor-pointer accent-[var(--ui-accent)]"
          />
        )}
        {flag && <span className="absolute right-1.5 top-1.5 rounded-4 bg-ui-warn px-1.5 py-px text-micro font-medium text-black">{flag}</span>}
        {isOlderItem(item) && (
          <span title="Saved by an older version: open it to update" className="absolute bottom-1.5 left-1.5 rounded-4 bg-ui-warn-tint px-1.5 py-px text-micro font-medium text-ui-warn">
            Older version
          </span>
        )}
      </div>
      <div className="min-w-0 px-1">
        <div className="truncate text-body font-medium text-ui-1">{item.name}</div>
        <div className="truncate text-micro text-ui-4">{cardLine(item)}</div>
        {reason && (
          <div className="mt-0.5 flex gap-1 text-micro leading-snug text-ui-accent-text">
            <Sparkles className="mt-px h-3 w-3 shrink-0" />
            {reason}
          </div>
        )}
      </div>
    </div>
  );
}

/** The dashed first tile: drop files or click. */
export function UploadTile({ onFiles, wide }: { onFiles: (files: File[]) => void; wide?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-ui-lg border border-dashed border-ui-strong bg-transparent p-4 text-center text-ui-3 hover:border-ui-accent hover:text-ui-1",
        wide ? "col-span-full min-h-55" : "min-h-45",
      )}
    >
      <ImagePlus className="h-6 w-6" strokeWidth={1.5} />
      <span className="text-body">{wide ? "Drop images, videos, fonts or an .infopanel here" : "Drop files or click"}</span>
      <span className="text-micro text-ui-4">Images, video, SVG, fonts, .infopanel</span>
      <input
        ref={input}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </button>
  );
}
