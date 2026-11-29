import { Fragment, lazy, Suspense, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AlertDialogParts } from "@/components/ui/dialog";
import { ArrowLeft, ArrowRight, Copy, File, LayoutDashboard, Monitor, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Settings2, Shapes, Trash2 } from "lucide-react";
import { ContextMenu, type ContextMenuEntry } from "@/components/ui/context-menu";
import { IconButton } from "@/components/ui/icon-button";
import type { MonitorProfile, ProfilePage } from "@/lib/layout";
import { onRovingKeyDown } from "@/lib/roving";
import { scrollBehavior } from "@/lib/scroll-behavior";
import { cn } from "@/lib/utils";
import { pageIcon } from "./page-icons";
import { ThumbBoundary, usePageThumb } from "./page-thumb";
import { pastDragThreshold, trackPointer } from "./pointer-drag";
import { RenameInput } from "./rename-input";

interface PageTabsProps {
  /** In the top bar (from 960 px): the tabs alone. Unset, on a narrow window, they are a row of their own with the left-panel toggle. */
  inBar?: boolean;
  /** Design's left panel is open; the row's toggle shows or hides it. */
  leftOpen: boolean;
  onToggleLeft: () => void;
  pages: ProfilePage[];
  /** The page on the canvas. */
  current: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  /** Drop a page at this index of the list without it (one undo step). */
  onMove: (id: string, toIndex: number) => void;
  onDuplicate: (id: string) => void;
  /** Delete, after the confirm dialog. */
  onDelete: (id: string) => void;
  /** Ask for the page's icon picker (the studio keeps the dialog: the Page inspector opens it too). */
  onIcon: (id: string) => void;
  /** Page settings: show the page and deselect, so the Page inspector shows. */
  onPageSettings: (id: string) => void;
  /** The page being renamed inline (the palette asks for this too). */
  renamingId: string | null;
  onRenamingChange: (id: string | null) => void;
  /** The page the delete confirm is open for. */
  deletingId: string | null;
  onDeletingChange: (id: string | null) => void;
  /** The page the kiosk shows for this profile (the control channel); unset while offline. */
  kioskPage?: string | null;
  /** The screen was imported from InfoPanel: a page with no icon of its own shows File, not the grid (SPEC §6.2). */
  imported?: boolean;
  /** The screen, to draw a page's thumbnail on hover or focus; unset: no thumbnails (an InfoPanel screen's pages are canvases). */
  thumbProfile?: MonitorProfile;
  /** The thumbnails draw the screen's pinned layer too. */
  thumbPinned?: boolean;
  /** What the kiosk icon says, "Shown on <screen> kiosks" (default: the kiosk). */
  kioskLabel?: string;
  /** The pages that carry the amber dot: a widget pinned in place covers one of theirs. */
  warned?: ReadonlySet<string>;
  /** After "+", in the narrow row: the Page / Pinned toggle and All pages. */
  trailing?: ReactNode;
}

/** Room at each end of the tab row the edge fades take; a tab scrolled into view clears it. */
export const FADE_PX = 24;

/** Which ends of a scrolling row hide more (a pixel of slack for fractional scroll positions). */
export function scrollEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): { start: boolean; end: boolean } {
  return { start: scrollLeft > 1, end: scrollLeft + clientWidth < scrollWidth - 1 };
}

/** How far the row scrolls to bring a tab fully into view, clear of the fades; 0 when it already is. */
export function scrollDelta(row: { left: number; right: number }, tab: { left: number; right: number }, pad = FADE_PX): number {
  if (tab.left < row.left + pad) return tab.left - row.left - pad;
  if (tab.right > row.right - pad) return tab.right - row.right + pad;
  return 0;
}

/** An interval for the chip: `30 s`, then minutes from 60 s (`1 min`, `1.5 min`). */
export function cycleLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  return `${Number((seconds / 60).toFixed(1))} min`;
}

/**
 * Where a page dropped at pointer `x` lands in the list without it: the
 * number of the other tabs whose middle is left of the pointer.
 */
export function dropIndex(rects: { left: number; width: number }[], from: number, x: number): number {
  return rects.filter((r, i) => i !== from && r.left + r.width / 2 < x).length;
}

/** What the amber dot on a page says (a widget pinned in place sits over one of the page's). */
export const PIN_WARNING = "A widget pinned in place covers a widget on this page";

