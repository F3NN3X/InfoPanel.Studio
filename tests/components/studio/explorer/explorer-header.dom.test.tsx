// @vitest-environment happy-dom
// The Data sources bar: Filters carries every filter control and a badge, the ⋯ Data API menu keeps every action with Clear last.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExplorerHeader } from "@/components/studio/explorer/explorer-header";
import type { DashboardConfig } from "@/lib/layout";

afterEach(cleanup);

const noop = () => {};
const filters = (over: Partial<Parameters<typeof ExplorerHeader>[0]["filters"]> = {}) => ({
  health: null,
  onHealth: noop,
  counts: { ok: 3, warn: 1, off: 0 },
  type: "all" as const,
  onType: noop,
  emptyCount: 4,
  hideEmpty: false,
  onHideEmpty: noop,
  inUse: false,
  onInUse: noop,
  ...over,
});

const renderHeader = (over: Partial<Parameters<typeof ExplorerHeader>[0]["filters"]> = {}) =>
  render(
      <ExplorerHeader
        pointCount={10}
        sourceCount={2}
        inUseCount={1}
        shownCount={null}
        query=""
        onQuery={noop}
        apiBase="http://localhost:1"
        config={{} as DashboardConfig}
        filters={filters(over)}
      />
  );

const open = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
  });
};

describe("the Data sources bar", () => {
  it("has no Add source primary", () => {
    renderHeader();
    expect(screen.queryByText("Add source")).toBeNull();
  });

  it("badges the Filters button with the number of filters on", () => {
    renderHeader({ health: "warn", type: "number", inUse: true });
    expect(screen.getByLabelText("3 on")).toBeTruthy();
  });

  it("shows no badge while nothing is filtered", () => {
    renderHeader();
    expect(screen.queryByLabelText(/ on$/)).toBeNull();
  });

  it("keeps health, type, Hide empty and Only in use in the Filters popover", async () => {
    const onHealth = vi.fn();
    const onType = vi.fn();
    const onHideEmpty = vi.fn();
    const onInUse = vi.fn();
    renderHeader({ onHealth, onType, onHideEmpty, onInUse });
    await open("Filters");
    const panel = await screen.findByRole("region", { name: "Filters" });
    fireEvent.click(within(panel).getByRole("button", { name: /1 .*/ }));
    expect(onHealth).toHaveBeenCalledWith("warn");
    fireEvent.click(within(panel).getByRole("button", { name: "Numbers" }));
    expect(onType).toHaveBeenCalledWith("number");
    fireEvent.click(within(panel).getByRole("switch", { name: "Hide empty" }));
    expect(onHideEmpty).toHaveBeenCalledWith(true);
    fireEvent.click(within(panel).getByRole("switch", { name: "Only in use" }));
    expect(onInUse).toHaveBeenCalledWith(true);
  });

  it("puts every Data API action in the ⋯ menu, Clear pushed values last", async () => {
    renderHeader();
    await open("Data API");
    const items = (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
    expect(items).toEqual([
      "Copy the push URL (POST /api/push)",
      "Copy troubleshooting report",
      "Save troubleshooting report…",
      "Endpoints…",
      "Open the Data API index",
      "Clear pushed values",
    ]);
  });

  it("opens the endpoint list from the menu", async () => {
    renderHeader();
    await open("Data API");
    await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "Endpoints…" }));
    });
    expect(await screen.findByText(/Click a path to copy it/)).toBeTruthy();
  });
});
