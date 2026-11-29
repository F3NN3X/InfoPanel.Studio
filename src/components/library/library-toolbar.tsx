/**
 * The Library's toolbar (spec §3, §10.4), above the grid, the shelves, the fonts and the canvas files: the node's name and
 * count, [Grid | Shelves], Filter, Canvas files (it swaps the page, so it is a button, not a filter), Clean up, Sort and
 * Select; the node's hint is one muted line under it. The multi-select bar shows only while cards are ticked.
 */
import { FolderInput, LayoutGrid, ListChecks, Rows3, Trash2 } from "lucide-react";
import { Segmented } from "@/components/ui/segmented";
import { SORTS, type SortId } from "@/lib/my-library/model";
import { cn } from "@/lib/utils";
import { CleanupPopover, type CleanupPopoverProps } from "./library-cleanup";
import { FilterPopover, type FilterPopoverProps } from "./library-filter";
import { TOOL } from "./library-tool";

export interface LibraryToolbarProps {
  /** What the page below shows: the grid or shelves, the Fonts view, or the canvas files. */
  mode: "items" | "fonts" | "files";
  title: string;
  count: number;
  hint?: string;
  view: "grid" | "shelves";
  onView: (view: "grid" | "shelves") => void;
  filter: FilterPopoverProps;
  cleanup: CleanupPopoverProps;
  showFiles: boolean;
  onToggleFiles: () => void;
  profileName: string;
  sort: SortId;
  onSort: (sort: SortId) => void;
  selectMode: boolean;
  onSelectMode: (on: boolean) => void;
  picked: number;
  onPickAll: () => void;
  onClearPicked: () => void;
  onDeletePicked: () => void;
  /** A node-wide action (Not used: remove these files). */
  action?: { label: string; title?: string; disabled?: boolean; onRun: () => void };
}

const VIEWS = [
  ["grid", "Grid", LayoutGrid],
  ["shelves", "Shelves", Rows3],
] as const;

export function LibraryToolbar(p: LibraryToolbarProps) {
  const items = p.mode === "items";
  const grid = items && p.view === "grid";
  return (
    <div className="sticky top-0 z-10 shrink-0 border-b border-ui-subtle bg-ui-app/95 px-5 py-2 backdrop-blur">
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        {p.mode !== "fonts" && (
          <>
            <h2 className="text-head font-medium text-ui-1">{p.title}</h2>
            {items && <span className="mr-2 tabular-nums text-micro text-ui-4">{p.count} items</span>}
          </>
        )}
        {items && (
          <Segmented
            label="View"
            value={p.view}
            onChange={p.onView}
            options={VIEWS.map(([id, label, Icon]) => ({
              value: id,
              title: label,
              label: (
                <span className="flex items-center">
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  <span className="sr-only">{label}</span>
                </span>
              ),
            }))}
            className="h-(--ui-h-control) items-center"
          />
        )}
        {grid && <FilterPopover {...p.filter} />}
        <button
          type="button"
          aria-pressed={p.showFiles}
          onClick={p.onToggleFiles}
          title="The files its canvases use: replace and optimize them"
          className={cn(TOOL, "max-w-55", p.showFiles && "bg-ui-active")}
        >
          <FolderInput className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            Canvas files<span className="max-xl:hidden"> · {p.profileName}</span>
          </span>
        </button>
        {p.mode !== "files" && <CleanupPopover {...p.cleanup} />}
        <span className="flex-1" />
        {grid && p.picked > 0 && (
          <>
            <span className="tabular-nums text-caption text-ui-2">{p.picked} selected</span>
            <button type="button" onClick={p.onPickAll} className="h-(--ui-h-control) rounded-ui-md px-2 text-caption text-ui-3 hover:text-ui-1">
              Select all
            </button>
            <button type="button" onClick={p.onClearPicked} className="h-(--ui-h-control) rounded-ui-md px-2 text-caption text-ui-3 hover:text-ui-1">
              Clear
            </button>
            <button
              type="button"
              onClick={p.onDeletePicked}
              className="flex h-(--ui-h-control) items-center gap-1.5 rounded-ui-md border border-ui-danger/50 px-2.5 text-caption text-ui-danger hover:bg-ui-danger/10"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              Delete…
            </button>
          </>
        )}
        {grid && p.action && (
          <button type="button" onClick={p.action.onRun} disabled={p.action.disabled} title={p.action.title} className={cn(TOOL, "hover:text-ui-danger")}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            {p.action.label}
          </button>
        )}
        {grid && (
          <>
            <label className="flex items-center gap-1.5 text-caption text-ui-4">
              <span className="sr-only">Sort</span>
              <select
                value={p.sort}
                onChange={(e) => p.onSort(e.target.value as SortId)}
                className="h-(--ui-h-control) rounded-ui-md border border-ui-default bg-ui-panel px-2 text-caption text-ui-2"
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              aria-label="Select"
              aria-pressed={p.selectMode}
              onClick={() => p.onSelectMode(!p.selectMode)}
              title="Tick cards to select several, then delete them together. Ctrl or Shift and click does the same."
              className={cn(TOOL, "w-7 justify-center px-0", p.selectMode && "bg-ui-active")}
            >
              <ListChecks className="h-3.5 w-3.5" aria-hidden />
            </button>
          </>
        )}
      </div>
      {p.hint && <p className="mt-1 text-caption text-ui-4">{p.hint}</p>}
    </div>
  );
}