/** The rows of a page's menu (Edit v3 SPEC §1: every page is one kind, so no layout to pick); Delete is off on the only page. */
export function pageMenuEntries(
  pages: ProfilePage[],
  actions: {
    rename: () => void;
    icon: () => void;
    duplicate: () => void;
    remove: () => void;
    settings: () => void;
    /** The keyboard route to what the drag does; each is left out at the end of the strip. */
    moveLeft?: () => void;
    moveRight?: () => void;
  },
): ContextMenuEntry[] {
  return [
    { id: "rename", label: "Rename", icon: <Pencil />, onSelect: actions.rename },
    { id: "icon", label: "Icon…", icon: <Shapes />, onSelect: actions.icon },
    { id: "duplicate", label: "Duplicate", icon: <Copy />, onSelect: actions.duplicate },
    ...(actions.moveLeft ? [{ id: "move-left", label: "Move left", icon: <ArrowLeft />, onSelect: actions.moveLeft }] : []),
    ...(actions.moveRight ? [{ id: "move-right", label: "Move right", icon: <ArrowRight />, onSelect: actions.moveRight }] : []),
    { id: "delete", label: "Delete", icon: <Trash2 />, danger: true, disabled: pages.length <= 1, onSelect: actions.remove },
    "separator",
    { id: "settings", label: "Page settings", icon: <Settings2 />, onSelect: actions.settings },
  ];
}

/** The menu of the page `id` as the tabs and All pages show it: Move left / right drop out at the ends. */
export function pageEntriesFor(
  pages: ProfilePage[],
  id: string,
  a: {
    onMove: (id: string, toIndex: number) => void;
    onRename: () => void;
    onDuplicate: (id: string) => void;
    onDelete: (id: string) => void;
    onIcon: (id: string) => void;
    onPageSettings: (id: string) => void;
  },
): ContextMenuEntry[] {
  const at = pages.findIndex((p) => p.id === id);
  return pageMenuEntries(pages, {
    moveLeft: at > 0 ? () => a.onMove(id, at - 1) : undefined,
    moveRight: at >= 0 && at < pages.length - 1 ? () => a.onMove(id, at + 1) : undefined,
    rename: a.onRename,
    icon: () => a.onIcon(id),
    duplicate: () => a.onDuplicate(id),
    remove: () => a.onDelete(id),
    settings: () => a.onPageSettings(id),
  });
}

// Loaded on the first hover: it draws a Screens schematic, which the studio entry does not otherwise carry.
// A failed load is cached by lazy, so the boundary swaps in a fresh one and the next hover tries the import again.
const loadThumb = () => import("./page-thumb-card");
let PageThumb = lazy(loadThumb);
const resetThumb = () => {
  PageThumb = lazy(loadThumb);
};

const DIALOG_BUTTON =
  "inline-flex h-8 items-center rounded-8 border border-ui-strong bg-ui-raised px-3 text-body font-medium text-ui-2 transition-colors hover:bg-ui-hover hover:text-ui-1";

