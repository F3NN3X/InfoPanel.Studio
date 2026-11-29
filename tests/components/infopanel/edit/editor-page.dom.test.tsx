// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast-provider";
import { HostedEditor } from "@tests/components/infopanel/edit/hosted-editor";
import { PALETTE_DRAG, paletteEntryOf } from "@/components/infopanel/edit/add-palette";
import { withCanvas } from "@/components/studio/import-actions";
import { readStored, newStored, type StoredCanvas } from "@/lib/infopanel/import/stored";
import { CANVAS_ID, type DashboardConfig, type Placement } from "@/lib/layout";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
});

const zone = { id: "z", module: CANVAS_ID, colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 1, visible: true, canvas: newStored({ name: "Desk", width: 800, height: 480 }) } as Placement & { canvas: StoredCanvas };
const config = { profiles: [{ id: "p1", name: "Main", pages: [{ id: "pg", name: "Page 1", placements: [zone] }] }] } as unknown as DashboardConfig;

describe("the canvas editor in Edit", () => {
  it("renders Layers with the palette as the Add widget popover, the profile's settings, and a palette click adds the item", () => {
    const setConfig = vi.fn();
    render(
      <ToastProvider>
        <HostedEditor zone={zone} setConfig={setConfig} profileId="p1" />
      </ToastProvider>,
    );
    const palette = screen.getByRole("region", { name: "Add" });
    // InfoPanel's 14 kinds, then the 15 studio elements.
    expect(within(palette).getAllByRole("button")).toHaveLength(29);
    expect(within(within(palette).getByRole("group", { name: "Elements" })).getAllByRole("button")).toHaveLength(15);
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "Desk");

    fireEvent.click(within(palette).getByRole("button", { name: "Text" }));
    const [update] = setConfig.mock.calls[0];
    const next = update(withCanvas(config, "z", zone.canvas)) as DashboardConfig;
    const items = readStored(next.profiles[0].pages[0].placements[0].canvas).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "Text", Name: "Custom Text", Font: "Segoe UI", Color: "#FFFFFFFF" });

    // Layers is the panel's body; the palette is a popover over it, closed by its Close button and opened again by Add widget.
    expect(screen.getByRole("region", { name: "Layers" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("region", { name: "Add widget" })).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Add" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    expect(screen.getByRole("region", { name: "Add" })).toBeTruthy();
  });

  it("a palette entry drags its kind, and shows the hint line under the canvas", () => {
    render(
      <ToastProvider>
        <HostedEditor zone={zone} setConfig={vi.fn()} profileId="p1" />
      </ToastProvider>,
    );
    const setData = vi.fn();
    const bar = within(screen.getByRole("region", { name: "Add" })).getByRole("button", { name: "Bar" });
    expect(bar.getAttribute("draggable")).toBe("true");
    fireEvent.dragStart(bar, { dataTransfer: { setData, effectAllowed: "" } });
    expect(setData).toHaveBeenCalledWith(PALETTE_DRAG, "Bar");
    expect(paletteEntryOf("Bar")).toMatchObject({ kind: "item", entry: { kind: "Bar" } });
    expect(paletteEntryOf("element:ring")).toMatchObject({ kind: "element", entry: { type: "ring" } });
    expect(paletteEntryOf("text/plain")).toBeNull();
    expect(screen.getByText(/Hold Alt to stop snapping/)).toBeTruthy();
  });

  it("names a new template's unbound sensors over the canvas, with Remap and Dismiss", () => {
    const onDismiss = vi.fn();
    render(
      <ToastProvider>
        <HostedEditor zone={zone} setConfig={vi.fn()} profileId="p1" unbound={["GPU power", "Uptime"]} onDismissUnbound={onDismiss} />
      </ToastProvider>,
    );
    const note = screen.getByText("Not found on this PC, so left unbound: GPU power, Uptime.").closest<HTMLElement>('[role="status"]')!;
    fireEvent.click(within(note).getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalled();
    fireEvent.click(within(note).getByRole("button", { name: "Remap" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("has no Done: a page is never a free area opened from the grid (Edit v3 SPEC §1)", () => {
    render(
      <ToastProvider>
        <HostedEditor zone={zone} setConfig={vi.fn()} profileId="p1" />
      </ToastProvider>,
    );
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    expect(screen.queryByText(/Back to the grid page/)).toBeNull();
  });

});
