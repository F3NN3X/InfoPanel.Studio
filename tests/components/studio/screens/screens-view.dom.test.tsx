// @vitest-environment happy-dom
// Screens lists InfoPanel profiles with Studio screens (one-editor SPEC §4.2, acceptance 4): an InfoPanel tag, the
// All · Studio · InfoPanel filter (a dropdown), the header menu's Import .infopanel, a link's filter, grid and list cards,
// the empty state, the Backups row, and Rename carrying the name into the canvas.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast-provider";
import { newStored } from "@/lib/infopanel/import/stored";
import { CANVAS_ID, type DashboardConfig, type Placement } from "@/lib/layout";

const doors = vi.hoisted(() => ({ openImportDoor: vi.fn(), openExportSheet: vi.fn(), openConvertDialog: vi.fn() }));
vi.mock("@/components/studio/file-doors", async (importOriginal) => ({ ...(await importOriginal<object>()), ...doors }));
vi.mock("@/components/studio/screen-detail", () => ({ ScreenDetail: () => null }));
vi.mock("@/components/studio/screens/screen-thumb", () => ({ ScreenThumb: () => null }));

import { ScreensView } from "@/components/studio/screens-view";
import { BackupsRow, backupsText } from "@/components/studio/screens/backups-row";
import { ScreensEmpty } from "@/components/studio/screens/list-frame";

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("[]", { status: 200 }))));
});

const canvasZone = { id: "z", module: CANVAS_ID, colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 1, visible: true, canvas: newStored({ name: "Desk", width: 800, height: 480 }) } as Placement;
const desk = { id: "p1", name: "Desk", width: 800, height: 480, cols: 2, rows: 1, fit: "fill", pages: [{ id: "pg", name: "Page 1", placements: [canvasZone] }] };
const main = { id: "p2", name: "Main", width: 1920, height: 1080, cols: 12, rows: 8, fit: "fill", pages: [{ id: "pg2", name: "Page 1", placements: [] }] };
const config = { profiles: [desk, main] } as unknown as DashboardConfig;

function view(over: Record<string, unknown> = {}) {
  const props = {
    config,
    profile: { ...main, pageId: "pg2", placements: [] },
    windowSize: { width: 1600, height: 1000 },
    autoProfileId: "p2",
    kiosks: [],
    displays: [],
    control: null,
    onOpenKioskView: vi.fn(),
    onSettingsHandled: vi.fn(),
    onDuplicateProfile: vi.fn(),
    onRemoveProfile: vi.fn(),
    onUndo: vi.fn(),
    onNew: vi.fn(),
    updateProfile: vi.fn(),
    setConfig: vi.fn(),
    onRotate: vi.fn(),
    onPerformance: vi.fn(),
    onMovePage: vi.fn(),
    onAddPage: vi.fn(),
    onOpenPage: vi.fn(),
    onOpenLive: vi.fn(),
    navigateTo: vi.fn(),
    onOpenScreen: vi.fn(),
    onOpenScreenPage: vi.fn(),
    ...over,
  } as unknown as Parameters<typeof ScreensView>[0];
  render(
    <ToastProvider>
      <ScreensView {...props} />
    </ToastProvider>,
  );
  return props;
}

const cards = () => within(screen.getByRole("list", { name: "Your screens" })).getAllByRole("listitem");
/** The header's ⋯ menu, opened. */
const openHeaderMenu = () => fireEvent.click(screen.getByRole("button", { name: "Import, export and back up" }));
const names = () => cards().map((c) => (c.textContent?.includes("Desk") ? "Desk" : "Main"));

