import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { File, LayoutDashboard, MoreHorizontal, Pause, Play } from "lucide-react";
import { ContextMenu } from "@/components/ui/context-menu";
import { PopoverParts } from "@/components/ui/popover";
import { Toggle } from "@/components/ui/toggle";
import { FOCUS_RING } from "@/components/ui/button";
import type { MonitorProfile } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { pageIcon } from "./page-icons";
import { gridDropIndex, kioskLine, type KioskFacts } from "./page-strip-model";
import { PIN_WARNING, pageEntriesFor } from "./page-tabs";
import { pastDragThreshold, trackPointer } from "./pointer-drag";
import { RenameInput } from "./rename-input";
import { PageMap } from "./screens/page-map";
import { aspectOf } from "./screens/profile-card";

export interface AllPagesProps {
  stored: MonitorProfile;
  /** The page on the canvas. */
  current: string;
  imported: boolean;
  onSelect: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  /** Ask for the delete confirm (the tabs keep the dialog). */
  onDelete: (id: string) => void;
  onIcon: (id: string) => void;
  onPageSettings: (id: string) => void;
  /** Draw the pinned layer on thumbnails (a studio preference; the tabs' hover thumbnails follow it too). */
  thumbPinned: boolean;
  onThumbPinned: (on: boolean) => void;
  /** The pages where a widget pinned in place covers a page widget. */
  warned: ReadonlySet<string>;
  facts: KioskFacts;
  /** Pause or resume the kiosks' rotation for now (never saved). */
  onRotation: (next: boolean) => void;
  /** The saved rotation (interval, which pages) lives in Screens. */
  onRotationSettings: () => void;
  onClose: () => void;
}

const SMALL_BUTTON = cn(
  "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-ui-md border border-ui-strong px-2.5 text-caption font-medium text-ui-2 transition-colors hover:bg-ui-hover hover:text-ui-1 disabled:pointer-events-none disabled:opacity-40",
  FOCUS_RING
);

/**
 * The All pages popover (lazy): every page as a thumbnail to pick, drag to reorder, each with its menu, the pinned layer on
 * the thumbnails or not, and what the kiosks do with the pages (their state and Pause / Resume of the rotation).
 */