/** Confirm deleting a page and its zones. */
function DeleteDialog({
  page,
  onConfirm,
  onClose,
}: {
  page: ProfilePage | undefined;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const n = page?.placements.length ?? 0;
  return (
    <AlertDialogParts.Root open={page !== undefined} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogParts.Content className="w-[24rem]">
        <AlertDialogParts.Title className="text-sm font-medium text-ui-1">Delete {page?.name}?</AlertDialogParts.Title>
        <AlertDialogParts.Description className="text-xs leading-relaxed text-ui-3">
          {n === 0 ? "This page is empty." : `This removes the page and its ${n} ${n === 1 ? "part" : "parts"}.`} Undo
          (Ctrl+Z) brings it back.
        </AlertDialogParts.Description>
        <div className="flex items-center justify-end gap-2 pt-1">
          <AlertDialogParts.Close render={<button type="button" className={DIALOG_BUTTON} />}>Cancel</AlertDialogParts.Close>
          <button
            type="button"
            className="inline-flex h-8 items-center rounded-8 bg-ui-danger px-3 text-body font-medium text-ui-inverse-fg transition-opacity hover:opacity-90"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            Delete page
          </button>
        </div>
      </AlertDialogParts.Content>
    </AlertDialogParts.Root>
  );
}

/**
 * The page tabs (Edit v3 SPEC §6.2), in the floating page bar over the canvas: one tab per page of the profile with
 * its icon (click to switch, double-click to rename, drag to reorder; the page the kiosk
 * shows has a green screen icon, a page a pinned widget covers one of has an amber dot), "+" to add one, and a
 * "⋯" / right-click menu (rename, icon, duplicate, delete, page settings). The row scrolls with edge fades and keeps
 * the page on the canvas in view. A narrow window keeps them in a 40 px row with the left-panel toggle.
 */
export function PageTabs({
  pages,
  current,
  onSelect,
  onAdd,
  onRename,
  onMove,
  onDuplicate,
  onDelete,
  onIcon,
  onPageSettings,
  inBar = false,
  leftOpen,
  onToggleLeft,
  renamingId,
  onRenamingChange,
  deletingId,
  onDeletingChange,
  kioskPage,
  imported = false,
  thumbProfile,
  thumbPinned,
  kioskLabel = "Shown on the kiosk",
  warned,
  trailing,
}: PageTabsProps) {
  const thumb = usePageThumb();
  const thumbPage = thumbProfile && thumb.anchor ? pages.find((p) => p.id === thumb.anchor?.id) : undefined;
  const rowRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  // Tabs past the row's ends fade out there; the page on the canvas is kept in view.
  const [edges, setEdges] = useState({ start: false, end: false });
  const measure = () => {
    const row = rowRef.current;
    if (row) setEdges((was) => {
      const next = scrollEdges(row.scrollLeft, row.clientWidth, row.scrollWidth);
      return next.start === was.start && next.end === was.end ? was : next;
    });
  };
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const tab = row.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (tab) {
      const delta = scrollDelta(row.getBoundingClientRect(), tab.getBoundingClientRect());
      if (delta !== 0) row.scrollBy({ left: delta, behavior: scrollBehavior() });
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, pages.length]);
  // A drag ends in a click on the tab; it must not switch pages.
  const dragged = useRef(false);
  const stopDrag = useRef<() => void>(undefined);
  useEffect(() => () => stopDrag.current?.(), []);

  const startDrag = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || renamingId !== null) return;
    const from = pages.findIndex((p) => p.id === id);
    const { clientX: x0, clientY: y0 } = e;
    let started = false;
    let to = from;
    stopDrag.current = trackPointer(
      (ev) => {
        if (!started && !pastDragThreshold(ev.clientX - x0, ev.clientY - y0)) return;
        started = true;
        const tabs = rowRef.current?.querySelectorAll("[data-page-tab]") ?? [];
        to = dropIndex([...tabs].map((t) => t.getBoundingClientRect()), from, ev.clientX);
        setDrag({ id, to });
      },
      (cancelled) => {
        setDrag(null);
        if (!started) return;
        dragged.current = true;
        setTimeout(() => (dragged.current = false), 0);
        if (!cancelled && to !== from) onMove(id, to);
      }
    );
  };

  const openMenu = (id: string, x: number, y: number) => setMenu({ id, x, y });
  const menuEntries = (id: string) =>
    pageEntriesFor(pages, id, { onMove, onRename: () => onRenamingChange(id), onDuplicate, onDelete: onDeletingChange, onIcon, onPageSettings });

  // The slot the dragged tab would drop into, among the tabs without it.
  const others = drag ? pages.filter((p) => p.id !== drag.id) : pages;
  const marker = <span aria-hidden className="h-4 w-0.5 shrink-0 rounded-full bg-ui-accent" />;

  return (
    <div className={cn("flex min-w-0 items-center gap-1 font-ui text-caption", inBar ? "shrink" : "h-10 shrink-0 overflow-hidden border-b border-ui-subtle bg-ui-panel px-2")}>
      {!inBar && (
        <IconButton
          label={leftOpen ? "Hide the left panel" : "Show the left panel"}
          className="h-7 w-7"
          aria-pressed={leftOpen}
          onClick={onToggleLeft}
        >
          {leftOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
        </IconButton>
      )}
      <div className="relative flex min-w-0 items-center">
      {edges.start && <span aria-hidden data-testid="tabs-fade-start" className={cn("pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-linear-to-r to-transparent", inBar ? "from-ui-raised" : "from-ui-panel")} />}
      <div
        ref={rowRef}
        role="tablist"
        aria-label="Pages"
        onKeyDown={(e) => onRovingKeyDown(e, '[role="tab"]')}
        onScroll={measure}
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {pages.map((page) => {
          const Icon = pageIcon(page.icon) ?? (imported ? File : LayoutDashboard);
          const active = page.id === current;
          return (
            <Fragment key={page.id}>
              {drag && others.findIndex((p) => p.id === page.id) === drag.to && marker}
              <div
                data-page-tab
                onPointerDown={(e) => startDrag(e, page.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(page.id, e.clientX, e.clientY);
                }}
                className={cn(
                  "group flex h-7 shrink-0 items-center rounded-8 transition-colors",
                  active ? "border border-ui-strong bg-ui-raised text-ui-1" : "border border-transparent text-ui-3 hover:bg-ui-hover hover:text-ui-1",
                  drag?.id === page.id && "opacity-50"
                )}
              >
                {renamingId === page.id ? (
                  <span className="w-36 px-1">
                    <RenameInput
                      label="Page name"
                      initial={page.name}
                      onDone={(name) => {
                        onRenamingChange(null);
                        if (name && name !== page.name) onRename(page.id, name);
                      }}
                    />
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      onPointerEnter={thumbProfile ? (e) => !drag && thumb.show(page.id, e.currentTarget) : undefined}
                      onPointerLeave={thumbProfile ? thumb.hide : undefined}
                      onPointerDown={thumbProfile ? thumb.hide : undefined}
                      onFocus={thumbProfile ? (e) => e.currentTarget.matches(":focus-visible") && thumb.show(page.id, e.currentTarget) : undefined}
                      onBlur={thumbProfile ? thumb.hide : undefined}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          // Also cancels a thumbnail still waiting out its delay.
                          const open = thumb.anchor !== null;
                          thumb.hide();
                          if (open) return e.stopPropagation();
                        }
                        // Alt+Left / Alt+Right moves the page, the keyboard route to the drag.
                        const at = pages.findIndex((p) => p.id === page.id);
                        const to = e.key === "ArrowLeft" ? at - 1 : e.key === "ArrowRight" ? at + 1 : -1;
                        if (!e.altKey || to < 0 || to >= pages.length) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onMove(page.id, to);
                      }}
                      onClick={() => !dragged.current && onSelect(page.id)}
                      onDoubleClick={() => onRenamingChange(page.id)}
                      title={thumbProfile ? undefined : `${page.name}: double-click to rename, drag to reorder`}
                      aria-description={thumbProfile ? "Double-click to rename, drag to reorder" : undefined}
                      className="flex h-7 max-w-44 items-center gap-1.5 rounded-8 pl-2.5 pr-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent"
                    >
                      <Icon className="h-3.75 w-3.75 shrink-0" />
                      <span className="truncate">{page.name}</span>
                      {kioskPage === page.id && (
                        <Monitor aria-label={kioskLabel} className="h-3.5 w-3.5 shrink-0 text-ui-live">
                          <title>{kioskLabel}</title>
                        </Monitor>
                      )}
                      {warned?.has(page.id) && (
                        <span role="img" aria-label={PIN_WARNING} title={PIN_WARNING} className="h-1.5 w-1.5 shrink-0 rounded-full bg-ui-warn" />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`Page actions for ${page.name}`}
                      title="Page actions"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        openMenu(page.id, r.left, r.bottom + 4);
                      }}
                      // Faded out until the tab is hovered or focused; the space stays so tabs do not jump.
                      className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-ui-4 opacity-0 hover:bg-ui-hover hover:text-ui-1 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </Fragment>
          );
        })}
        {drag && drag.to === others.length && marker}
      </div>
      {edges.end && <span aria-hidden data-testid="tabs-fade-end" className={cn("pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-linear-to-l to-transparent", inBar ? "from-ui-raised" : "from-ui-panel")} />}
      </div>
      <IconButton label="Add page" className="h-7 w-7" onClick={onAdd}>
        <Plus className="h-4 w-4" />
      </IconButton>
      {trailing}
      {thumbProfile && thumbPage && thumb.anchor && (
        <ThumbBoundary key={thumb.anchor.id} onFail={resetThumb}>
          <Suspense fallback={null}>
            <PageThumb profile={thumbProfile} page={thumbPage} left={thumb.anchor.left} top={thumb.anchor.top} pinned={thumbPinned} />
          </Suspense>
        </ThumbBoundary>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} entries={menuEntries(menu.id)} onClose={() => setMenu(null)} />}
      <DeleteDialog
        page={pages.find((p) => p.id === deletingId)}
        onConfirm={() => deletingId && onDelete(deletingId)}
        onClose={() => onDeletingChange(null)}
      />
    </div>
  );
}
