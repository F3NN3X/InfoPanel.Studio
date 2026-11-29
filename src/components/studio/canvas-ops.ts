import { liveActions } from "./live-model";
import type { CanvasOp } from "./canvas-commands";
import type { MonitorProfile } from "@/lib/layout";
import { PIN_KINDS, type PinKind } from "@/lib/pinned-edit";
import { postControl } from "@/lib/control";

/** What the canvas palette entries act on. */
export interface CanvasOpDeps {
  stored: MonitorProfile;
  /** The page on the canvas. */
  pageId: string;
  renameScreen: () => void;
  /** Preview: the kiosk view. */
  preview: () => void;
  allPages: () => void;
  zoomTo100: () => void;
  toggleRulers: () => void;
  iconPage: (id: string) => void;
  movePage: (id: string, toIndex: number) => void;
  pageSettings: (id: string) => void;
  setSnap: (on: boolean) => void;
  setPinned: (on: boolean) => void;
  thumbsPinned: boolean;
  setThumbsPinned: (on: boolean) => void;
  /** Add widget: the picker. */
  addWidget: () => void;
  /** Pin a new widget (Pinned mode opens on it), and hide or show the pinned layer on this page. */
  pinNew: (kind: PinKind) => void;
  hidePinned: (hide: boolean) => void;
  /** Reset page: the page follows its screen's theme again. */
  resetPage: () => void;
}

/** Carry out a canvas palette entry: the same action as the control it stands for. */
export function runCanvasOp(d: CanvasOpDeps, op: CanvasOp): void {
  const at = d.stored.pages.findIndex((p) => p.id === d.pageId);
  switch (op) {
    case "rename-screen":
      d.renameScreen();
      break;
    case "preview":
      d.preview();
      break;
    case "show-on-kiosks":
      void postControl("page", { profile: d.stored.id, page: d.pageId });
      break;
    case "rotation-pause":
    case "rotation-resume":
      void liveActions.setRotation(d.stored.id, op === "rotation-resume", d.stored.rotate?.enabled === true);
      break;
    case "all-pages":
      d.allPages();
      break;
    case "page-icon":
      d.iconPage(d.pageId);
      break;
    case "page-move-left":
      if (at > 0) d.movePage(d.pageId, at - 1);
      break;
    case "page-move-right":
      if (at >= 0 && at < d.stored.pages.length - 1) d.movePage(d.pageId, at + 1);
      break;
    case "page-settings":
      d.pageSettings(d.pageId);
      break;
    case "zoom-100":
      d.zoomTo100();
      break;
    case "toggle-rulers":
      d.toggleRulers();
      break;
    case "snap-on":
    case "snap-off":
      d.setSnap(op === "snap-on");
      break;
    case "layer-page":
    case "layer-pinned":
      d.setPinned(op === "layer-pinned");
      break;
    case "thumbs-pinned":
      d.setThumbsPinned(!d.thumbsPinned);
      break;
    case "add-widget":
      d.addWidget();
      break;
    case "hide-pinned":
    case "show-pinned":
      d.hidePinned(op === "hide-pinned");
      break;
    case "reset-page":
      d.resetPage();
      break;
    default: {
      const kind = PIN_KINDS.find((k) => `pin:${k.id}` === op);
      if (kind) d.pinNew(kind);
    }
  }
}
