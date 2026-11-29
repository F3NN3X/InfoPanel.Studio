import { lazy, Suspense } from "react";
import { LayoutGrid, Pin } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { PopoverParts } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import type { ControlState } from "@/lib/control";
import type { MonitorProfile } from "@/lib/layout";
import { importedFromInfoPanel, screenKind } from "@/lib/screens/list";
import { cn } from "@/lib/utils";
import { liveActions } from "./live-model";
import { kioskFacts } from "./page-strip-model";
import { PageTabs } from "./page-tabs";

// Loaded when All pages first opens: its thumbnails draw Screens' schematic, which the studio entry does not carry.
const AllPages = lazy(() => import("./all-pages-popover"));

interface PageStripProps {
  /** `bar`: the floating bar over the canvas (from 960 px). `row`: a narrow window's row, with the left panel's toggle. */
  mode: "bar" | "row";
  stored: MonitorProfile;
  /** The page on the canvas. */
  pageId: string;
  /** The runtime state the kiosk icon and All pages read (null while the server is unreachable). */
  control: ControlState | null;
  leftOpen: boolean;
  onToggleLeft: () => void;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onIcon: (id: string) => void;
  onPageSettings: (id: string) => void;
  renamingId: string | null;
  onRenamingChange: (id: string | null) => void;
  deletingId: string | null;
  onDeletingChange: (id: string | null) => void;
  thumbPinned: boolean;
  onThumbPinned: (on: boolean) => void;
  /** The pages where a widget pinned in place covers a page widget. */
  warned: ReadonlySet<string>;
  /** Page / Pinned, at the right end; unset where there is no pinned layer to edit. */
  layer?: { pinned: boolean; onChange: (pinned: boolean) => void };
  /** All pages is open (the palette opens it too). */
  allPagesOpen: boolean;
  onAllPagesOpenChange: (open: boolean) => void;
  /** Screens, at this screen: the saved rotation. */
  onRotationSettings: () => void;
}

function Divider() {
  return <div className="mx-0.5 h-4.5 w-px shrink-0 bg-ui-strong" />;
}

/**
 * The page tabs with what goes beside them (Declutter D2): the floating page bar at the top of the canvas, with add page,
 * All pages and the Page / Pinned toggle at its right end; a narrow window keeps the tabs' own row with the same two after "+".
 */
export function PageStrip(p: PageStripProps) {
  const { stored, mode } = p;
  const facts = kioskFacts(stored, p.control);
  const bar = mode === "bar";

  const allPages = (
    <PopoverParts.Root open={p.allPagesOpen} onOpenChange={p.onAllPagesOpenChange}>
      <PopoverParts.Trigger
        title="All pages: thumbnails, reorder, rotation"
        className={cn(
          "flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-ui-md px-2 text-caption text-ui-2 transition-colors hover:bg-ui-hover hover:text-ui-1 data-popup-open:bg-ui-hover",
          FOCUS_RING
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
        All pages
      </PopoverParts.Trigger>
      {p.allPagesOpen && (
        <Suspense fallback={null}>
          <AllPages
            stored={stored}
            current={p.pageId}
            imported={importedFromInfoPanel(stored)}
            onSelect={p.onSelect}
            onMove={p.onMove}
            onRename={p.onRename}
            onDuplicate={p.onDuplicate}
            onDelete={p.onDeletingChange}
            onIcon={p.onIcon}
            onPageSettings={p.onPageSettings}
            thumbPinned={p.thumbPinned}
            onThumbPinned={p.onThumbPinned}
            warned={p.warned}
            facts={facts}
            onRotation={(next) => void liveActions.setRotation(stored.id, next, stored.rotate?.enabled === true)}
            onRotationSettings={p.onRotationSettings}
            onClose={() => p.onAllPagesOpenChange(false)}
          />
        </Suspense>
      )}
    </PopoverParts.Root>
  );
  const layer = p.layer && (
    <Segmented
      label="Edit the page or the pinned layer"
      className="shrink-0 flex-nowrap"
      value={p.layer.pinned ? "pinned" : "page"}
      onChange={(v) => p.layer?.onChange(v === "pinned")}
      options={[
        { value: "page", label: "Page" },
        {
          value: "pinned",
          label: (
            <span className="flex items-center gap-1.5">
              <Pin aria-hidden size={14} />
              Pinned
            </span>
          ),
        },
      ]}
    />
  );
  const tabs = (
    <PageTabs
      inBar={bar}
      leftOpen={p.leftOpen}
      onToggleLeft={p.onToggleLeft}
      pages={stored.pages}
      current={p.pageId}
      onSelect={p.onSelect}
      onAdd={p.onAdd}
      onRename={p.onRename}
      onMove={p.onMove}
      onDuplicate={p.onDuplicate}
      onDelete={p.onDelete}
      onIcon={p.onIcon}
      onPageSettings={p.onPageSettings}
      renamingId={p.renamingId}
      onRenamingChange={p.onRenamingChange}
      deletingId={p.deletingId}
      onDeletingChange={p.onDeletingChange}
      kioskPage={facts.page}
      kioskLabel={facts.shownOn}
      warned={p.warned}
      imported={importedFromInfoPanel(stored)}
      thumbProfile={screenKind(stored) === "infopanel" ? undefined : stored}
      thumbPinned={p.thumbPinned}
      trailing={
        bar ? undefined : (
          <>
            {allPages}
            {layer}
          </>
        )
      }
    />
  );
  if (!bar) return tabs;
  // Its own row above the canvas, so the canvas fits below it and the bar never covers the screen.
  return (
    <div data-testid="page-bar" className="flex shrink-0 justify-center px-4 pb-1 pt-2.5">
      <div className="flex h-10.5 min-w-0 max-w-full items-center gap-1 rounded-ui-menu border border-ui-strong bg-ui-raised px-1.5 font-ui shadow-ui-float">
        {tabs}
        <Divider />
        {allPages}
        {layer && (
          <>
            <Divider />
            {layer}
          </>
        )}
      </div>
    </div>
  );
}