describe("Screens with InfoPanel profiles", () => {
  it("tags an InfoPanel profile, and the filter shows only them or only Studio screens", async () => {
    view();
    const deskCard = cards().find((c) => c.textContent?.includes("Desk"))!;
    expect(within(deskCard).getByTitle(/An InfoPanel profile/).textContent).toBe("InfoPanel");
    expect(names()).toHaveLength(2);
    const show = () => screen.getByRole("combobox", { name: "Show" });
    const choose = async (name: string, opened = false) => {
      if (!opened) fireEvent.click(show());
      const option = await within(await screen.findByRole("listbox")).findByRole("option", { name });
      await act(async () => {
        fireEvent.pointerDown(option);
        fireEvent.click(option);
      });
    };
    expect(show().textContent).toBe("All");
    fireEvent.click(show());
    expect(within(await screen.findByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["All", "Studio", "InfoPanel"]);
    await choose("InfoPanel", true);
    expect(names()).toEqual(["Desk"]);
    await choose("Studio");
    expect(names()).toEqual(["Main"]);
  });

  it("drops the Studio kind badge and keeps InfoPanel", () => {
    view();
    const mainCard = cards().find((c) => c.textContent?.includes("Main"))!;
    expect(within(mainCard).queryByText("Studio")).toBeNull();
    expect(screen.queryByText("Studio")).toBeNull();
  });

  it("imports an .infopanel through the import flow, from the header menu", () => {
    view();
    expect(screen.queryByRole("button", { name: "Import .infopanel" })).toBeNull();
    openHeaderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Import .infopanel" }));
    expect(doors.openImportDoor).toHaveBeenCalledWith({ prefer: "canvas-zone" });
  });

  it("imports a screen or profile from the header menu", () => {
    view();
    openHeaderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Import" }));
    expect(doors.openImportDoor).toHaveBeenCalledWith();
  });

  it("has New screen as the one primary header button, and no New screen card or buttons under the list", () => {
    localStorage.setItem("screens.list", "1");
    const props = view();
    expect(screen.getAllByRole("button", { name: "New screen" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "New screen" }));
    expect(props.onNew).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Import .infopanel" })).toBeNull();
  });

  it("shows size and pages on a grid card, and the widget count and page strip in the list", () => {
    const two = { ...main, pages: [{ id: "pg2", name: "Page 1", placements: [] }, { id: "pg3", name: "Page 2", placements: [] }] };
    const withTwo = { config: { profiles: [desk, two] } as unknown as DashboardConfig };
    view(withTwo);
    const mainCard = cards().find((c) => c.textContent?.includes("Main"))!;
    expect(mainCard.textContent).toContain("1920 × 1080 · 2 pages");
    expect(mainCard.textContent).not.toContain("widgets");
    expect(screen.queryByRole("button", { name: "Open Main, Page 2" })).toBeNull();
  });

  it("keeps the widget count and the page strip in the list layout", () => {
    localStorage.setItem("screens.list", "1");
    const two = { ...main, pages: [{ id: "pg2", name: "Page 1", placements: [] }, { id: "pg3", name: "Page 2", placements: [] }] };
    view({ config: { profiles: [desk, two] } as unknown as DashboardConfig });
    const row = cards().find((c) => c.textContent?.includes("Main"))!;
    expect(row.textContent).toContain("1920 × 1080 · 2 pages · 0 widgets");
    expect(within(row).getByRole("button", { name: "Open Main, Page 2" })).toBeTruthy();
  });

  it("says nothing matches a search, with no buttons to start", () => {
    view();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search screens" }), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches “zzz”.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "New screen" })).toHaveLength(1);
  });

  it("opens one page of a screen from its row in the list layout", () => {
    localStorage.setItem("screens.list", "1");
    const two = { ...main, pages: [{ id: "pg2", name: "Page 1", placements: [] }, { id: "pg3", name: "Page 2", placements: [] }] };
    const props = view({ config: { profiles: [desk, two] } as unknown as DashboardConfig });
    fireEvent.click(screen.getByRole("button", { name: "Open Main, Page 2" }));
    expect(props.onOpenScreenPage).toHaveBeenCalledWith("p2", "pg3");
  });

  it("reaches the whole-dashboard export from the toolbar", () => {
    view();
    openHeaderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Export & back up…" }));
    expect(doors.openExportSheet).toHaveBeenCalledWith();
  });

  it("opens on the filter a link names", () => {
    view({ filterRequest: { filter: "infopanel", seq: 1 } });
    expect(names()).toEqual(["Desk"]);
  });

  it("renames an InfoPanel screen's canvas with it, in one step", () => {
    const props = view();
    const deskCard = cards().find((c) => c.textContent?.includes("Desk"))!;
    fireEvent.contextMenu(deskCard, { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByLabelText("Screen name");
    fireEvent.change(field, { target: { value: "Bench" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const setConfig = props.setConfig as unknown as ReturnType<typeof vi.fn>;
    expect(setConfig).toHaveBeenCalledTimes(1);
    const next = setConfig.mock.calls[0][0](config) as DashboardConfig;
    expect(next.profiles[0].name).toBe("Bench");
    expect(next.profiles[0].pages[0].placements[0].canvas?.profile.Name).toBe("Bench");
    expect(next.profiles[1]).toBe(config.profiles[1]);
  });
});

describe("the empty state", () => {
  it("offers New screen and Import .infopanel when there are no screens, and only its words for a search", () => {
    const onNew = vi.fn();
    const onImport = vi.fn();
    const { rerender } = render(<ScreensEmpty query="" filter="all" onNew={onNew} onImportInfoPanel={onImport} />);
    expect(screen.getByText("No screens yet. Use New screen to start one.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New screen" }));
    fireEvent.click(screen.getByRole("button", { name: "Import .infopanel" }));
    expect(onNew).toHaveBeenCalled();
    expect(onImport).toHaveBeenCalled();
    rerender(<ScreensEmpty query="xyz" filter="all" onNew={onNew} onImportInfoPanel={onImport} />);
    expect(screen.getByText("Nothing matches “xyz”.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New screen" })).toBeNull();
  });
});

describe("the Backups row", () => {
  it("counts the saved profiles and the backups among them, and opens the Library's InfoPanel profiles", () => {
    expect(backupsText([{ meta: {} }, { meta: { backupOf: "x" } }, { meta: { backupOf: "y" } }])).toBe("3 saved (2 backups)");
    expect(backupsText([{ meta: {} }])).toBe("1 saved (0 backups)");
    expect(backupsText([{ meta: { backupOf: "x" } }])).toBe("1 saved (1 backup)");
    const open = vi.fn();
    render(<BackupsRow saved={[{ meta: {} }]} onOpenLibrary={open} />);
    fireEvent.click(screen.getByRole("button", { name: /Backups/ }));
    expect(open).toHaveBeenCalledWith("canvases");
  });

  it("takes the node it opens, and is not there without saved profiles", () => {
    const open = vi.fn();
    const { container, rerender } = render(<BackupsRow saved={[{ meta: {} }]} node="ptemplates" onOpenLibrary={open} />);
    fireEvent.click(screen.getByRole("button"));
    expect(open).toHaveBeenCalledWith("ptemplates");
    rerender(<BackupsRow saved={[]} onOpenLibrary={open} />);
    expect(container.textContent).toBe("");
  });
});