export default function AllPages(p: AllPagesProps) {
  const { stored, current, facts } = p;
  const pages = stored.pages;
  const gridRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  // A drag ends in a click on the card; it must not pick the page.
  const dragged = useRef(false);
  const stopDrag = useRef<() => void>(undefined);
  useEffect(() => () => stopDrag.current?.(), []);

  const startDrag = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || renaming !== null) return;
    const from = pages.findIndex((x) => x.id === id);
    const { clientX: x0, clientY: y0 } = e;
    let started = false;
    let to = from;
    stopDrag.current = trackPointer(
      (ev) => {
        if (!started && !pastDragThreshold(ev.clientX - x0, ev.clientY - y0)) return;
        started = true;
        const cards = gridRef.current?.querySelectorAll("[data-page-card]") ?? [];
        to = gridDropIndex([...cards].map((c) => c.getBoundingClientRect()), from, ev.clientX, ev.clientY);
        setDrag({ id, to });
      },
      (cancelled) => {
        setDrag(null);
        if (!started) return;
        dragged.current = true;
        setTimeout(() => (dragged.current = false), 0);
        if (!cancelled && to !== from) p.onMove(id, to);
      }
    );
  };

  const others = drag ? pages.filter((x) => x.id !== drag.id) : pages;
  const rotationOff = facts.offline ? "Not connected to the server" : !facts.canRotate ? "Rotation needs two pages or more" : undefined;
  return (
    <PopoverParts.Content side="bottom" align="end" sideOffset={8} className="flex max-h-[min(34rem,calc(100vh-8rem))] w-[min(36rem,calc(100vw-2rem))] flex-col gap-3 rounded-10 p-3 text-body">
      <div className="flex items-center justify-between gap-3">
        <PopoverParts.Title className="text-body font-medium text-ui-1">{`All pages in ${stored.name}`}</PopoverParts.Title>
        <label className="flex items-center gap-2 text-caption text-ui-2">
          <Toggle checked={p.thumbPinned} onChange={p.onThumbPinned} label="Show the pinned layer on thumbnails" />
          Show the pinned layer on thumbnails
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-y border-ui-subtle py-2">
        <p role="status" className="min-w-0 flex-1 text-caption text-ui-2">
          {kioskLine(stored, facts)}
        </p>
        <button type="button" disabled={rotationOff !== undefined} title={rotationOff ?? "For now: the saved rotation is not changed"} onClick={() => p.onRotation(!facts.rotating)} className={SMALL_BUTTON}>
          {facts.rotating ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
          {facts.rotating ? "Pause rotation" : "Resume rotation"}
        </button>
        <button
          type="button"
          onClick={() => {
            p.onClose();
            p.onRotationSettings();
          }}
          className={SMALL_BUTTON}
        >
          Rotation settings
        </button>
      </div>
      <div ref={gridRef} className="grid min-h-0 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3 overflow-y-auto p-1">
        {pages.map((page) => {
          const Icon = pageIcon(page.icon) ?? (p.imported ? File : LayoutDashboard);
          const active = page.id === current;
          const slot = others.findIndex((x) => x.id === page.id);
          return (
            <div
              key={page.id}
              data-page-card
              onPointerDown={(e) => startDrag(e, page.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ id: page.id, x: e.clientX, y: e.clientY });
              }}
              className={cn("group relative flex flex-col gap-1.5", drag?.id === page.id && "opacity-50")}
            >
              {drag && drag.to === slot && <span aria-hidden className="absolute -left-2 inset-y-0 w-0.5 rounded-full bg-ui-accent" />}
              {drag && drag.to === others.length && slot === others.length - 1 && <span aria-hidden className="absolute -right-2 inset-y-0 w-0.5 rounded-full bg-ui-accent" />}
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                aria-label={page.name}
                onClick={() => !dragged.current && p.onSelect(page.id)}
                className={cn("block w-full overflow-hidden rounded-ui-md border", active ? "border-ui-blue" : "border-ui-edge hover:border-ui-strong", FOCUS_RING)}
                style={{ aspectRatio: aspectOf(stored.width, stored.height) }}
              >
                <PageMap profile={stored} page={page} pinned={p.thumbPinned} />
              </button>
              <div className={cn("flex min-h-6 items-center gap-1 text-caption", active ? "text-ui-1" : "text-ui-3")}>
                {renaming === page.id ? (
                  <span className="min-w-0 flex-1">
                    <RenameInput
                      label="Page name"
                      initial={page.name}
                      onDone={(name) => {
                        setRenaming(null);
                        if (name && name !== page.name) p.onRename(page.id, name);
                      }}
                    />
                  </span>
                ) : (
                  <>
                    <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{page.name}</span>
                    {p.warned.has(page.id) && <span role="img" aria-label={PIN_WARNING} title={PIN_WARNING} className="h-1.5 w-1.5 shrink-0 rounded-full bg-ui-warn" />}
                    <button
                      type="button"
                      aria-label={`Actions for page ${page.name}`}
                      title="Page actions"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setMenu({ id: page.id, x: r.left, y: r.bottom + 4 });
                      }}
                      className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded text-ui-4 hover:bg-ui-hover hover:text-ui-1", FOCUS_RING)}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          entries={pageEntriesFor(pages, menu.id, {
            onMove: p.onMove,
            onRename: () => setRenaming(menu.id),
            onDuplicate: p.onDuplicate,
            // The delete confirm, the icon picker and the page inspector sit over the page: this puts itself away first.
            onDelete: (id) => {
              p.onClose();
              p.onDelete(id);
            },
            onIcon: (id) => {
              p.onClose();
              p.onIcon(id);
            },
            onPageSettings: (id) => {
              p.onClose();
              p.onPageSettings(id);
            },
          })}
          onClose={() => setMenu(null)}
        />
      )}
    </PopoverParts.Content>
  );
}
