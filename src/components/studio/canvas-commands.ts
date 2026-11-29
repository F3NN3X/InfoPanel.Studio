import { PIN_KINDS } from "@/lib/pinned-edit";
import type { Command } from "./commands";
import { KEYS } from "./use-studio-shortcuts";

/** The canvas controls that sit in a menu or on a bar: each has a palette entry too (Declutter D2). The studio carries them out. */
export type CanvasOp =
  | "rename-screen"
  | "preview"
  | "show-on-kiosks"
  | "rotation-pause"
  | "rotation-resume"
  | "page-icon"
  | "page-move-left"
  | "page-move-right"
  | "page-settings"
  | "zoom-100"
  | "toggle-rulers"
  | "snap-on"
  | "snap-off"
  | "layer-page"
  | "layer-pinned"
  | "all-pages"
  | "thumbs-pinned"
  | "add-widget"
  | "hide-pinned"
  | "show-pinned"
  | "reset-page"
  /** Pin a new widget of a kind (`pin:<kind id>`). */
  | `pin:${string}`;

/** What the canvas entries depend on. */
export interface CanvasCommandState {
  showRulers: boolean;
  /** The page's "Snap items to grid"; unset where the page has no such setting (an InfoPanel canvas). */
  snap?: boolean;
  /** A widget is selected (Zoom to selection). */
  hasSelection: boolean;
  /** Edit shows the page or the pinned layer; unset where there is no pinned layer to edit. */
  layer?: "page" | "pinned";
  /** The page on the canvas, among this many. */
  pageIndex: number;
  pageCount: number;
  /** The kiosks' rotation, running or paused; null while it cannot be switched (one page, or no server). */
  rotation: boolean | null;
  /** The thumbnails draw the pinned layer. */
  thumbsPinned: boolean;
  /** The pinned layer is hidden on the page on the canvas; unset where there is no pinned layer to edit. */
  pinnedHidden?: boolean;
  /** How many sections the page on the canvas sets itself over its screen's theme (Reset page); unset where there is no such page. */
  pageSections?: number;
}

/** Rename screen, Preview, the page's icon, order and settings, rotation, the view's zoom and rulers, snap, Page / Pinned and All pages. */
export function canvasCommands(s: CanvasCommandState): Command[] {
  const entry = (id: string, label: string, op: CanvasOp, hint?: string, group = "Canvas"): Command => ({
    id: `canvas:${id}`,
    label,
    group,
    hint,
    action: { type: "canvas", op },
  });
  return [
    entry("rename-screen", "Rename screen", "rename-screen"),
    entry("preview", "Preview", "preview", "open the kiosk view"),
    entry("show-on-kiosks", "Show on kiosks now", "show-on-kiosks", "this page, for now", "Pages"),
    ...(s.rotation === null
      ? []
      : [s.rotation ? entry("rotation", "Pause rotation", "rotation-pause", "for now", "Pages") : entry("rotation", "Resume rotation", "rotation-resume", "for now", "Pages")]),
    entry("all-pages", "All pages", "all-pages", "thumbnails, reorder, rotation", "Pages"),
    entry("page-icon", "Page icon…", "page-icon", undefined, "Pages"),
    ...(s.pageIndex > 0 ? [entry("page-move-left", "Move page left", "page-move-left", undefined, "Pages")] : []),
    ...(s.pageIndex >= 0 && s.pageIndex < s.pageCount - 1 ? [entry("page-move-right", "Move page right", "page-move-right", undefined, "Pages")] : []),
    entry("page-settings", "Page settings", "page-settings", undefined, "Pages"),
    ...(s.hasSelection ? [{ id: "canvas:zoom-selection", label: "Zoom to selection", group: "Canvas", hint: KEYS.zoomSelection, action: { type: "zoom-selection" } } satisfies Command] : []),
    entry("zoom-100", "Show at 100%", "zoom-100"),
    entry("toggle-rulers", s.showRulers ? "Hide rulers" : "Show rulers", "toggle-rulers"),
    ...(s.snap === undefined ? [] : [s.snap ? entry("snap", "Snap to grid off", "snap-off", "hold Alt to place freely") : entry("snap", "Snap to grid on", "snap-on", "hold Alt to place freely")]),
    ...(s.layer === undefined
      ? []
      : [s.layer === "page" ? entry("layer", "Edit the pinned layer", "layer-pinned", "Page / Pinned") : entry("layer", "Edit the page", "layer-page", "Page / Pinned")]),
    entry("add-widget", "Add widget", "add-widget", "opens the picker"),
    ...(s.layer === undefined
      ? []
      : [
          ...PIN_KINDS.map((k) => entry(`pin:${k.id}`, `Pin a widget: ${k.name}`, `pin:${k.id}`, "every page", "Pinned layer")),
          s.pinnedHidden ? entry("pinned-hidden", "Show the pinned layer on this page", "show-pinned", undefined, "Pinned layer") : entry("pinned-hidden", "Hide the pinned layer on this page", "hide-pinned", undefined, "Pinned layer"),
        ]),
    ...(s.pageSections ? [entry("reset-page", "Reset page to the screen's look", "reset-page", `${s.pageSections} ${s.pageSections === 1 ? "section" : "sections"} set on this page`, "Pages")] : []),
    entry("thumbs-pinned", s.thumbsPinned ? "Hide the pinned layer on thumbnails" : "Show the pinned layer on thumbnails", "thumbs-pinned", undefined, "Pages"),
  ];
}
