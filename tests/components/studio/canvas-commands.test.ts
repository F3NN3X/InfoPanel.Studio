// The palette entries for what became menu-only or had none (Declutter D2), and what each one does.
import { describe, expect, it, vi } from "vitest";
import { canvasCommands, type CanvasCommandState } from "@/components/studio/canvas-commands";
import { runCanvasOp, type CanvasOpDeps } from "@/components/studio/canvas-ops";
import type { MonitorProfile } from "@/lib/layout";

const base: CanvasCommandState = { showRulers: false, snap: true, hasSelection: true, layer: "page", pageIndex: 1, pageCount: 3, rotation: true, thumbsPinned: true };
const ids = (s: CanvasCommandState) => canvasCommands(s).map((c) => c.id);

describe("canvasCommands", () => {
  it("covers what lost its only route to a menu", () => {
    expect(ids(base)).toEqual(
      expect.arrayContaining([
        "canvas:rename-screen",
        "canvas:preview",
        "canvas:show-on-kiosks",
        "canvas:rotation",
        "canvas:all-pages",
        "canvas:page-icon",
        "canvas:page-move-left",
        "canvas:page-move-right",
        "canvas:page-settings",
        "canvas:zoom-selection",
        "canvas:zoom-100",
        "canvas:toggle-rulers",
        "canvas:snap",
        "canvas:layer",
        "canvas:thumbs-pinned",
      ])
    );
  });

  it("offers the other state of each switch", () => {
    const label = (s: CanvasCommandState, id: string) => canvasCommands(s).find((c) => c.id === id)?.label;
    expect(label(base, "canvas:rotation")).toBe("Pause rotation");
    expect(label({ ...base, rotation: false }, "canvas:rotation")).toBe("Resume rotation");
    expect(label(base, "canvas:snap")).toBe("Snap to grid off");
    expect(label({ ...base, snap: false }, "canvas:snap")).toBe("Snap to grid on");
    expect(label(base, "canvas:layer")).toBe("Edit the pinned layer");
    expect(label({ ...base, layer: "pinned" }, "canvas:layer")).toBe("Edit the page");
    expect(label(base, "canvas:toggle-rulers")).toBe("Show rulers");
    expect(label({ ...base, showRulers: true }, "canvas:toggle-rulers")).toBe("Hide rulers");
    expect(label({ ...base, thumbsPinned: false }, "canvas:thumbs-pinned")).toBe("Show the pinned layer on thumbnails");
  });

  it("leaves out what does not apply", () => {
    const list = ids({ ...base, snap: undefined, layer: undefined, rotation: null, hasSelection: false, pageIndex: 0, pageCount: 1 });
    for (const id of ["canvas:snap", "canvas:layer", "canvas:rotation", "canvas:zoom-selection", "canvas:page-move-left", "canvas:page-move-right"]) expect(list).not.toContain(id);
    expect(ids({ ...base, pageIndex: 2 })).not.toContain("canvas:page-move-right");
  });
});

describe("canvasCommands, declutter D3", () => {
  it("has Add widget, a Pin a widget entry per kind, and the pinned layer's hide or show on this page", () => {
    const label = (s: CanvasCommandState, id: string) => canvasCommands(s).find((c) => c.id === id)?.label;
    expect(label(base, "canvas:add-widget")).toBe("Add widget");
    expect(label(base, "canvas:pin:rail")).toBe("Pin a widget: Page rail");
    expect(label(base, "canvas:pinned-hidden")).toBe("Hide the pinned layer on this page");
    expect(label({ ...base, pinnedHidden: true }, "canvas:pinned-hidden")).toBe("Show the pinned layer on this page");
    expect(ids({ ...base, layer: undefined })).not.toContain("canvas:pin:rail");
  });

  it("offers Reset page only where the page sets sections itself, with the count", () => {
    expect(ids(base)).not.toContain("canvas:reset-page");
    const reset = canvasCommands({ ...base, pageSections: 3 }).find((c) => c.id === "canvas:reset-page");
    expect(reset?.hint).toBe("3 sections set on this page");
  });
});

