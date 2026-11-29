// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WidgetsHeader, type WidgetsHeaderProps } from "@/components/widgets-page/widgets-header";

const props = (over: Partial<WidgetsHeaderProps> = {}): WidgetsHeaderProps => ({
  tab: "widgets",
  onTab: vi.fn(),
  counts: { widgets: 68, gauges: 25 },
  onImportWidget: vi.fn(),
  onImportGauge: vi.fn(),
  onNew: vi.fn(),
  ...over,
});

describe("the Widgets header", () => {
  it("shows both tabs with their counts, the selected one marked", () => {
    render(<WidgetsHeader {...props({ tab: "gauges" })} />);
    expect(screen.getByRole("tab", { name: "Widgets 68" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("tab", { name: "Gauges 25" }).getAttribute("aria-selected")).toBe("true");
  });

  it("puts the primary that fits the tab", async () => {
    const onNew = vi.fn();
    const view = render(<WidgetsHeader {...props({ onNew })} />);
    await userEvent.click(screen.getByRole("button", { name: /New widget/ }));
    expect(onNew).toHaveBeenCalledTimes(1);
    view.rerender(<WidgetsHeader {...props({ tab: "gauges", onNew })} />);
    expect(screen.getByRole("button", { name: /New gauge/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /New widget/ })).toBeNull();
  });

  it("switches tabs", async () => {
    const onTab = vi.fn();
    render(<WidgetsHeader {...props({ onTab })} />);
    await userEvent.click(screen.getByRole("tab", { name: "Gauges 25" }));
    expect(onTab).toHaveBeenCalledWith("gauges");
  });

  it("keeps both imports in the ⋯ menu, each named for what it takes", async () => {
    const p = props();
    render(<WidgetsHeader {...p} />);
    await userEvent.click(screen.getByRole("button", { name: "More: import" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Import a widget package…" }));
    expect(p.onImportWidget).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "More: import" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Import a gauge…" }));
    expect(p.onImportGauge).toHaveBeenCalledTimes(1);
  });
});
