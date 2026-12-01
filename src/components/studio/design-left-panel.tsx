import { lazy, Suspense, useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { Layers, PanelLeftClose, PanelLeftOpen, Plus, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LEFT_STRIP_PX } from "./add-prefs";
import { focusSoon, LEFT_STRIP_TOGGLE } from "./focus-soon";
import type { AddPanel as AddPanelView } from "./add-panel";
import type { LayersHost } from "./layers-tree";
import { isTyping } from "./use-studio-shortcuts";

// Their own chunks, so the studio's first download stays within its budget.
const LayersTree = lazy(() => import("./layers-tree").then((m) => ({ default: m.LayersTree })));
const AddPanel = lazy(() => import("./add-panel").then((m) => ({ default: m.AddPanel })));

/** The left panel's state: Layers, or Layers with the Add picker open over the canvas. */
export type LeftTab = "layers" | "add";

interface DesignLeftPanelProps {
  tab: LeftTab;
  onTab: (tab: LeftTab) => void;
  /** The panel's width (Settings › Studio › Panels › Left panel width). */
  width: number;
  /** Close it to its strip. */
  onCollapse?: () => void;
  layers: LayersHost;
  add: ComponentProps<typeof AddPanelView>;
}

/** "/" pressed while Layers showed (Edit v3 SPEC §14): the Add panel takes its search once it mounts. */
let searchWanted = false;
/** Whether "/" asked for Add's search; asking clears it. */
export function takeSearchRequest(): boolean {
  const wanted = searchWanted;
  searchWanted = false;
  return wanted;
}

/** The Add widget button: what focus returns to as the picker closes. */
const ADD_BUTTON = 'button[aria-label="Add widget"]';

/**
 * The left panel's frame: the Layers body under a header with Add widget, which opens the picker (`add`) as a popover over the
 * canvas. A press outside it closes it, as do its Close, the button again and Esc; a tile dragged from it onto the canvas
 * starts inside, so the picker stays open through the drop. A grid page's and a Free page's share it; `tab` "add" means the picker is open.
 */
export function LeftPanelFrame({ tab, onTab, width, onCollapse, add, children }: Pick<DesignLeftPanelProps, "tab" | "onTab" | "width" | "onCollapse"> & { add: ReactNode; children: ReactNode }) {
  const open = tab === "add";
  // "/" anywhere in Edit opens the picker with its search focused; while it is open the picker's own key does it.
  const latest = useRef({ open, onTab });
  latest.current = { open, onTab };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || latest.current.open || isTyping(e.target as Element | null) || document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      searchWanted = true;
      latest.current.onTab("add");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Esc with nothing in the picker to step back (its own keys stop the event first) closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=dialog]")) return;
      latest.current.onTab("layers");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const popover = useRef<HTMLElement>(null);
  // Opened by any way in (its button, the strip, a command, "/"), the picker's search takes the cursor once it has rendered (its
  // list may load after it opens). Not on a touch screen, where focusing it would raise the on-screen keyboard over the canvas.
  useEffect(() => {
    if (!open || window.matchMedia?.("(pointer: coarse)").matches) return;
    let frame = 0;
    const until = performance.now() + 2000;
    const tryFocus = () => {
      const box = popover.current;
      const input = box?.querySelector<HTMLInputElement>("input[role=combobox], input[type=search]");
      if (input) {
        if (!box!.contains(document.activeElement) || document.activeElement === box) input.focus({ preventScroll: true });
        return;
      }
      if (performance.now() < until) frame = requestAnimationFrame(tryFocus);
    };
    frame = requestAnimationFrame(tryFocus);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  // A press outside the picker closes it: not on the Add widget button (it toggles), nor in a menu or dialog opened over it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || popover.current?.contains(t) || t.closest(`${ADD_BUTTON}, [role=dialog], [role=menu], [role=listbox], [data-radix-popper-content-wrapper]`)) return;
      latest.current.onTab("layers");
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);
  const toggle = () => {
    if (open) {
      onTab("layers");
      focusSoon(ADD_BUTTON);
    } else {
      searchWanted = true;
      onTab("add");
    }
  };
  return (
    <aside className="relative flex shrink-0 flex-col border-r border-ui-subtle bg-ui-panel font-ui" style={{ width }}>
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-ui-subtle px-3">
        <button
          type="button"
          aria-label="Add widget"
          aria-expanded={open}
          aria-controls="add-widget-popover"
          onClick={toggle}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-ui-md border border-ui-strong px-2.5 text-caption font-medium transition-colors hover:bg-ui-hover hover:text-ui-1",
            FOCUS_RING,
            open ? "bg-ui-hover text-ui-1" : "text-ui-2"
          )}
        >
          <Plus className="h-4 w-4" aria-hidden />
          Add widget
        </button>
        {onCollapse && (
          <IconButton
            label="Hide the left panel"
            onClick={() => {
              onCollapse();
              focusSoon(LEFT_STRIP_TOGGLE);
            }}
          >
            <PanelLeftClose className="h-4 w-4" />
          </IconButton>
        )}
      </div>
      {children}
      {open && (
        <section
          ref={popover}
          id="add-widget-popover"
          data-add-popover=""
          aria-label="Add widget"
          className="absolute left-2 top-13 z-30 flex w-[min(26rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-ui-lg border border-ui-strong bg-ui-panel shadow-xl"
          style={{ height: "min(40rem, calc(100vh - 8rem))" }}
        >
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-ui-subtle pl-3 pr-1.5">
            <span className="text-caption font-medium text-ui-1">Add widget</span>
            <IconButton
              label="Close"
              onClick={() => {
                onTab("layers");
                focusSoon(ADD_BUTTON);
              }}
            >
              <X className="h-4 w-4" />
            </IconButton>
          </div>
          {add}
        </section>
      )}
    </aside>
  );
}

/** The closed left panel (52 px, B6): open it, or open it on Layers or Add. */
export function LeftPanelStrip({ onOpen, onToggle }: { onOpen: (tab: LeftTab) => void; onToggle: () => void }) {
  return (
    <aside aria-label="Left panel" className="flex shrink-0 flex-col items-center gap-1 border-r border-ui-subtle bg-ui-panel pt-3 font-ui" style={{ width: LEFT_STRIP_PX }}>
      <IconButton
        label="Show the left panel"
        size={32}
        onClick={() => {
          onToggle();
          focusSoon(ADD_BUTTON);
        }}
      >
        <PanelLeftOpen className="h-4 w-4" />
      </IconButton>
      <IconButton
        label="Layers"
        size={32}
        onClick={() => {
          onOpen("layers");
          focusSoon(ADD_BUTTON);
        }}
      >
        <Layers className="h-4 w-4" />
      </IconButton>
      <IconButton
        label="Add widget"
        size={32}
        onClick={() => onOpen("add")}
      >
        <Plus className="h-4 w-4" />
      </IconButton>
    </aside>
  );
}

/** Edit's left panel on a grid page (SPEC §6.1): Layers, with the Add picker as a popover over the canvas. */
export function DesignLeftPanel({ tab, onTab, width, onCollapse, layers, add }: DesignLeftPanelProps) {
  return (
    <LeftPanelFrame
      tab={tab}
      onTab={onTab}
      width={width}
      onCollapse={onCollapse}
      add={
        <Suspense fallback={<div className="flex-1" />}>
          <AddPanel {...add} />
        </Suspense>
      }
    >
      <Suspense fallback={<div className="flex-1" />}>
        <LayersTree host={layers} />
      </Suspense>
    </LeftPanelFrame>
  );
}