describe("runCanvasOp", () => {
  const stored = { id: "p1", rotate: { enabled: false }, pages: [{ id: "a" }, { id: "b" }, { id: "c" }] } as unknown as MonitorProfile;
  const deps = (): CanvasOpDeps => ({
    stored,
    pageId: "b",
    renameScreen: vi.fn(),
    preview: vi.fn(),
    allPages: vi.fn(),
    zoomTo100: vi.fn(),
    toggleRulers: vi.fn(),
    iconPage: vi.fn(),
    movePage: vi.fn(),
    pageSettings: vi.fn(),
    setSnap: vi.fn(),
    setPinned: vi.fn(),
    thumbsPinned: true,
    setThumbsPinned: vi.fn(),
    addWidget: vi.fn(),
    pinNew: vi.fn(),
    hidePinned: vi.fn(),
    resetPage: vi.fn(),
  });

  it("runs each entry as the control it stands for", () => {
    const d = deps();
    runCanvasOp(d, "rename-screen");
    runCanvasOp(d, "preview");
    runCanvasOp(d, "all-pages");
    runCanvasOp(d, "zoom-100");
    runCanvasOp(d, "toggle-rulers");
    runCanvasOp(d, "page-icon");
    runCanvasOp(d, "page-settings");
    runCanvasOp(d, "snap-off");
    runCanvasOp(d, "layer-pinned");
    runCanvasOp(d, "thumbs-pinned");
    expect(d.renameScreen).toHaveBeenCalled();
    expect(d.preview).toHaveBeenCalled();
    expect(d.allPages).toHaveBeenCalled();
    expect(d.zoomTo100).toHaveBeenCalled();
    expect(d.toggleRulers).toHaveBeenCalled();
    expect(d.iconPage).toHaveBeenCalledWith("b");
    expect(d.pageSettings).toHaveBeenCalledWith("b");
    expect(d.setSnap).toHaveBeenCalledWith(false);
    expect(d.setPinned).toHaveBeenCalledWith(true);
    expect(d.setThumbsPinned).toHaveBeenCalledWith(false);
  });

  it("runs the declutter D3 entries: Add widget, Pin a widget by kind, hide or show the pinned layer, Reset page", () => {
    const d = deps();
    runCanvasOp(d, "add-widget");
    runCanvasOp(d, "pin:now-playing");
    runCanvasOp(d, "pin:nothing-like-this");
    runCanvasOp(d, "hide-pinned");
    runCanvasOp(d, "show-pinned");
    runCanvasOp(d, "reset-page");
    expect(d.addWidget).toHaveBeenCalledTimes(1);
    expect(d.pinNew).toHaveBeenCalledTimes(1);
    expect(d.pinNew).toHaveBeenCalledWith(expect.objectContaining({ id: "now-playing" }));
    expect(d.hidePinned).toHaveBeenNthCalledWith(1, true);
    expect(d.hidePinned).toHaveBeenNthCalledWith(2, false);
    expect(d.resetPage).toHaveBeenCalledTimes(1);
  });

  it("moves the page on the canvas one place, and not past the ends", () => {
    const d = deps();
    runCanvasOp(d, "page-move-left");
    runCanvasOp(d, "page-move-right");
    expect(d.movePage).toHaveBeenNthCalledWith(1, "b", 0);
    expect(d.movePage).toHaveBeenNthCalledWith(2, "b", 2);
    const first = { ...deps(), pageId: "a" };
    runCanvasOp(first, "page-move-left");
    expect(first.movePage).not.toHaveBeenCalled();
    const last = { ...deps(), pageId: "c" };
    runCanvasOp(last, "page-move-right");
    expect(last.movePage).not.toHaveBeenCalled();
  });
});
