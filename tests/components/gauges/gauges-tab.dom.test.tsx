// @vitest-environment happy-dom
// The Gauges tab's browse state: Your gauges with the older versions folded away, the preset row, the placed line, the detail's menu.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeSession } from "@/lib/gauge-studio/session";
import { DEFAULT_THEME } from "@/lib/theme";
import type { StudioBridge } from "@/components/library/library-actions";
import { STARTERS } from "@/lib/infopanel/gauges/presets";
import { CUSTOM_GAUGE_ID } from "@/lib/gauge-studio/model";
import type { DashboardConfig, Placement } from "@/lib/layout";
import GaugesPage from "@/components/gauges/gauges-page";

const item = (id: string, name: string, meta: Record<string, unknown> = {}) => ({
  id,
  kind: "gauge",
  name,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  files: [],
  meta,
  copies: id === "g1" ? [{ profileId: "p", pageId: "pg", zoneId: "z", itemPath: [] }, { profileId: "p", pageId: "pg", zoneId: "z2", itemPath: [] }] : [],
  data: { vector: STARTERS[0].gauge, min: 0, max: 100, animationSpeed: 0 },
});
const library = vi.hoisted(() => ({
  listLibrary: vi.fn(),
  createLibraryItem: vi.fn(async (body: { name: string }) => ({ id: "new1", kind: "gauge", name: body.name, files: [], copies: [] })),
  getLibraryItem: vi.fn(),
  updateLibraryItem: vi.fn(),
  deleteLibraryItem: vi.fn(async () => {}),
}));
vi.mock("@/lib/library", async (importOriginal) => ({ ...(await importOriginal<object>()), ...library }));

const widget: Placement = { id: "w1", module: CUSTOM_GAUGE_ID, colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true, settings: { label: "CPU" } };
const config = { profiles: [{ id: "p", name: "Main", pages: [{ id: "pg", name: "Page 1", placements: [widget] }] }], panelPresets: [], stylePresets: [] } as unknown as DashboardConfig;
const bridge = { config, profile: { id: "p", name: "Main", placements: [] }, profileId: "p", setConfig: vi.fn(), updateProfile: vi.fn(), selection: [], select: vi.fn(), toast: vi.fn(), addCopy: vi.fn() } as unknown as StudioBridge;

const renderPage = (request?: { action?: "where" | "older-versions"; seq: number }) => {
  const onRequestHandled = vi.fn();
  render(
    <GaugesPage
      bridge={bridge}
      theme={DEFAULT_THEME}
      initial={null}
      onOpened={vi.fn()}
      onShowCanvas={vi.fn()}
      onOpenZone={vi.fn()}
      onOpenRule={vi.fn()}
      onOpenSources={vi.fn()}
      chrome={{ widgets: 68, onTab: vi.fn(), onImportWidget: vi.fn() }}
      request={request}
      onRequestHandled={onRequestHandled}
    />,
  );
  return { onRequestHandled };
};

beforeEach(() => {
  closeSession();
  for (const fn of Object.values(library)) fn.mockClear();
  library.listLibrary.mockResolvedValue([item("g1", "Saved ring"), item("g1b", "Saved ring (before update)", { backupOf: "g1" }), item("lost", "Lost (before update)", { backupOf: "gone" })]);
  library.getLibraryItem.mockImplementation(async (id: string) => item(id, id));
});

describe("the Gauges tab", () => {
  it("counts presets and your gauges, older versions left out", async () => {
    renderPage();
    await screen.findByRole("button", { name: /Saved ring/ });
    expect(screen.getByRole("tab", { name: `Gauges ${STARTERS.length + 1}` })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Widgets 68" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /New gauge/ })).toBeTruthy();
  });

  it("folds the (before update) copies into an Older versions link instead of cards", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    const mine = await screen.findByRole("region", { name: "Your gauges" });
    await waitFor(() => expect(within(mine).getAllByRole("button", { name: /Saved ring/ })).toHaveLength(1));
    expect(within(mine).queryByRole("button", { name: /before update/ })).toBeNull();
    await user.click(within(mine).getByRole("button", { name: "2 older versions" }));
    const dialog = await screen.findByRole("dialog", { name: "Older versions" });
    expect(within(dialog).getByText("A copy of Saved ring")).toBeTruthy();
    expect(within(dialog).getByText("Its gauge is not in your library any more")).toBeTruthy();
  });

  it("restores an older version with Duplicate as a new gauge", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage({ action: "older-versions", seq: 1 });
    const dialog = await screen.findByRole("dialog", { name: "Older versions" });
    await user.click(await within(dialog).findByRole("button", { name: "Duplicate Saved ring (before update) as a new gauge" }));
    await waitFor(() => expect(library.createLibraryItem).toHaveBeenCalledTimes(1));
  });

  it("shows the presets as one row with All N", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    const presets = await screen.findByRole("region", { name: "Start from a preset" });
    const cards = () => within(presets).getAllByRole("button", { pressed: false }).filter((b) => b.getAttribute("aria-expanded") === null);
    // happy-dom has no layout: the row is the first six before it is measured
    expect(cards().length).toBeLessThan(STARTERS.length);
    await user.click(within(presets).getByRole("button", { name: `All ${STARTERS.length}` }));
    expect(cards()).toHaveLength(STARTERS.length);
  });

  it("puts the placed gauges on one line, the table behind View where they are", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await screen.findByText("1 gauge or ring on your screens");
    expect(screen.queryByRole("button", { name: /Edit gauge/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "View where they are" }));
    expect(screen.getByRole("button", { name: "Edit gauge CPU" })).toBeTruthy();
  });

  it("opens the table when a link asks for it, and says it took the request", async () => {
    const { onRequestHandled } = renderPage({ action: "where", seq: 1 });
    expect(await screen.findByRole("button", { name: "Edit gauge CPU" })).toBeTruthy();
    expect(onRequestHandled).toHaveBeenCalled();
  });

  it("gives the detail Edit first, then Add to canvas, and a menu with Duplicate, Export, Rename and Delete", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Saved ring/ }));
    const details = await screen.findByRole("complementary", { name: "Gauge details" });
    expect(within(details).getByText("Placed 2 times")).toBeTruthy();
    expect(within(details).getByRole("button", { name: "1 older version" })).toBeTruthy();
    expect(within(details).getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(within(details).getByRole("button", { name: "Add to canvas" })).toBeTruthy();
    expect(within(details).queryByRole("button", { name: "Duplicate" })).toBeNull();
    await user.click(within(details).getByRole("button", { name: "More gauge actions" }));
    const names = (await screen.findAllByRole("menuitem")).map((m) => m.textContent?.trim());
    expect(names).toEqual(["Duplicate", "Export .gauge.json", "Rename", "Delete from library…"]);
  });

  it("offers a preset no Rename or Delete", async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();
    const presets = await screen.findByRole("region", { name: "Start from a preset" });
    await user.click(within(presets).getAllByRole("button", { pressed: false })[0]);
    const details = await screen.findByRole("complementary", { name: "Gauge details" });
    expect(within(details).getByRole("button", { name: "Customize a copy" })).toBeTruthy();
    await user.click(within(details).getByRole("button", { name: "More gauge actions" }));
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent?.trim())).toEqual(["Duplicate", "Export .gauge.json"]);
  });
});
